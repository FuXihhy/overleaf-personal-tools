// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConversationHistory } from '../src/codex/conversation-history';
import type { ConversationField, ConversationMetadata, ConversationMetadataStore } from '../src/codex/conversation-metadata';

function localStore() {
  const values = new Map<string, ConversationMetadata>(), stop = vi.fn();
  const read = vi.fn(async () => new Map(values));
  const write = vi.fn(async (id: string, field: ConversationField, value: string) => {
    values.set(id, { ...values.get(id), [field]: value || undefined });
  });
  const subscribe = vi.fn<ConversationMetadataStore['subscribe']>(() => stop);
  return { read, write, subscribe, stop, values };
}

function setup() {
  const current = { id: 'a', title: 'Original', updatedAt: 200, current: true };
  const other = { id: 'b', title: 'Other', updatedAt: 100 };
  const select = vi.fn(async () => {}), openInCodex = vi.fn(async () => {});
  const source = { store: localStore() };
  const history = createConversationHistory({
    list: async () => ({ conversations: [current, other] }), select, openInCodex,
    metadata: () => source.store, onSelected: vi.fn(), onSwitching: vi.fn(), bindTooltip: vi.fn(),
  });
  document.body.append(history.element);
  return { history, select, openInCodex, source, current };
}
const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const choose = () => find<HTMLButtonElement>('.opt-codex-conversation-select');
const title = () => find('.opt-codex-conversation-title').textContent;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function edit(field: ConversationField) {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 80 });
  choose().dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(find('.opt-codex-history-menu').hidden).toBe(false);
  find('.opt-codex-history-' + field + '-action').click();
  expect(find('.opt-codex-history-actions').getAttribute('aria-expanded')).toBe('false');
  return find<HTMLInputElement | HTMLTextAreaElement>('dialog input, dialog textarea');
}
async function save(value: string) {
  find<HTMLInputElement | HTMLTextAreaElement>('dialog input, dialog textarea').value = value;
  find('.opt-codex-edit-save').click(); await tick();
}
async function hover() {
  choose().dispatchEvent(new Event('pointerenter')); await tick(320);
  return find('[role=tooltip]');
}

