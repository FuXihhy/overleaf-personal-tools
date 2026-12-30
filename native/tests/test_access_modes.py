"""Permission policy regressions. No user config, real model or browser."""
import io
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from test_codex_host import host, request, Messages, THREAD, FakeServer
from test_codex_sync import World, DurableServer


def ask(mode, **fields):
    return request(settings=dict(request()['settings'], accessMode=mode), **fields)


class AccessPolicyTests(unittest.TestCase):
    def test_closed_enum_no_api_no_arbitrary_cli_overrides(self):
        self.assertEqual(host.validate_request(request())['settings'].get('accessMode', 'project'), 'project')
        for invalid in ('', None, False, {}, [], 'FULL', '--sandbox', 'danger-full-access'):
            with self.subTest(invalid=invalid), self.assertRaises(host.HostError):
                host.validate_request(ask(invalid))
        for mode in host.ACCESS_MODES:
            self.assertEqual(host.validate_request(ask(mode))['settings']['accessMode'], mode)
            with self.assertRaises(host.HostError):
                host.validate_request(ask(mode, providerId=THREAD))
            for unsafe in ('approvalPolicy', 'sandbox', 'permissions', 'config', 'environments'):
                item = ask(mode)
                item['settings'][unsafe] = 'anything'
                with self.assertRaises(host.HostError):
                    host.validate_request(item)

    def test_search_changes_only_hosted_search_in_restricted_process(self):
        restricted = host.server_command('codex')
        self.assertEqual(host.server_command('codex', 'research'),
                         ['web_search="live"' if x == 'web_search="disabled"' else x for x in restricted])
        self.assertEqual(host.server_command('codex', 'full'), ['codex', 'app-server', '--stdio'])
        with self.assertRaises(host.HostError):
            host.server_command('codex', 'other')

    def test_research_disallows_hidden_search_downgrade(self):
        for cfg, restrictions in [({'web_search': 'cached'}, {}),
                                  ({'web_search': 'live', 'tools': {'web_search': False}}, {}),
                                  ({'web_search': 'live'}, {'allowedWebSearchModes': ['disabled', 'cached']})]:
            with self.subTest(cfg=cfg):
                bootstrap, run = mock.Mock(), mock.Mock()
                bootstrap.request.return_value = {'config': {'mcp_servers': {'custom': {}}}}
                run.request.side_effect = [{'config': cfg}, {'requirements': restrictions}]
                with mock.patch.object(host, '_RpcProcess', side_effect=[bootstrap, run]) as rpc:
                    with self.assertRaisesRegex(host.AccessModeUnavailable, 'live web search'):
                        host.AppServer(Path('/tmp'), access_mode='research')
                self.assertIn('mcp_servers={"custom"={enabled=false}}', rpc.call_args.args[2])
                self.assertEqual(rpc.call_args.kwargs['access_mode'], 'research')
                run.close.assert_called_once()

    def test_full_inherits_integrations_but_still_pins_reader(self):
        with mock.patch.object(host, '_RpcProcess') as rpc:
            host.AppServer(Path('/tmp'), access_mode='full').close()
            self.assertEqual(rpc.call_count, 1)
            self.assertEqual(rpc.call_args.args[2], [host.project_reader_override()])
            self.assertEqual(rpc.call_args.kwargs['access_mode'], 'full')

    def test_local_named_profile_or_implicit_defaults_beat_previous_turn(self):
        server = mock.Mock()
        server.request.return_value = {'config': {'default_permissions': 'my-profile', 'approval_policy': 'untrusted'}}
        self.assertEqual(host.local_resume_access(server, Path('/tmp')),
                         {'permissions': 'my-profile', 'approvalPolicy': 'untrusted'})
        server.request.side_effect = [{'config': {}}, {'activePermissionProfile': {'id': ':read-only'},
                                                      'approvalPolicy': 'on-request'}]
        self.assertEqual(host.local_resume_access(server, Path('/tmp')),
                         {'permissions': ':read-only', 'approvalPolicy': 'on-request'})
        self.assertTrue(server.request.call_args.args[1]['ephemeral'])
        server.request.side_effect = [{'config': {}}, {'sandbox': {'type': 'unknown'}}]
        with self.assertRaises(host.AccessModeUnavailable):
            host.local_resume_access(server, Path('/tmp'))

    def test_application_instructions_are_fresh_and_do_not_promote_website_text(self):
        for mode in host.ACCESS_MODES:
            item = ask(mode)
            item['settings']['instructions'] = 'UNTRUSTED_STYLE'
            item['files'][0]['content'] = 'UNTRUSTED_MANUSCRIPT'
            context = host.additional_context(item)
            app = context.pop(host.APPLICATION_CONTEXT_SLOT)
            self.assertEqual(app, {'kind': 'application', 'value': host.access_instructions(mode)})
            self.assertNotIn('UNTRUSTED_', app['value'])
            self.assertLessEqual(len(app['value'].encode()), host.MAX_VALUE_BYTES)
            self.assertTrue(all(c['kind'] == 'untrusted' for c in context.values()))
            self.assertIn('UNTRUSTED_MANUSCRIPT', str(context))
            if mode != 'project':
                self.assertIn('UNTRUSTED_STYLE', str(context))
                self.assertNotIn('execute commands, browse,', app['value'])


