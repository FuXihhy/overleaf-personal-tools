// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountCodexAssistant } from '../src/codex/panel';
import type { ConversationMetadata, ConversationMetadataStore } from '../src/codex/conversation-metadata';

const first = '00000000-0000-4000-8000-000000000001', second = '00000000-0000-4000-8000-000000000002';
const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const title = () => find('.opt-codex-title').textContent;
const rename = () => find('.opt-codex-title button, button.opt-codex-title').click();
const newChat = () => find('.opt-codex-header button[aria-label="New conversation"]').click();
const field = () => find<HTMLInputElement>('dialog input');
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function save(value: string) {
  field().value = value;
  field().dispatchEvent(new Event('input', { bubbles: true }));
  find('dialog .opt-codex-edit-save').click(); await tick();
}

function setup() {
  document.body.innerHTML = '<div class="ide-redesign-inner"><nav class="ide-rail"><div class="ide-rail-tabs-wrapper"><button id="ide-rail-tabs-tab-workbench">AI assistant</button></div></nav></div>';
  const settings = { enabled: true, askForTitle: false };
  const records = new Map<string, ConversationMetadata>();
  const listeners = new Set<Parameters<ConversationMetadataStore['subscribe']>[0]>();
  const read = vi.fn<ConversationMetadataStore['read']>(async () => new Map(records));
  const write = vi.fn<ConversationMetadataStore['write']>(async (id, key, value) => {
    records.set(id, { ...records.get(id), [key]: value || undefined });
  });
  const store: ConversationMetadataStore = {
    read, write, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const onNewChat = vi.fn(async () => {});
  const panel = mountCodexAssistant({
    projectId: '0123456789abcdef01234567', getSettings: () => settings, getConversationMetadata: () => store,
    onSend: vi.fn(async () => {}), onCancel: vi.fn(), onNewChat,
    onListConversations: async () => ({ conversations: [{ id: first, title: 'Original', current: true, updatedAt: 1 }] }),
    onSelectConversation: vi.fn(async () => {}),
  });
  panel.open();
  return { panel, settings, records, listeners, read, write, onNewChat };
}

describe('conversation names in the assistant header', () => {
  let app: ReturnType<typeof setup>;
  beforeEach(() => {
    vi.useFakeTimers(); document.documentElement.lang = 'en';
    vi.stubGlobal('chrome', { runtime: { id: 'test', getURL: (path: string) => 'chrome-extension://test/' + path } });
    app = setup();
  });
  afterEach(() => {
    app.panel.destroy(); document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals();
  });

  it('starts a blank chat without a prompt by default and keeps the previous name on failed creation', async () => {
    app.panel.setConversation(first, 'Original'); await tick();
    app.onNewChat.mockRejectedValueOnce(new Error('Not ready'));
    newChat(); await tick();
    expect(title()).toBe('Original'); expect(document.querySelector('dialog')).toBeNull();
    newChat(); await tick();
    expect(title()).toBe('New conversation'); expect(document.querySelector('dialog')).toBeNull();
    expect(app.write).not.toHaveBeenCalled();
  });

  it('waits for creation before prompting and treats Esc as skipping the name, not undoing creation', async () => {
    app.settings.askForTitle = true;
    let finish!: () => void;
    app.onNewChat.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    newChat(); await tick(); expect(document.querySelector('dialog')).toBeNull();
    finish(); await tick();
    expect(document.activeElement).toBe(field()); field().value = 'Discard me';
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.querySelector('dialog')).toBeNull(); expect(title()).toBe('New conversation');
    app.panel.setConversation(first, 'First question', true); await tick();
    expect(title()).toBe('First question'); expect(app.write).not.toHaveBeenCalled();
    expect(app.onNewChat).toHaveBeenCalledTimes(1);
  });

  it('lets a user skip the localized prompt without saving the typed title', async () => {
    document.documentElement.lang = 'zh-CN'; app.settings.askForTitle = true; await tick();
    find('.opt-codex-header button[aria-label="新建对话"]').click(); await tick();
    field().value = '不保存';
    const skip = find('dialog .opt-codex-edit-cancel'); expect(skip.textContent).toBe('跳过');
    skip.click(); expect(document.querySelector('dialog')).toBeNull(); expect(title()).toBe('新建对话');
    app.panel.setConversation(first, '第一个问题', true); await tick();
    expect(title()).toBe('第一个问题'); expect(app.write).not.toHaveBeenCalled();
  });

  it('holds the new name in the header until the first local turn starts, then persists it once', async () => {
    app.settings.askForTitle = true; newChat(); await tick(); await save('  示例笔记  ');
    expect(title()).toBe('示例笔记'); expect(app.write).not.toHaveBeenCalled();
    app.panel.setConversation(undefined); await tick();
    expect(title()).toBe('示例笔记');
    app.panel.setConversation(first, 'Question', true); await tick();
    app.panel.setConversation(first, 'Updated automatically'); await tick();
    expect(app.write).toHaveBeenCalledExactlyOnceWith(first, 'title', '示例笔记');
    expect(title()).toBe('示例笔记');
  });

  it('does not transfer an unsent name to another thread selected in history or another tab', async () => {
    app.settings.askForTitle = true; newChat(); await tick(); await save('Unsent');
    app.panel.setConversation(second, 'Other chat'); await tick();
    app.panel.setConversation(second, 'Other chat', true); await tick();
    expect(title()).toBe('Other chat'); expect(app.write).not.toHaveBeenCalled();
  });

  it('keeps an open editor through first turn admission, then saves to the assigned ID', async () => {
    rename(); field().value = 'Typing…';
    app.panel.setConversation(first, 'First question', true); await tick();
    expect(field().value).toBe('Typing…');
    await save('Finished'); expect(title()).toBe('Finished');
    expect(app.write).toHaveBeenCalledExactlyOnceWith(first, 'title', 'Finished');
  });

  it('allows another save of the same name if storing the draft failed during the reply', async () => {
    rename(); await save('Draft');
    app.write.mockRejectedValueOnce(new Error('Unavailable'));
    app.panel.setConversation(first, 'Question', true); await tick();
    app.panel.setStatus(''); expect(find('.opt-codex-title-notice').hidden).toBe(false);
    rename(); await save('Draft');
    expect(app.write).toHaveBeenCalledTimes(2); expect(app.records.get(first)?.title).toBe('Draft');
    expect(find('.opt-codex-title-notice').hidden).toBe(true);
  });

  it('renames an existing conversation, preserves notes and restores the latest original when cleared', async () => {
    app.records.set(first, { title: 'Local', note: 'Unchanged' });
    app.panel.setConversation(first, 'Original'); await tick();
    expect(title()).toBe('Local'); rename(); expect(field().value).toBe('Local');
    await save('Revised'); expect(title()).toBe('Revised');
    expect(app.write).toHaveBeenCalledWith(first, 'title', 'Revised');
    app.panel.setConversation(first, 'Remote update'); await tick();
    expect(title()).toBe('Revised'); rename(); await save('');
    expect(title()).toBe('Remote update'); expect(app.records.get(first)?.note).toBe('Unchanged');
  });

  it('keeps the original name and the typed draft available to retry when a write fails', async () => {
    app.panel.setConversation(first, 'Original'); await tick();
    app.write.mockRejectedValueOnce(new Error('Local storage unavailable'));
    rename(); await save('Retry me');
    expect(title()).toBe('Original'); expect(field().value).toBe('Retry me');
    expect(find('dialog [role="alert"]').textContent).toBeTruthy();
    await save('Retry me'); expect(title()).toBe('Retry me');
  });

  it('reflects a history rename after returning to the active conversation', async () => {
    app.panel.setConversation(first, 'Original'); await tick();
    find('.opt-codex-header button[aria-label="Conversation history"]').click(); await tick();
    find('.opt-codex-conversation-select').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 }));
    find('.opt-codex-history-title-action').click(); await save('From history');
    expect(find('.opt-codex-conversation-title').textContent).toBe('From history');
    find('.opt-codex-header button[aria-label="Back to conversation"]').click(); await tick();
    expect(title()).toBe('From history');
  });

  it('applies title changes for the visible ID only and ignores a stale read from an earlier conversation', async () => {
    let finish!: (map: Map<string, ConversationMetadata>) => void;
    app.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    app.panel.setConversation(first, 'First'); await tick();
    app.panel.setConversation(second, 'Second'); await tick();
    finish(new Map([[first, { title: 'Stale' }]])); await tick();
    expect(title()).toBe('Second');
    for (const listener of app.listeners) {
      listener(second, 'title', 'Other tab'); listener(second, 'note', 'Note'); listener(first, 'title', 'Wrong');
    }
    await tick(); expect(title()).toBe('Other tab');
    app.panel.destroy(); expect(app.listeners.size).toBe(0);
  });

  it('shows header tooltips quickly while leaving the rail delay alone', async () => {
    const button = find('.opt-codex-header button[aria-label="New conversation"]');
    button.dispatchEvent(new Event('pointerenter')); await tick(100);
    const tip = find('.opt-codex-tooltip');
    expect(tip.hidden).toBe(false); expect(tip.textContent).toBe('New conversation');
    button.dispatchEvent(new Event('pointerleave'));
    find('#opt-codex-tab').dispatchEvent(new Event('pointerenter')); await tick(100);
    expect(tip.hidden).toBe(true); await tick(150);
    expect(tip.hidden).toBe(false); expect(tip.textContent).toBe('Codex Assistant');
  });
});
