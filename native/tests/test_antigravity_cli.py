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
                return popen(args, **kwargs)  # Windows process tree cleanup.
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
        for line in ['', 'malformed', '{"event":"step_update","step_update":{"step_type":"tool","text_delta":"private"}}']:
            self.program = self.init() + 'print(%r)' % line
            with self.assertRaises(cli.AntigravityError):
                self.connection().stream([], self.fail)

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

    @unittest.skipIf(os.name == 'nt', 'POSIX orphan process group')
    def test_timeout_when_child_keeps_pipe_open(self):
        self.program = "subprocess.Popen([sys.executable,'-c','import time;time.sleep(12)'])"
        start = time.monotonic()
        with self.assertRaisesRegex(cli.AntigravityError, 'timed out'):
            self.connection()._run([], self.fail, timeout=0.4)
        self.assertLess(time.monotonic() - start, 4)
