import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConversationMetadataStore, NOTE_LIMIT, TITLE_LIMIT } from '../src/codex/conversation-metadata';
import { codexStorageKey } from '../src/codex/storage';

const project = '0123456789abcdef01234567', account = 'a'.repeat(24);
const provider = '11111111-2222-3333-4444-555555555555';
const first = '00000000-0000-4000-8000-000000000001', second = '00000000-0000-4000-8000-000000000002';

function mockLocal() {
  const values: Record<string, unknown> = {};
  const local = {
    get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.map(key => [key, values[key]]))),
    set: vi.fn(async (changes: Record<string, unknown>) => { Object.assign(values, changes); }),
    remove: vi.fn(async (key: string) => { delete values[key]; }),
  };
  type Handler = (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;
  const onChanged = { addListener: vi.fn<(listener: Handler) => void>(), removeListener: vi.fn() };
  vi.stubGlobal('chrome', { storage: { local, onChanged } });
  return { values, local, onChanged };
}

describe('local conversation titles and notes', () => {
  let storage: ReturnType<typeof mockLocal>;
  const store = createConversationMetadataStore(project, account);
  beforeEach(() => { storage = mockLocal(); });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps independent fields through concurrent edits, reloads, and clearing one field', async () => {
    const anotherTab = createConversationMetadataStore(project, account);
    await Promise.all([
      store.write(first, 'title', '  第一章  '),
      anotherTab.write(first, 'note', '  Inline <math>\n  \\alpha   '),
      store.write(second, 'title', 'Second'),
    ]);
    expect(storage.local.get).not.toHaveBeenCalled();
    const restored = await anotherTab.read([first, second, first]);
    expect(restored.get(first)).toEqual({ title: '第一章', note: 'Inline <math>\n  \\alpha' });
    expect(restored.get(second)).toEqual({ title: 'Second' });
    expect(storage.local.get).toHaveBeenCalledTimes(1);
    expect(storage.local.get.mock.calls[0][0]).toHaveLength(4);
    await store.write(first, 'title', ' \t');
    expect((await anotherTab.read([first])).get(first)).toEqual({ note: 'Inline <math>\n  \\alpha' });
    await anotherTab.write(first, 'note', '\n');
    expect((await store.read([first])).has(first)).toBe(false);
    expect(storage.local.remove).toHaveBeenCalledTimes(2);
  });

  it('isolates projects, accounts, Codex, and each API provider without touching message keys', async () => {
    const history = codexStorageKey(project, account) + ':messages';
    storage.values[history] = [{ role: 'user', text: 'original' }];
    const api = createConversationMetadataStore(project, account, provider);
    await store.write(first, 'note', 'Codex');
    await api.write(first, 'note', 'API');
    expect((await store.read([first])).get(first)?.note).toBe('Codex');
    expect((await api.read([first])).get(first)?.note).toBe('API');
    for (const other of [
      createConversationMetadataStore('b'.repeat(24), account),
      createConversationMetadataStore(project, 'c'.repeat(24)),
      createConversationMetadataStore(project, account, first),
    ]) expect(await other.read([first])).toEqual(new Map());
    expect(storage.values[history]).toEqual([{ role: 'user', text: 'original' }]);
  });

  it('does not persist or subscribe without an identified scope and rejects malformed IDs', async () => {
    for (const invalid of [
      createConversationMetadataStore(project, undefined),
      createConversationMetadataStore(project, 'unidentified'),
      createConversationMetadataStore(project, account, 'bad:provider'),
    ]) {
      expect(await invalid.read([first])).toEqual(new Map());
      await expect(invalid.write(first, 'note', 'private')).rejects.toThrow();
      invalid.subscribe(vi.fn())();
    }
    expect(await store.read([])).toEqual(new Map());
    expect(await store.read(['other:title'])).toEqual(new Map());
    await expect(store.write('other:title', 'note', 'private')).rejects.toThrow();
    expect(storage.local.get).not.toHaveBeenCalled();
    expect(storage.local.set).not.toHaveBeenCalled();
    expect(storage.onChanged.addListener).not.toHaveBeenCalled();
  });

  it('filters change events by local scope and field, handles deletion and unsubscribes', async () => {
    const watch = vi.fn(), stop = store.subscribe(watch);
    const changed = storage.onChanged.addListener.mock.calls[0][0];
    await store.write(first, 'note', 'first');
    await createConversationMetadataStore(project, account, provider).write(first, 'note', 'other');
    const [note, foreignNote] = Object.keys(storage.values);
    changed({ [note]: { newValue: 'ignore' } }, 'sync');
    changed({
      [foreignNote]: { newValue: 'private' }, [note + ':unknown']: { newValue: 'bad' },
      [note]: { newValue: '  updated  ' },
    }, 'local');
    changed({ [note]: { oldValue: 'updated' } }, 'local');
    expect(watch.mock.calls).toEqual([[first, 'note', 'updated'], [first, 'note', undefined]]);
    stop();
    expect(storage.onChanged.removeListener).toHaveBeenCalledWith(changed);
  });

  it('respects limits, ignores malformed stored fields and propagates write failures', async () => {
    await store.write(first, 'title', 'a'.repeat(TITLE_LIMIT));
    await store.write(first, 'note', 'x'.repeat(NOTE_LIMIT));
    await expect(store.write(first, 'title', 'a'.repeat(TITLE_LIMIT + 1))).rejects.toThrow();
    await expect(store.write(first, 'note', 'x'.repeat(NOTE_LIMIT + 1))).rejects.toThrow();
    expect((await store.read([first])).get(first)?.note).toHaveLength(NOTE_LIMIT);
    const [title, note] = Object.keys(storage.values);
    storage.values[title] = { bad: true };
    storage.values[note] = 'x'.repeat(NOTE_LIMIT + 1);
    expect(await store.read([first])).toEqual(new Map());
    storage.local.set.mockRejectedValueOnce(new Error('quota'));
    await expect(store.write(first, 'title', 'new')).rejects.toThrow('quota');
  });
});
