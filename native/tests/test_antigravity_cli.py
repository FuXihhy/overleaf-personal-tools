"""Exercise the subprocess protocol without connecting to a real account."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import antigravity_cli as cli


@unittest.skipUnless(os.name == 'nt', 'Windows executable discovery')
class DiscoveryTests(unittest.TestCase):
    def test_prefer_local_install_then_quoted_absolute_path(self):
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder)
            local = home / 'AppData' / 'Local'
            official = local / 'agy' / 'bin' / 'agy.exe'
            alternate = home / '命令 行' / 'agy.exe'
            for path in (official, alternate):
                path.parent.mkdir(parents=True)
                path.touch()
            with mock.patch.object(Path, 'home', return_value=home), mock.patch.dict(
                    os.environ, {'LOCALAPPDATA': str(local), 'PATH': 'bin;"%s"' % alternate.parent}):
                self.assertEqual(cli._executable(), str(official))
                official.unlink()
                self.assertEqual(cli._executable(), str(alternate))
                alternate.unlink()
                alternate.with_suffix('.cmd').touch()
                with self.assertRaises(cli.AntigravityError):
                    cli._executable()


class DriverTests(unittest.TestCase):
    def setUp(self):
        self.cancelled = threading.Event()
        self.commands = []
        self.program = ''
        self.login = 0
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.record = Path(self.temp.name) / 'capture'
        popen = subprocess.Popen

        def fake(args, **kwargs):
            if args[0] != 'agy-fixture':
                return popen(args, **kwargs)
            self.commands.append(args)
            self.assertEqual(args[1], '--no-server')
            self.assertNotIn('GEMINI_API_KEY', kwargs['env'])
            self.assertEqual(list(Path(kwargs['cwd']).iterdir()), [])
            if 'login' in args:
                run = "print('private-account');exit(%d)" % self.login
            elif 'models' in args:
                run = r"print('one\tOne (High)\ntwo\tTwo\none\tOne (High)\n--bad\tignored\nnoise')"
            else:
                run = self.program
            prefix = 'import json,sys,time,os,subprocess\nfrom pathlib import Path\nrecord=Path(%r)\n' % str(self.record)
            return popen([sys.executable, '-I', '-u', '-c', prefix + run], **kwargs)

        for patch in [mock.patch.object(cli, '_executable', return_value='agy-fixture'),
                      mock.patch.dict(os.environ, {'GEMINI_API_KEY': 'fake-key'}),
                      mock.patch.object(cli.subprocess, 'Popen', side_effect=fake)]:
            patch.start()
            self.addCleanup(patch.stop)

    def connection(self, model='one'):
        return cli.AntigravityConnection(model, self.cancelled)

    def init(self, model='one', mode='request-review'):
        event = {'event': 'init', 'init': {'permission_mode': mode, 'model': model}}
        return ("print(%r)\nrecord.write_bytes(sys.stdin.buffer.read())\n" % json.dumps(event))

    def test_preflight_and_stream_deliver_only_answer_once(self):
        self.program = self.init() + """
print('{"event":"step_update","step_update":{"step_type":"thinking","text_delta":"private"}}')
print('{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"Hello"}}')
print('{"event":"result","result":{"status":"SUCCESS","response":"Hello!"}}')
"""
        conn = self.connection()
        conn.preflight()
        messages = [{'role': 'user', 'content': 'private text Ω\n/command'}]
        parts = []
        conn.stream(messages, parts.append)
        self.assertEqual(parts, ['Hello', '!'])
        self.assertEqual(len(self.commands), 3)
        args = self.commands[-1]
        self.assertEqual(args[args.index('--model')+1], 'one')
        self.assertNotIn('private text', repr(args))
        self.assertIn('--disable-slash-commands', args)
        self.assertNotIn('--dangerously-skip-permissions', args)
        settings = json.loads(args[args.index('--settings')+1])
        for rule in ('command', 'read_file', 'write_file', 'read_url', 'mcp'):
            self.assertIn(rule + '(*)', settings['permissions']['deny'])
        lines = self.record.read_bytes().splitlines()
        self.assertEqual(len(lines), 1)
        event = json.loads(lines[0])
        self.assertEqual(event['event'], 'user')
        self.assertEqual(json.loads(event['message']['content'].split('\n', 1)[1]), messages)

    def test_follow_cli_and_complete_stream(self):
        self.program = self.init() + """
