"""Synthetic native response/history regressions; never reads a real conversation."""
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from test_codex_host import host, request, Messages, THREAD, TURN
from test_codex_history import HistoryServer, history
from desktop_state import AssistantResponse, DesktopAnswerTooLarge


def agent(identifier, text='', phase='final_answer', **extra):
    return dict(type='agentMessage', id=identifier, text=text, phase=phase, **extra)


class ResponseAccumulatorTests(unittest.TestCase):
    def test_commentary_stays_separate_when_final_starts_and_corrects(self):
        response = AssistantResponse()
        response.update(agent('c', phase='commentary'))
        response.delta('c', 'Checking the definition.')
        self.assertEqual(response.view(), {'text': '', 'activity': 'Checking the definition.', 'activityStatus': 'active'})
        response.update(agent('c', 'Checking the definition.', 'commentary'), completed=True)
        response.update(agent('f'))
        response.delta('f', 'An incomplete answer')
        self.assertEqual(response.view()['activityStatus'], 'completed')
        response.update(agent('f', 'Final.'), completed=True)
        self.assertEqual(response.view('completed'), {'text': 'Final.', 'activity': 'Checking the definition.', 'activityStatus': 'completed'})

    def test_late_phase_metadata_reclassifies_instead_of_duplicating(self):
        response = AssistantResponse()
        response.delta('late', 'The answer')
        self.assertEqual(response.view()['activity'], 'The answer')
        response.update(agent('late', 'The answer'), completed=True)
        response.delta('late', 'late duplicate')
        response.ingest([agent('late', 'The answer')], completed=True)
        self.assertEqual(response.view(), {'text': 'The answer', 'activity': '', 'activityStatus': 'completed'})

    def test_late_explicit_delta_phase_reclassifies_the_existing_item(self):
        response = AssistantResponse(); response.delta('late', 'Final prefix ')
        response.delta('late', 'continued', phase='final_answer')
        self.assertEqual(response.view(), {'text': 'Final prefix continued', 'activity': '', 'activityStatus': 'completed'})

    def test_late_start_cannot_reopen_completed_item_for_duplicate_delta(self):
        response = AssistantResponse(); response.update(agent('f', 'Canonical answer'), completed=True)
        response.update(agent('f'))
        response.delta('f', 'Canonical answer')
        self.assertEqual(response.view()['text'], 'Canonical answer')

    def test_legacy_phase_less_completed_item_is_final_but_commentary_phase_survives(self):
        response = AssistantResponse()
        response.delta('legacy', 'Legacy')
        response.update({'type': 'agentMessage', 'id': 'legacy', 'text': 'Legacy'}, completed=True)
        response.update(agent('c', 'Progress', 'commentary'))
        response.update({'type': 'agentMessage', 'id': 'c', 'text': 'Progress'}, completed=True)
        self.assertEqual(response.view()['text'], 'Legacy')
        self.assertEqual(response.view()['activity'], 'Progress')

    def test_multiple_items_keep_order_and_canonical_replacements_do_not_append(self):
        response = AssistantResponse()
        items = [agent('c1', 'First check.', 'commentary'), agent('c2', 'Second check.', 'commentary'),
                 agent('f1', 'First answer.'), agent('f2', 'Second answer.')]
        response.ingest(items)
        response.ingest(items, completed=True)
        self.assertEqual(response.view()['activity'], 'First check.\n\nSecond check.')
        self.assertEqual(response.view()['text'], 'First answer.\n\nSecond answer.')
        response.update(agent('f1', 'Corrected.'), completed=True)
        self.assertEqual(response.view()['text'], 'Corrected.\n\nSecond answer.')

    def test_hidden_reasoning_async_and_unknown_phases_are_excluded(self):
        response = AssistantResponse()
        response.ingest([{'type': 'reasoning', 'id': 'r', 'text': 'Private chain'},
                         {'type': 'commandExecution', 'text': 'Private tool output'},
                         agent('async', 'Other conversation', delivery='async'),
                         agent('analysis', 'Private analysis', 'analysis')])
        response.delta('async', 'more private')
        response.delta('unknown-phase', 'more private', phase='analysis')
        self.assertEqual(response.view(), {'text': '', 'activity': '', 'activityStatus': 'active'})

    def test_interrupted_and_failed_process_only_turns_remain_visible(self):
        response = AssistantResponse(); response.ingest([agent('c', 'Checking.', 'commentary')])
        for status in ('interrupted', 'failed'):
            self.assertEqual(response.view(status), {'text': '', 'activity': 'Checking.', 'activityStatus': 'interrupted'})
        self.assertEqual(response.view('completed')['activityStatus'], 'completed')

    def test_combined_channels_and_json_escaping_obey_native_frame_budget(self):
        response = AssistantResponse(); response.ingest([agent('c', 'c' * 225000, 'commentary'), agent('f', 'f' * 225001)])
        with self.assertRaises(DesktopAnswerTooLarge): response.view()
        response = AssistantResponse(); response.ingest([agent('c', '\x01' * 150000, 'commentary')])
        with self.assertRaises(DesktopAnswerTooLarge): response.view()


class ResponseNativeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.messages = Messages()
        self.patch = mock.patch.object(host, 'write_message', self.messages.add); self.patch.start()
        self.server = HistoryServer(Path(self.temp.name).resolve())
        self.native = host.NativeHost(io.BytesIO(), host.SessionStore(Path(self.temp.name).resolve() / 'state'), lambda cwd, **kw: self.server)
        self.events = []
        original = self.server.request
        def scripted(method, params, timeout=None):
            if method != 'turn/start': return original(method, params, timeout)
            self.server.calls.append((method, params)); self.server.current_turn = TURN
            for event in self.events: self.server.events.put(event)
            return {'turn': {'id': TURN}}
        self.server.request = scripted

    def tearDown(self):
        self.native.close(); self.patch.stop(); self.temp.cleanup()

    def item(self, method, item):
        return {'method': method, 'params': {'threadId': THREAD, 'turnId': TURN, 'item': item}}

    def delta(self, identifier, text, **extra):
        return {'method': 'item/agentMessage/delta', 'params': dict(threadId=THREAD, turnId=TURN, itemId=identifier, delta=text, **extra)}

    def terminal(self, status='completed', items=None):
        return {'method': 'turn/completed', 'params': {'threadId': THREAD, 'turn': {'id': TURN, 'status': status, 'items': items or []}}}

    def test_streaming_transition_snapshot_then_final_and_history_have_no_concatenation(self):
        self.events = [self.item('item/started', agent('c', phase='commentary')), self.delta('c', 'Checking.'),
                       self.item('item/completed', agent('c', 'Checking.', 'commentary')),
                       self.item('item/started', agent('f')), self.delta('f', 'Answer draft'),
                       self.item('item/completed', agent('f', 'Answer.')), self.delta('f', 'duplicate'), self.terminal()]
        self.native.handle(request()); done = self.messages.wait('done')
        self.assertEqual((done['text'], done['activity'], done['activityStatus']), ('Answer.', 'Checking.', 'completed'))
        snapshots = [e for e in self.messages.values if e['type'] == 'response']
        self.assertTrue(any(e['text'] == '' and e['activity'] == 'Checking.' and e['activityStatus'] == 'active' for e in snapshots))
        self.assertTrue(any(e['text'] == 'Answer draft' and e['activityStatus'] == 'completed' for e in snapshots))
        self.assertTrue(all(e['turnId'] == TURN for e in snapshots))
        self.assertFalse(any(e['type'] == 'delta' for e in self.messages.values))
        stored = self.native.store.page(request())['messages'][-1]
        self.assertEqual((stored['text'], stored['activity'], stored['activityStatus']), ('Answer.', 'Checking.', 'completed'))
        self.assertEqual(len([e for e in snapshots if e['text'] == 'Answer.']), 1)

    def test_interruption_and_disconnect_preserve_process_only_history(self):
        for method in ('interrupted', 'bridge/disconnected'):
            with self.subTest(method=method):
                self.events = [self.item('item/started', agent('c', phase='commentary')), self.delta('c', 'Checking.')]
                self.events += [self.terminal('interrupted') if method == 'interrupted' else {'method': method}]
                identifier = 'ask-' + method.replace('/', '-')
                self.native.handle(request(id=identifier))
                self.messages.wait('done' if method == 'interrupted' else 'error', identifier)
                saved = self.native.store.page(request())['messages'][-1]
                self.assertEqual((saved['text'], saved['activity'], saved['activityStatus']), ('', 'Checking.', 'interrupted'))

    def test_failed_turn_emits_separated_interrupted_snapshot_and_keeps_history(self):
        self.events = [self.item('item/started', agent('c', phase='commentary')), self.delta('c', 'Checking.'),
                       self.item('item/completed', agent('f', 'Partial final')), self.terminal('failed')]
        self.native.handle(request()); self.messages.wait('error')
        last = [e for e in self.messages.values if e['type'] == 'response'][-1]
        self.assertEqual((last['text'], last['activity'], last['activityStatus']), ('Partial final', 'Checking.', 'interrupted'))
        saved = self.native.store.page(request())['messages'][-1]
        self.assertEqual(saved['activityStatus'], 'interrupted')

    def test_canonical_refresh_retains_activity_and_fingerprints_process_only_changes(self):
        self.native.store.write(request(), THREAD)
        def refresh(identifier, text, status='inProgress', extra=None):
            items = [agent('c', text, 'commentary')] if text is not None else []
            self.server.pages = [{'data': [{'id': TURN, 'status': status, 'items': items + (extra or [])}], 'nextCursor': None}]
            self.native.handle(history(id=identifier)); return self.messages.wait('history', identifier)
        first = refresh('history-1', 'Checking.')
        second = refresh('history-2', 'Checking more.')
        self.assertEqual(first['messages'][0]['text'], '')
        self.assertEqual(first['messages'][0]['activityStatus'], 'active')
        self.assertEqual(second['messages'][0]['activity'], 'Checking more.')
        self.assertNotEqual(first['syncRevision'], second['syncRevision'])
        completed = refresh('history-3', None, 'completed', [agent('f', 'Final.')])
        self.assertEqual(completed['messages'][0]['activity'], 'Checking more.')
        self.assertEqual(completed['messages'][0]['text'], 'Final.')
        self.assertEqual(completed['messages'][0]['activityStatus'], 'completed')
        restored = host.SessionStore(self.native.store.root).page(request())['messages'][0]
        self.assertEqual(restored, completed['messages'][0])

    def test_interrupted_snapshot_with_only_commentary_keeps_streamed_partial_answer(self):
        self.native.store.write(request(), THREAD)
        self.native.store.record(request(), THREAD, TURN + ':assistant', 'assistant', 'Partial.', activity='Check.', activity_status='interrupted')
        self.server.pages = [{'data': [{'id': TURN, 'status': 'interrupted', 'items': [agent('c', 'Check.', 'commentary')]}], 'nextCursor': None}]
        self.native.handle(history()); message = self.messages.wait('history', 'history-read')['messages'][0]
        self.assertEqual((message['text'], message['activity'], message['activityStatus']), ('Partial.', 'Check.', 'interrupted'))

    def test_canonical_final_reclassifies_cached_provisional_activity_without_duplication(self):
        self.native.store.write(request(), THREAD)
        self.native.store.record(request(), THREAD, TURN + ':assistant', 'assistant', '',
                                 activity='Known progress.\n\nThe final answer.', activity_status='interrupted',
                                 confirmed_activity='Known progress.')
        self.server.pages = [{'data': [{'id': TURN, 'status': 'completed', 'items': [agent('f', 'The final answer.')]}], 'nextCursor': None}]
        self.native.handle(history()); saved = self.messages.wait('history', 'history-read')['messages'][0]
        self.assertEqual((saved['text'], saved['activity']), ('The final answer.', 'Known progress.'))

    def test_unknown_stream_phase_provenance_survives_restart_and_canonical_resolution(self):
        self.events = [self.delta('unknown', 'Final answer.'), self.terminal('interrupted')]
        self.native.handle(request()); self.messages.wait('done')
        restored = host.SessionStore(self.native.store.root)
        cached = restored.assistant_display(request(), THREAD, TURN)
        self.assertEqual((cached['activity'], cached['confirmed_activity']), ('Final answer.', ''))
        self.server.pages = [{'data': [{'id': TURN, 'status': 'completed', 'items': [agent('unknown', 'Final answer.')]}], 'nextCursor': None}]
        self.native.handle(history()); saved = self.messages.wait('history', 'history-read')['messages'][0]
        self.assertEqual(saved['text'], 'Final answer.')
        self.assertNotIn('activity', saved)

    def test_large_escaped_activity_history_pages_never_mix_or_drop_channels(self):
        self.native.store.write(request(), THREAD)
        activity, answer = '\x01' * 240000, 'Final.'
        self.native.store.record(request(), THREAD, TURN + ':assistant', 'assistant', answer, activity=activity, activity_status='completed')
        all_messages, cursor = [], None
        while True:
            value = request()
            if cursor: value['cursor'] = cursor
            page = self.native.store.page(value)
            self.assertLess(len(json.dumps(page, ensure_ascii=False).encode()), 700000)
            all_messages = page['messages'] + all_messages
            cursor = page.get('nextCursor')
            if not cursor: break
        self.assertEqual(''.join(m['text'] for m in all_messages), answer)
        self.assertEqual(''.join(m.get('activity', '') for m in all_messages), activity)
        self.native.store.record(request(), THREAD, TURN + ':assistant', 'assistant', 'Corrected.', activity='Short.', activity_status='completed')
        self.assertEqual(len(self.native.store.page(request())['messages']), 1)

    def test_existing_desktop_history_larger_than_live_limit_is_imported_in_full(self):
        self.native.store.write(request(), THREAD)
        answer = 'a' * 470000
        self.server.pages = [{'data': [{'id': TURN, 'status': 'completed', 'items': [agent('f', answer)]}], 'nextCursor': None}]
        self.native.handle(history()); message = self.messages.wait('history', 'history-read')['messages'][0]
        self.assertEqual(message['text'], answer)


if __name__ == '__main__': unittest.main()
