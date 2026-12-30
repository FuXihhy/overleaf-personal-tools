// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountCodexAssistant, type CodexPanelMessage } from '../src/codex/panel';

function turn(id: string): CodexPanelMessage[] {
  return [
    { role: 'user', messageId: 'q-' + id, text: 'Question ' + id },
    { role: 'assistant', messageId: 'a-' + id, text: 'Answer ' + id, activity: 'Checking sources', activityStatus: 'completed' },
  ];
}

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const rail = () => document.querySelector<HTMLElement>('.opt-codex-history [role="slider"]');
const preview = () => document.querySelector<HTMLElement>('.opt-codex-history .opt-codex-turn-preview');
function visible(element: HTMLElement | null) { return !!element && !element.closest('[hidden]'); }

describe('navigation through questions in the active conversation', () => {
  let panel: ReturnType<typeof mountCodexAssistant>;
  let log: HTMLElement, archive: HTMLElement;
  const read = vi.fn(async (_id: string, cursor?: string) => cursor
    ? { messages: turn('Earlier') }
    : { messages: [...turn('Archived'), ...turn('Later')], nextCursor: 'previous' });
  const select = vi.fn(async () => {});

  beforeEach(() => {
    document.documentElement.lang = 'en';
    document.body.innerHTML = '<div class="ide-redesign-inner"><nav class="ide-rail"><div class="ide-rail-tabs-wrapper"></div></nav></div>';
    vi.stubGlobal('chrome', { runtime: { id: 'test', getURL: (path: string) => 'chrome-extension://test/' + path } });
    read.mockClear(); select.mockClear();
    panel = mountCodexAssistant({
      projectId: 'project', getSettings: () => ({ enabled: true }),
      onSend: vi.fn(), onNewChat: vi.fn(), onCancel: vi.fn(),
      onListConversations: async () => ({ conversations: [{ id: 'saved', title: 'Saved thread', updatedAt: 1 }] }),
      onReadConversation: read, onSelectConversation: select,
    });
    log = document.querySelector<HTMLElement>('.opt-codex-messages')!;
    archive = document.querySelector<HTMLElement>('.opt-codex-conversations')!;
    // Keep the message headings at their actual positions relative to the scroll
    // offset, including when an older page is inserted above the current reader.
    const messages = (port: HTMLElement) => [...port.querySelectorAll('.opt-codex-message')];
    for (const port of [log, archive]) {
      let scrollTop = 0;
      Object.defineProperties(port, {
        clientHeight: { value: 300 }, clientWidth: { value: 320 },
        scrollHeight: { get: () => 32 + 200 * messages(port).length },
        scrollTop: {
          get: () => scrollTop,
          set: (value: number) => { scrollTop = Math.max(0, Math.min(port.scrollHeight - port.clientHeight, value)); },
        },
      });
      Object.defineProperties(port.parentElement!, { clientHeight: { value: 300 }, clientWidth: { value: 320 } });
    }
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if ([log, archive, log.parentElement, archive.parentElement].includes(this)) return new DOMRect(0, 80, 320, 300);
      const message = this.closest('.opt-codex-message');
      if (message && (this === message || this.matches('.opt-codex-message-role'))) {
        const port = archive.contains(message) ? archive : log;
        return new DOMRect(16, 96 + messages(port).indexOf(message) * 200 - port.scrollTop, 280, this === message ? 180 : 22);
      }
      return original.call(this);
    });
    panel.open();
  });

  afterEach(() => {
    panel.destroy(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  async function navigate(key: string, slider = rail()!) {
    slider.focus();
    slider.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await frame();
  }

  it('counts only sent questions, including steering, and drops removed questions on sync', async () => {
    panel.setMessages(turn('A')); await frame();
    expect(visible(rail())).toBe(false);
    panel.appendMessage('user', 'Question B');
    panel.appendMessage('assistant', 'Working'); await frame();
    expect(visible(rail())).toBe(true);
    expect(rail()!.getAttribute('aria-orientation')).toBe('vertical');
    expect(rail()!.getAttribute('aria-valuemin')).toBe('1');
    expect(rail()!.getAttribute('aria-valuemax')).toBe('2');
    panel.insertSteeringMessage({ role: 'user', text: 'Please clarify B' }); await frame();
    expect(rail()!.getAttribute('aria-valuemax')).toBe('3');
    await navigate('End');
    expect(preview()!.textContent).toContain('Please clarify B');
    panel.syncMessages([...turn('A'), ...turn('B')]); await frame();
    expect(rail()!.getAttribute('aria-valuemax')).toBe('2');
    await navigate('End');
    expect(preview()!.textContent).toContain('Question B');
    panel.syncMessages(turn('A')); await frame();
    expect(visible(rail())).toBe(false);
    expect(visible(preview())).toBe(false);
  });

  it('reindexes earlier pages without moving the reader and navigates to the original question', async () => {
    panel.setMessages([...turn('B'), ...turn('C')]); await frame();
    await navigate('Home');
    const original = log.querySelector('.opt-codex-message')!;
    const before = original.getBoundingClientRect().top;
    panel.prependMessages(turn('A')); await frame();
    expect(rail()!.getAttribute('aria-valuemax')).toBe('3');
    expect(original.getBoundingClientRect().top).toBe(before);
    await navigate('Home');
    expect(visible(preview())).toBe(true);
    expect(preview()!.textContent).toContain('Question A');
    expect(log.scrollTop).toBeLessThan(40);
    await navigate('ArrowDown');
    expect(rail()!.getAttribute('aria-valuenow')).toBe('2');
    expect(preview()!.textContent).toContain('Question B');
    expect(Math.abs(original.getBoundingClientRect().top - log.getBoundingClientRect().top)).toBeLessThan(48);
    await navigate('End');
    expect(preview()!.textContent).toContain('Question C');
    await navigate('ArrowUp');
    expect(preview()!.textContent).toContain('Question B');
  });

  it('keeps the draft, selected passage and reading position as later answers arrive', async () => {
    panel.setMessages([...turn('A'), ...turn('B'), ...turn('C')]); panel.setBusy(true); await frame();
    const input = document.querySelector<HTMLTextAreaElement>('#opt-codex-input')!;
    input.value = 'Unsent question'; input.setSelectionRange(1, 4);
    panel.setSelection({ path: 'main.tex', text: 'Draft context', from: 2, to: 15, startLine: 1, endLine: 1, before: '', after: '' });
    await navigate('Home');
    const top = log.scrollTop;
    expect(top).toBeLessThan(40);
    expect(visible(document.querySelector('.opt-codex-latest'))).toBe(true);
    panel.setAssistantText('Longer answer still streaming');
    panel.setBusy(false);
    panel.syncMessages([...turn('A'), ...turn('B'), ...turn('C'), ...turn('D')]); await frame();
    expect(log.scrollTop).toBe(top);
    expect(input.value).toBe('Unsent question');
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4]);
    expect(document.querySelector('.opt-codex-selection-source')!.textContent).toBe('Draft context');
    document.querySelector<HTMLButtonElement>('.opt-codex-latest')!.click();
    expect(log.scrollTop).toBe(log.scrollHeight - log.clientHeight);
  });

  it('pages and browses a read-only preview without taking over the active conversation', async () => {
    panel.setMessages([...turn('Active'), ...turn('Generating')]); panel.setBusy(true); await frame();
    const activeRail = rail()!, top = log.scrollTop;
    document.querySelector<HTMLButtonElement>('[aria-label="Conversation history"]')!.click(); await frame();
    document.querySelector<HTMLButtonElement>('.opt-codex-conversation-select')!.click(); await frame();
    const host = archive.parentElement!;
    const slider = host.querySelector<HTMLElement>('[role="slider"]')!;
    expect(visible(activeRail)).toBe(false);
    expect(visible(slider)).toBe(true);
    expect(slider.getAttribute('aria-valuemax')).toBe('2');
    await navigate('End', slider);
    expect(host.querySelector('.opt-codex-turn-preview')!.textContent).toContain('Question Later');
    expect(archive.scrollTop).toBeGreaterThan(300);
    const more = host.querySelector<HTMLButtonElement>('[aria-label="Load earlier questions"]')!;
    expect(visible(more)).toBe(true);
    more.click(); await frame();
    expect(read.mock.calls).toEqual([['saved', undefined], ['saved', 'previous']]);
    expect(visible(more)).toBe(false);
    expect(slider.getAttribute('aria-valuemax')).toBe('3');
    await navigate('Home', slider);
    expect(host.querySelector('.opt-codex-turn-preview')!.textContent).toContain('Question Earlier');
    expect(archive.scrollTop).toBeLessThan(40);
    expect(log.scrollTop).toBe(top);
    panel.setAssistantText('Reply complete'); panel.setBusy(false);
    document.querySelector<HTMLButtonElement>('[aria-label="Back to conversation"]')!.click(); await frame();
    expect(select).not.toHaveBeenCalled();
    expect(host.querySelector('[role="slider"], .opt-codex-turn-preview')).toBeNull();
    expect(visible(activeRail)).toBe(true);
    expect(rail()).toBe(activeRail);
    expect(log.textContent).toContain('Reply complete');
    await navigate('Home');
    expect(preview()!.textContent).toContain('Question Active');
  });

  it('dismisses the old preview when switching conversations of the same length', async () => {
    panel.setConversation('first', 'Original conversation');
    panel.setMessages([...turn('Old'), ...turn('Second')]); await frame();
    await navigate('Home');
    expect(visible(preview())).toBe(true);
    expect(preview()!.textContent).toContain('Question Old');
    panel.setConversation('another', 'New conversation');
    panel.setMessages([...turn('New'), ...turn('Other')]); await frame();
    expect(visible(preview())).toBe(false);
    await navigate('Home');
    expect(preview()!.textContent).toContain('Question New');
    expect(document.querySelectorAll('.opt-codex-history [role="slider"]')).toHaveLength(1);
  });
});