print('{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"OK"}}')
print('{"event":"result","result":{"status":"SUCCESS","response":"OK"}}')
"""
        parts = []
        self.connection('').stream([], parts.append)
        self.assertEqual(parts, ['OK'])
        self.assertNotIn('--model', self.commands[-1])

    def test_model_discovery_filters_bad_rows_and_never_falls_back(self):
        conn = self.connection('missing')
        self.assertEqual([m['id'] for m in conn.models()], ['one', 'two'])
        with self.assertRaisesRegex(cli.AntigravityError, 'model is unavailable'):
            conn.stream([], self.fail)
        self.assertFalse(any('--input-format' in c for c in self.commands))

    def test_auth_and_error_redaction(self):
        self.login = 1
        with self.assertRaises(cli.AntigravityError) as caught:
            self.connection().preflight()
        self.assertTrue(caught.exception.auth_required)
        self.assertNotIn('private-account', str(caught.exception))
        self.login = 0
        self.program = self.init() + """print('{"event":"result","result":{"status":"ERROR","error":"quota private-account"}}')"""
        with self.assertRaisesRegex(cli.AntigravityError, 'quota') as caught:
            self.connection().stream([], self.fail)
        self.assertNotIn('private-account', str(caught.exception))

    def test_reject_before_stdin_on_wrong_model_or_wrong_permissions(self):
        for event in [self.init('other'), self.init(mode='always-proceed')]:
            self.program = event
            with self.assertRaises(cli.AntigravityError):
                self.connection().stream([{'role':'user','content':'do not send'}], self.fail)
            self.assertFalse(self.record.exists() and self.record.stat().st_size)

    def test_missing_result_invalid_output_and_tools_do_not_succeed(self):
        for line in ['', 'malformed', '{"event":"step_update","step_update":{"step_type":"tool","text_delta":"private"}}',
                     '{"event":"step_update","step_update":{"step_type":"agent_response","subagent_info":{}}}\n'
                     '{"event":"result","result":{"status":"SUCCESS","response":"OK"}}']:
            self.program = self.init() + 'print(%r)' % line
            with self.assertRaises(cli.AntigravityError):
                self.connection().stream([], self.fail)

    def test_conflicting_second_result_does_not_succeed(self):
        self.program = self.init() + """
print('{"event":"result","result":{"status":"SUCCESS","response":"OK"}}')
print('{"event":"result","result":{"status":"ERROR","error":"private details"}}')
"""
        with self.assertRaisesRegex(cli.AntigravityError, 'Unexpected'):
            self.connection().stream([], self.fail)

    def test_broken_input_pipe_cannot_report_success(self):
        self.program = """
sys.stdin.close()
print('{"event":"init","init":{"permission_mode":"request-review"}}')
print('{"event":"result","result":{"status":"SUCCESS","response":"OK"}}')
"""
        with self.assertRaises(cli.AntigravityError):
            self.connection('').stream([{'role': 'user', 'content': 'x' * 1000000}], self.fail)

    def test_output_read_error_after_result_is_not_clean_eof(self):
        conn = self.connection()
        conn.preflight()
        self.program = self.init() + """