describe('project conversation actions', () => {
  let view: ReturnType<typeof setup>;
  beforeEach(() => {
    vi.useFakeTimers(); document.documentElement.lang = 'zh'; view = setup();
  });
  afterEach(() => {
    view.history.destroy(); document.documentElement.lang = 'en'; vi.useRealTimers();
  });

  it('keeps local titles and multiline notes through a native refresh without selecting a thread', async () => {
    const { history, source, current, select, openInCodex } = view;
    history.show(); await tick();
    expect((await hover()).textContent).toBe('无备注');
    expect(edit('title').value).toBe('Original');
    await save('  我的笔记  ');
    expect(title()).toBe('我的笔记');
    const note = '第一行\n<img src=x> \\alpha';
    expect(edit('note').value).toBe('');
    await save(note);
    expect(source.store.write.mock.calls).toEqual([['a', 'title', '我的笔记'], ['a', 'note', note]]);
    history.hide(); current.title = 'Updated by Codex'; history.show(); await tick();
    expect(title()).toBe('我的笔记');
    expect(history.element.textContent).not.toContain(note);
    const hint = await hover();
    expect(hint.hidden).toBe(false); expect(hint.textContent).toBe(note); expect(hint.querySelector('img')).toBeNull();
    choose().dispatchEvent(new Event('pointerleave')); await tick(180);
    expect(hint.textContent).toBe('');
    expect(edit('title').value).toBe('我的笔记'); await save('');
    expect(title()).toBe('Updated by Codex');
    expect(edit('note').value).toBe(note); await save('  ');
    expect((await hover()).textContent).toBe('无备注');
    expect(select).not.toHaveBeenCalled(); expect(openInCodex).not.toHaveBeenCalled();
    expect(choose().getAttribute('aria-current')).toBe('true');
  });

  it('preserves failed edits for retry and cancels keyboard actions without writing', async () => {
    const { history, source } = view;
    history.show(); await tick();
    const note = edit('note');
    source.store.write.mockRejectedValueOnce(new Error('storage'));
    await save('retry me');
    expect(find('[role=alert]').textContent).toContain('保存失败');
    expect(document.activeElement).toBe(note); expect(note.value).toBe('retry me');
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    await tick(); expect(document.querySelector('dialog')).toBeNull();
    expect((await hover()).textContent).toBe('retry me');
    choose().dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(find('.opt-codex-history-title-action'));
    find('.opt-codex-history-title-action').click();
    const input = find<HTMLInputElement>('dialog input'); input.value = 'cancel me';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('dialog')).toBeNull(); expect(title()).toBe('Original');
    expect(source.store.write).toHaveBeenCalledTimes(2);
  });

  it('receives edits from another tab while keeping the local draft and releasing the subscription on hide', async () => {
    const { history, source } = view;
    history.show(); await tick();
    const changed = source.store.subscribe.mock.calls[0][0], hint = await hover();
    changed('a', 'note', 'From another tab'); expect(hint.textContent).toBe('From another tab');
    const note = edit('note'); note.value = 'Local draft';
    changed('a', 'title', 'External title');
    expect(title()).toBe('External title'); expect(note.value).toBe('Local draft');
    find('.opt-codex-edit-cancel').click(); expect(source.store.write).not.toHaveBeenCalled();
    history.hide(); expect(source.store.stop).toHaveBeenCalledTimes(1);
  });

  it('edits only the chosen row from its actions button, keeping busy rows inert', async () => {
    const { history, source, select } = view;
    history.show(); await tick(); history.setBusy(true);
    expect(find<HTMLButtonElement>('.opt-codex-history-actions').disabled).toBe(true);
    choose().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(find('.opt-codex-history-menu').hidden).toBe(true);
    history.setBusy(false);
    const other = find('[data-conversation-id="b"]');
    other.querySelector<HTMLButtonElement>('.opt-codex-history-actions')!.click();
    other.querySelector<HTMLButtonElement>('.opt-codex-history-title-action')!.click();
    await save('Renamed');
    expect(source.store.write).toHaveBeenCalledExactlyOnceWith('b', 'title', 'Renamed');
    expect(other.querySelector('.opt-codex-conversation-title')!.textContent).toBe('Renamed');
    expect(title()).toBe('Original'); expect(select).not.toHaveBeenCalled();
  });

  it('handles a synchronous closing beforetoggle when dismissing a native note popover', async () => {
    const { history } = view;
    history.show(); await tick();
    const hint = await hover();
    // jsdom lacks the native popover lifecycle. Chrome clears the active hint
    // synchronously inside hidePopover(), before the dismiss call returns.
    const closing = Object.assign(new Event('beforetoggle'), { newState: 'closed' });
    hint.hidePopover = vi.fn(() => { hint.dispatchEvent(closing); });
    history.dismissActions();
    expect(hint.hidePopover).toHaveBeenCalledTimes(1);
    expect(hint.textContent).toBe('');
  });

  it('keeps history accessible but protects unread metadata until a retry succeeds', async () => {
    const { history, source } = view;
    source.store.read.mockRejectedValueOnce(new Error('offline'));
    source.store.values.set('a', { title: 'Recovered' });
    history.show(); await tick();
    expect(choose().disabled).toBe(false); expect(document.querySelector('.opt-codex-history-actions')).toBeNull();
    find('.opt-codex-history-retry').click(); await tick();
    expect(title()).toBe('Recovered'); expect(find('.opt-codex-history-actions')).toBeTruthy();
  });

  it('discards a late read when switching providers and waits for the connection to become idle', async () => {
    const { history, source } = view;
    let resolve!: (value: Map<string, ConversationMetadata>) => void;
    source.store.read.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    history.show(); await tick();
    const staleUpdate = source.store.subscribe.mock.calls[0][0];
    history.setBusy(true); source.store = localStore(); source.store.values.set('a', { title: 'API' });
    history.resetSource(); await tick(); expect(source.store.read).not.toHaveBeenCalled();
    history.setBusy(false); await tick(); expect(title()).toBe('API');
    resolve(new Map([['a', { title: 'Old source' }]])); await tick(); expect(title()).toBe('API');
    staleUpdate('a', 'title', 'Stale change'); expect(title()).toBe('API');
  });
});