class ModeServer(DurableServer):
    def request(self, method, params, timeout=None):
        if method == 'config/read':
            return {'config': {'sandbox_mode': 'workspace-write', 'approval_policy': 'on-request'}}
        return super().request(method, params, timeout)


class ModeTurnTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.world, self.messages = World(), Messages()
        patch = mock.patch.object(host, 'write_message', self.messages.add)
        patch.start()
        self.addCleanup(patch.stop)
        def factory(cwd, access_mode='project', **kwargs):
            server = ModeServer(cwd, self.world)
            server.access_mode = access_mode
            self.world.instances.append(server)
            return server
        self.store = host.SessionStore(Path(temp.name).resolve() / 'state')
        self.ipc = mock.Mock()
        self.native = host.NativeHost(io.BytesIO(), self.store, factory, desktop_factory=self.ipc)
        self.addCleanup(self.native.close)

    def test_same_chat_switching_modes_both_ways_restores_policy(self):
        for index, mode in enumerate(('project', 'research', 'full', 'project', 'full', 'research')):
            identifier = 'turn-%s' % index
            self.native.handle(ask(mode, id=identifier))
            self.assertEqual(self.messages.wait('done', identifier)['threadId'], THREAD)
            run = self.world.instances[-1]
            self.assertEqual(run.access_mode, mode)
            self.assertTrue(run.closed)
            by_method = dict(run.calls)
            opening = by_method['thread/resume' if index else 'thread/start']
            turn = by_method['turn/start']
            self.assertEqual(opening['developerInstructions'], host.access_instructions(mode))
            self.assertEqual(turn['collaborationMode']['settings']['developer_instructions'], opening['developerInstructions'])
            if mode == 'full':
                self.assertEqual(opening['sandbox'], 'workspace-write')
                self.assertEqual(opening['approvalPolicy'], 'on-request')
                self.assertNotEqual(opening['cwd'], str(self.store.root))
                self.assertEqual(turn['approvalsReviewer'], 'user')
                for key in ('sandboxPolicy', 'environments', 'disabledPluginIds', 'approvalPolicy'):
                    self.assertNotIn(key, turn)
            else:
                self.assertEqual(opening['config']['web_search'], 'live' if mode == 'research' else 'disabled')
                self.assertFalse(opening['useSearchMcp'])
                self.assertEqual(turn['sandboxPolicy'], {'type': 'readOnly', 'networkAccess': False})
                self.assertEqual(turn['environments'], [])
        self.assertEqual([len(c) for c in self.world.contexts], list(range(6)))

    def test_full_new_thread_uses_local_defaults_not_sandbox_from_page(self):
        self.native.handle(ask('full'))
        self.messages.wait('done')
        start = dict(self.world.instances[0].calls)['thread/start']
        self.assertEqual(start['approvalsReviewer'], 'user')
        for key in ('config', 'approvalPolicy', 'sandbox', 'environments', 'permissions'):
            self.assertNotIn(key, start)

    def test_full_resume_retry_does_not_merge_old_sandbox_with_new_profile(self):
        self.store.write(request(), THREAD)
        self.world.owner = 'desktop'
        def local_policy(server, cwd):
            if len(self.world.instances) == 1:
                return {'sandbox': 'workspace-write', 'approvalPolicy': 'on-request'}
            self.world.owner = None
            return {'permissions': ':read-only', 'approvalPolicy': 'never'}
        with mock.patch.object(host, 'local_resume_access', side_effect=local_policy):
            self.native.handle(ask('full'))
            self.messages.wait('done')
        first, retry = (dict(instance.calls)['thread/resume'] for instance in self.world.instances)
        self.assertEqual(first['sandbox'], 'workspace-write')
        self.assertNotIn('permissions', first)
        self.assertEqual(retry['permissions'], ':read-only')
        self.assertEqual(retry['approvalPolicy'], 'never')
        self.assertNotIn('sandbox', retry)
        self.assertEqual(len(self.world.contexts), 1)

    def test_legacy_owner_cannot_silently_change_mode(self):
        self.store.write(request(), THREAD)
        self.world.owner = 'desktop'
        for mode in ('full', 'research'):
            self.native.handle(ask(mode, id=mode))
            error = self.messages.wait('error', mode)
            self.assertTrue(error['notAccepted'])
            self.assertEqual(error['errorCode'], 'desktop_unavailable')
            self.assertIn('access mode', error['message'])
            self.ipc.assert_not_called()
            self.assertFalse(self.world.contexts)

    def test_steering_cannot_change_active_mode(self):
        self.native.server = FakeServer(self.store.root)
        self.native.busy, self.native.active_op = True, 'ask'
        self.native.active_scope = self.store.key(request())
        self.native.active_thread, self.native.active_turn = THREAD, 'active'
        for current, attempted in [('full', 'research'), ('project', 'full'), ('research', 'project')]:
            self.native.server_access = current
            steer = ask(attempted, op='steer', expectedConversationId=THREAD, expectedTurnId='active')
            with self.assertRaisesRegex(host.HostError, 'access mode'):
                self.native.steer(steer)
            self.assertEqual(self.native.server.calls, [])

    def test_history_connections_never_reuse_elevated_process(self):
        initial = self.native.connect(access_mode='full')
        following = self.native.connect()
        self.assertTrue(initial.closed)
        self.assertIsNot(initial, following)
        self.assertEqual(following.access_mode, 'project')