print('{"event":"result","result":{"status":"SUCCESS","response":"OK"}}')
"""
        popen = subprocess.Popen

        def faulty_pipe(*args, **kwargs):
            process = popen(*args, **kwargs)
            read = process.stdout.readline

            def readline(limit):
                line = read(limit)
                if not line:
                    raise OSError('private CLI read error')
                return line

            process.stdout.readline = readline
            return process

        with mock.patch.object(cli.subprocess, 'Popen', side_effect=faulty_pipe):
            with self.assertRaisesRegex(cli.AntigravityError, 'could not complete') as caught:
                conn.stream([], self.fail)
        self.assertNotIn('private', str(caught.exception))

    @unittest.skipUnless(os.name == 'posix', 'POSIX process group cleanup')
    def test_exit_with_child_holding_only_input_releases_process_group(self):
        import fcntl
        # The inherited lock lets us observe cleanup without signalling a PID
        # or depending on when an orphaned child is reaped.
        self.program = """
import fcntl
lock = record.open('w')
fcntl.flock(lock, fcntl.LOCK_EX)
subprocess.Popen([sys.executable, '-I', '-c', 'import time; time.sleep(6)'],
                 stdin=sys.stdin, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                 pass_fds=(lock.fileno(),))
print('ready')
"""
        start = time.monotonic()
        with self.assertRaises(cli.AntigravityError):
            self.connection()._run([], lambda line: line == 'ready', payload=b'x' * 1000000, timeout=8)
        self.assertLess(time.monotonic() - start, 4)
        with self.record.open('rb') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)

    @unittest.skipUnless(os.name == 'nt', 'Windows process containment')
    def test_job_failure_does_not_start_or_retry_cli(self):
        self.program = "record.write_text('unexpected launch')"
        with mock.patch('windows_desktop.ProcessJob', side_effect=OSError('private path')) as job:
            with self.assertRaisesRegex(cli.AntigravityError, 'could not complete') as caught:
                self.connection()._run([], self.fail, payload=b'secret')
        self.assertNotIn('private path', str(caught.exception))
        self.assertEqual(len(self.commands), 1)
        self.assertFalse(self.record.exists())
        process = job.call_args.args[0]
        self.assertIsNotNone(process.poll())
        self.assertTrue(process.stdout.closed and process.stdin.closed)

    def test_stop_during_blocked_input(self):
        self.program = "print('ready'); time.sleep(0.2); print('blocked'); time.sleep(15)"
        def receive(line):
            if line == 'ready':
                return True
            self.assertEqual(line, 'blocked')
            self.cancelled.set()
        start = time.monotonic()
        with self.assertRaisesRegex(cli.AntigravityError, 'stopped'):
            self.connection()._run([], receive, payload=b'x' * 1000000, timeout=8)
        self.assertLess(time.monotonic() - start, 5)

    def test_timeout_and_cancellation_before_init(self):
        self.program = 'time.sleep(20)'
        conn = self.connection()
        with self.assertRaisesRegex(cli.AntigravityError, 'timed out'):
            conn._run([], self.fail, timeout=0.2)
        timer = threading.Timer(0.2, conn.close)
        timer.start()
        start = time.monotonic()
        try:
            with self.assertRaisesRegex(cli.AntigravityError, 'stopped'):
                conn._run([], self.fail, timeout=9)
            self.assertLess(time.monotonic() - start, 6)
        finally:
            timer.cancel()

    def test_timeout_when_child_keeps_pipe_open(self):
        self.program = """
child = subprocess.Popen([sys.executable, '-I', '-c', 'import time;time.sleep(12)'],
                         stdout=sys.stdout, stderr=subprocess.DEVNULL,
                         creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
print(child.pid)
"""
        pids = []
        start = time.monotonic()
        with self.assertRaisesRegex(cli.AntigravityError, 'timed out'):
            self.connection()._run([], pids.append, timeout=1.5)
        self.assertLess(time.monotonic() - start, 4)
        self.assertEqual(len(pids), 1)
        if os.name == 'nt':
            from windows_desktop import _win
            kernel, _ = _win()
            child = kernel.OpenProcess(0x100000, False, int(pids[0]))  # SYNCHRONIZE
            if child:
                try:
                    self.assertEqual(kernel.WaitForSingleObject(child, 1000), 0)
                finally:
                    kernel.CloseHandle(child)
