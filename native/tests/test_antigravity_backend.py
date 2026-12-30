"""Local Antigravity conversation tests. No CLI, credentials or network."""
import hashlib
import io
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

from test_api_provider import FakeHost
from test_codex_host import host, request, Messages
import api_provider as api
from project_context import ProjectContextStore


PROVIDER = '00000000-0000-5000-8000-000000000a91'


class AntigravityBackendTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        self.host = FakeHost(host.SessionStore(root / 'history'))
        self.host.project_context = ProjectContextStore(self.host.store.root / 'project-context')
        self.profiles = api.ProfileStore(root / 'profiles')
        self.http = mock.Mock(side_effect=AssertionError('Unexpected HTTP connection'))
        self.backend = api.APIBackend(self.host, self.profiles, 'Codex-only instructions', self.http)
        self.addCleanup(self.backend.close)
        patch = mock.patch.object(api, 'AntigravityConnection')
        self.driver = patch.start()
        self.addCleanup(patch.stop)
        self.connection = self.driver.return_value
        self.connection.stream.side_effect = lambda messages, emit: emit('Synthetic answer')
        self.req = request(providerId=PROVIDER)

    def tearDown(self):
        self.http.assert_not_called()

    def snapshot(self, text):
        files = {'main.tex': '\\input{part}', 'part.tex': text}
        manifest = [{'path': path, 'bytes': len(value.encode()),
                     'sha256': hashlib.sha256(value.encode()).hexdigest()} for path, value in files.items()]
        scope = self.host.store.key(self.req)
        cache = self.host.project_context
        upload = cache.begin(scope, 'main.tex', manifest)
        for path, value in files.items():
            cache.chunk(scope, upload, path, 0, value)
        return cache.commit(scope, upload)

    def messages(self):
        return self.connection.stream.call_args.args[0]

    def test_builtin_cannot_be_saved_deleted_probed_or_replaced_by_profile(self):
        self.assertEqual(api.ANTIGRAVITY_PROVIDER_ID, PROVIDER)
        profile = {'name': 'Synthetic', 'baseUrl': 'http://localhost', 'model': 'synthetic'}
        for value in [PROVIDER, PROVIDER.upper()]:
            for method in [self.profiles.delete, self.profiles.get, self.profiles.test]:
                with self.assertRaisesRegex(api.APIError, 'built-in'):
                    method(value)
            with self.assertRaisesRegex(api.APIError, 'built-in'):
                self.profiles.save(dict(profile, id=value))
            with self.assertRaisesRegex(api.APIError, 'built-in'):
                self.profiles._validate(dict(profile, id=value))
        self.assertEqual(self.profiles.list(), [])
        self.driver.assert_not_called()

    def test_native_management_commands_cannot_target_reserved_id(self):
        for op in ['provider-save', 'provider-test', 'provider-delete']:
            fields = {'profile': {'id': PROVIDER.upper()}} if op == 'provider-save' else {'providerId': PROVIDER}
            with self.subTest(op=op), self.assertRaisesRegex(host.HostError, 'built-in'):
                host.validate_request(dict(version=1, id='profile', op=op, **fields))

    def test_native_ask_requires_matching_source_and_rejects_api_only_options(self):
        settings = {'providerId': PROVIDER, 'apiModel': 'fake-model'}
        for key, value in [('apiMaxToolCalls', 5), ('apiMaxReadRounds', 12), ('apiTimeoutSeconds', 200),
                           ('accessMode', 'full'), ('apiModel', 'invalid name')]:
            with self.subTest(key=key), self.assertRaises(host.HostError):
                host.validate_request(dict(self.req, settings={**settings, key: value}))
        other = '11111111-2222-3333-4444-555555555555'
        for top, selected in [(PROVIDER, {}), (PROVIDER, {'providerId': other}), (other, settings), (None, settings)]:
            with self.subTest(top=top, selected=selected), self.assertRaises(host.HostError):
                host.validate_request(dict(self.req, providerId=top, settings=selected))

    def test_native_turn_routes_through_cli_with_correct_project_and_history(self):
        messages = Messages()
        server = mock.Mock(side_effect=AssertionError('Unexpected Codex request'))
        snapshot_id = self.snapshot('Unique manuscript text')
        settings = dict(self.req['settings'], providerId=PROVIDER, apiModel='fake-model', model='ignored-codex-model')
        value = dict(self.req, providerId=PROVIDER.upper(), settings=settings, snapshotId=snapshot_id, files=[])
        with mock.patch.object(host, 'write_message', messages.add):
            native = host.NativeHost(io.BytesIO(), self.host.store, server)
            native.api_backend.connection_factory = self.http
            try:
                with mock.patch.object(api, 'MAX_INPUT', 1024):
                    native.handle(dict(value, id='oversized'))
                    self.assertTrue(messages.wait('error', 'oversized')['notAccepted'])
                    self.driver.assert_not_called()
                    self.assertFalse(native.source_requests)
                native.handle(value)
                answer = messages.wait('done')
                self.assertEqual(answer['text'], 'Synthetic answer')
                self.driver.assert_called_once_with('fake-model', native.cancelled)
                self.connection.preflight.assert_called_once_with()
                self.connection.close.assert_called_once_with()
                self.assertIn('Unique manuscript text', self.messages()[-1]['content'])
                self.assertNotIn(snapshot_id, json.dumps(self.messages()))
                self.assertFalse(native.source_requests)
                native.handle(dict(version=1, id='history', op='history-read', providerId=PROVIDER,
                                   projectId=value['projectId'], accountId=value['accountId']))
                page = messages.wait('history', 'history')
                self.assertEqual(page['conversationId'], answer['threadId'])
                self.assertEqual(page['messages'][-1]['text'], 'Synthetic answer')
                self.assertEqual(native.profiles.list(), [])
                server.assert_not_called()
            finally:
                native.close()

    def test_native_preflight_rejects_missing_cli_login_and_model_before_history(self):
        messages = Messages()
        value = dict(self.req, settings={'providerId': PROVIDER, 'apiModel': 'synthetic'},
                     snapshotId=self.snapshot('Unsent manuscript'), files=[])
        server = mock.Mock(side_effect=AssertionError('Unexpected Codex request'))
        with mock.patch.object(host, 'write_message', messages.add):
            native = host.NativeHost(io.BytesIO(), self.host.store, server)
            native.api_backend.connection_factory = self.http
            try:
                for stage in ('missing', 'auth', 'model'):
                    error = api.AntigravityError('Unavailable ' + stage, auth_required=stage == 'auth')
                    self.driver.side_effect = error if stage == 'missing' else None
                    self.connection.preflight.side_effect = error
                    native.handle(dict(value, id=stage))
                    event = messages.wait('error', stage)
                    self.assertTrue(event['notAccepted'])
                    self.assertEqual(event.get('errorCode'), 'auth_required' if stage == 'auth' else None)
                    self.assertEqual(event['message'], str(error))
                    self.assertIsNone(native.api_backend.active_connection)
                    self.assertFalse(native.cache.pins(native.store.key(value)))
                self.assertEqual([event['type'] for event in messages.values], ['error'] * 3)
                self.assertEqual(native.api_backend.store_for(value).list(value)['conversations'], [])
                self.assertEqual(self.connection.close.call_count, 2)
                self.connection.stream.assert_not_called()
                server.assert_not_called()
            finally:
                native.close()

    def test_cancel_during_preflight_closes_connection_without_starting_turn(self):
        started, released = threading.Event(), threading.Event()
        def check():
            started.set()
            released.wait(2)
            raise api.AntigravityError('Stopped')
        self.connection.preflight.side_effect = check
        self.connection.close.side_effect = released.set
        worker = threading.Thread(target=self.backend.ask, args=(self.req,))
        worker.start()
        try:
            self.assertTrue(started.wait(2))
            self.assertIs(self.backend.active_connection, self.connection)
            self.assertEqual(self.host.events, [])
            self.backend.cancel()
        finally:
            worker.join(3)
        self.assertFalse(worker.is_alive())
        self.assertIsNone(self.backend.active_connection)
        self.connection.stream.assert_not_called()
        self.connection.close.assert_called_once_with()
        self.assertEqual([e['type'] for e in self.host.events], ['error'])
        self.assertTrue(self.host.events[0]['notAccepted'])
        self.assertTrue(self.host.events[0]['cancelled'])
        self.assertIsNone(self.backend.store_for(self.req).read(self.req))

    def test_failed_preflight_preserves_existing_conversation_and_history(self):
        self.backend.ask(self.req)
        store = self.backend.store_for(self.req)
        previous, page = store.read(self.req), store.page(self.req)
        self.connection.preflight.side_effect = api.AntigravityError('Unavailable')
        with self.assertRaises(api.AntigravityPreflightError):
            self.backend.ask(dict(self.req, question='Unsent question'))
        self.assertEqual(store.read(self.req), previous)
        self.assertEqual(store.page(self.req)['messages'], page['messages'])
        self.assertEqual(self.connection.stream.call_count, 1)
        self.assertEqual(self.connection.close.call_count, 2)

    def test_admission_exception_also_closes_verified_connection(self):
        store = self.backend.store_for(self.req)
        with mock.patch.object(store, 'write', side_effect=OSError('Disk full')):
            with self.assertRaisesRegex(OSError, 'Disk full'):
                self.backend.ask(self.req)
        self.connection.preflight.assert_called_once_with()
        self.connection.stream.assert_not_called()
        self.connection.close.assert_called_once_with()
        self.assertIsNone(self.backend.active_connection)

    def test_status_discovers_cli_models_and_reports_authentication_failure(self):
        models = [{'id': 'fake-model', 'displayName': 'Synthetic model', 'efforts': []}]
        self.connection.models.return_value = models
        self.backend.status(self.req)
        self.driver.assert_called_once_with('', self.host.cancelled)
        event = self.host.events[-1]
        self.assertTrue(event['available'] and event['authenticated'])
        self.assertEqual(event['models'], models)
        self.connection.close.assert_called_once()
        self.connection.models.side_effect = api.AntigravityError('Login required', auth_required=True)
        self.backend.status(self.req)
        event = self.host.events[-1]
        self.assertFalse(event['available'] or event['authenticated'])
        self.assertEqual(event['errorCode'], 'auth_required')
        self.assertEqual(event['models'], [])
        self.assertEqual(self.connection.close.call_count, 2)
        self.driver.side_effect = api.AntigravityError('CLI not installed')
        self.backend.status(self.req)
        self.assertEqual(self.host.events[-1]['errorCode'], 'api_unavailable')
        self.connection.stream.assert_not_called()

    def test_current_source_only_and_replay_after_restart(self):
        first = dict(self.req, snapshotId=self.snapshot('Old source Ω'), question='First question',
                     answerQuote={'text': 'Quoted reply', 'messageId': 'hidden-quote-id'},
                     projectSnapshot={'snapshot_id': 'private-reference'},
                     settings={'instructions': 'My writing preferences', 'apiModel': 'fake-model'})
        self.backend.ask(first)
        self.driver.assert_called_once_with('fake-model', self.host.cancelled)
        self.assertEqual([e['type'] for e in self.host.events], ['started', 'delta', 'done'])
        self.assertEqual(self.host.events[-1]['text'], 'Synthetic answer')
        messages = self.messages()
        self.assertEqual([m['role'] for m in messages], ['system', 'user'])
        wire = json.dumps(messages, ensure_ascii=False)
        for value in ['First question', 'My writing preferences', 'x+y', 'Quoted reply',
                      'main.tex', 'input{part}', 'part.tex', 'Old source Ω']:
            self.assertIn(value, wire)
        for value in [first['projectId'], first['accountId'], first['snapshotId'], PROVIDER,
                      'private-reference', 'hidden-quote-id', 'Codex-only instructions',
                      'Some definitions.', 'snapshot_id', 'read_project_file']:
            self.assertNotIn(value, wire)
        store = self.backend.store_for(first)
        with store.database(first) as db:
            prompt, status = db.execute('SELECT prompt, status FROM api_turns').fetchone()
        self.assertEqual(status, 'completed')
        self.assertNotIn('Old source', prompt)
        self.assertNotIn(first['snapshotId'], prompt)
        self.assertIn('Quoted reply', prompt)
        restarted = api.APIBackend(self.host, self.profiles, connection_factory=self.http)
        restarted.ask(dict(self.req, snapshotId=self.snapshot('Updated text'), question='Second question'))
        messages = self.messages()
        self.assertEqual([m['role'] for m in messages], ['system', 'user', 'assistant', 'user'])
        self.assertEqual(messages[1]['content'], prompt)
        self.assertEqual(messages[2]['content'], 'Synthetic answer')
        self.assertIn('Updated text', messages[-1]['content'])
        self.assertNotIn('Old source', json.dumps(messages))
        self.assertEqual(self.connection.stream.call_count, 2)

    def test_history_navigation_and_scope_isolation(self):
        self.backend.ask(self.req)
        self.driver.assert_called_once_with('', self.host.cancelled)
        self.assertIn('Some definitions.', self.messages()[-1]['content'])
        store = self.backend.store_for(self.req)
        previous = store.read(self.req)
        self.assertIsNone(self.host.store.read(self.req))
        self.assertIsNone(store.read(dict(self.req, accountId='other-account')))
        self.assertIsNone(store.read(dict(self.req, projectId='a' * 24)))
        profile = self.profiles.save({'name': 'Synthetic', 'baseUrl': 'http://localhost', 'model': 'fake'})
        other = dict(self.req, providerId=profile['id'])
        self.assertIsNone(self.backend.store_for(other).read(other))
        self.backend.new_chat(dict(self.req, op='new-chat'))
        self.assertIsNone(store.read(self.req))
        self.backend.history(dict(self.req, op='history-select', conversationId=previous))
        self.assertEqual(self.host.events[-1]['messages'][-1]['text'], 'Synthetic answer')
        self.backend.ask(dict(self.req, files=[], question='No source question'))
        self.assertNotIn('Some definitions.', json.dumps(self.messages()))

    def test_invalid_scope_and_oversize_never_start_turn_or_send_partial_files(self):
        snapshot = self.snapshot('Some text')
        with self.assertRaisesRegex(api.APIError, 'another project'):
            self.backend.ask(dict(self.req, accountId='another', snapshotId=snapshot))
        with mock.patch.object(api, 'MAX_INPUT', 9000):
            with self.assertRaisesRegex(api.APIError, 'too large for Antigravity'):
                self.backend.ask(dict(self.req, snapshotId=self.snapshot('\\' * 3000)))
        self.driver.assert_not_called()
        self.assertEqual(self.host.events, [])
        self.assertIsNone(self.backend.store_for(self.req).read(self.req))

    def test_large_context_drops_only_old_turns_with_notice(self):
        self.backend.ask(dict(self.req, question='Old question' * 500))
        self.backend.ask(dict(self.req, question='Recent question'))
        with mock.patch.object(api, 'MAX_INPUT', 6000):
            self.backend.ask(dict(self.req, snapshotId=self.snapshot('x' * 2000 + 'End of file')))
        messages = self.messages()
        self.assertIn('omitted', messages[0]['content'])
        self.assertNotIn('Old question', json.dumps(messages))
        self.assertIn('Recent question', messages[1]['content'])
        self.assertIn('End of file', messages[-1]['content'])

    def test_failed_and_cancelled_turns_are_visible_but_not_replayed(self):
        def fail(messages, emit):
            emit('Partial answer')
            raise api.AntigravityError('CLI unavailable')
        self.connection.stream.side_effect = fail
        with self.assertRaisesRegex(api.APIError, 'CLI unavailable'):
            self.backend.ask(self.req)
        self.assertEqual(self.connection.stream.call_count, 1)

        def cancel(messages, emit):
            emit('Interrupted answer')
            self.assertIs(self.backend.active_connection, self.connection)
            self.backend.cancel()
            self.assertTrue(self.host.cancelled.is_set())
            self.assertTrue(self.connection.close.called)
            raise api.AntigravityError('Cancelled')
        self.connection.reset_mock()
        self.connection.stream.side_effect = cancel
        self.backend.ask(self.req)
        self.assertIsNone(self.backend.active_connection)
        self.assertTrue(self.host.events[-1]['cancelled'])
        store = self.backend.store_for(self.req)
        self.assertEqual([m['text'] for m in store.page(self.req)['messages'] if m['role'] == 'assistant'],
                         ['Partial answer', 'Interrupted answer'])
        self.host.cancelled.clear()
        self.connection.stream.side_effect = lambda messages, emit: emit('New answer')
        self.backend.ask(self.req)
        self.assertEqual([m['role'] for m in self.messages()], ['system', 'user'])
