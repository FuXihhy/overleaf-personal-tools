import { createTurnNavigator, type Question } from './turn-navigator';
import { getLocale } from '../i18n';
import { latestMatch, matchNotice, MAX_MATCH_PAGES, revealHistoryHit } from './history-match';
import { createConversationActions } from './conversation-actions';
import type { CodexConversation, CodexMessage } from './types';
import type { ConversationMetadata, ConversationMetadataStore, ConversationField } from './conversation-metadata';

export type CodexPanelConversation = CodexConversation;
export interface CodexConversationPage { conversations: CodexPanelConversation[]; nextCursor?: string }
export interface ConversationHistoryOptions {
  list(cursor?: string, historyQuery?: string): Promise<CodexConversationPage>;
  read?(id: string, cursor?: string): Promise<{messages: CodexMessage[]; nextCursor?: string}>;
  renderReply?(target: HTMLElement, text: string): () => void;
  onClose?(): void;
  navigatorHost?: HTMLElement;
  select(id: string): Promise<void>;
  openInCodex?(id: string): Promise<void>;
  canOpenInCodex?(): boolean;
  metadata?(): ConversationMetadataStore | undefined;
  onTitleChange?(id: string, value: string | undefined): void;
  hideTooltip?(): void;
  onSelected(changed?: boolean, match?: string): void;
  onSwitching(value: boolean): void;
  bindTooltip(element: HTMLElement): void;
}
const labels = {
  en: { history: 'Conversation history', loading: 'Loading conversations…', empty: 'No previous conversations in this project.',
    search: 'Search titles, notes and messages', none: 'No matches.', moreSearch: 'Search older conversations',
    readOnly: 'Read-only while a reply or queued message is pending.', preview: 'Read-only preview',
    back: 'Back to history', earlier: 'Load earlier messages', user: 'You', assistant: 'Assistant', emptyPreview: 'No saved messages yet.',
    current: 'Current', untitled: 'Untitled conversation', retry: 'Retry', failed: 'Unable to load conversations.',
    metadataFailed: 'Could not load local names and notes.',
    selectFailed: 'Unable to open this conversation.', openFailed: 'Unable to open Codex.', open: 'Open in Codex', opening: 'Opening conversation…', more: 'Load more' },
  zh: { history: '对话历史', loading: '正在读取对话…', empty: '此项目还没有历史对话。', current: '当前', untitled: '未命名对话',
    search: '搜索标题、备注和消息', none: '未找到匹配的对话。', moreSearch: '搜索更早的对话',
    readOnly: '有回复或排队消息正在处理，当前仅可查阅。', preview: '只读预览',
    back: '返回历史列表', earlier: '加载更早的消息', user: '你', assistant: '助手', emptyPreview: '暂无已保存的消息。',
    metadataFailed: '暂时无法读取本地对话名称和备注。',
    retry: '重试', failed: '暂时无法读取对话历史。', selectFailed: '暂时无法打开此对话。', openFailed: '暂时无法打开 Codex。', open: '在 Codex 中打开', opening: '正在打开对话…', more: '加载更多' },
};
function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const element = document.createElement(tag); element.className = className; element.textContent = text; return element;
}

/** A project-scoped view; it never chooses or constructs native thread IDs. */
export function createConversationHistory(options: ConversationHistoryOptions) {
  const element = node('section', 'opt-codex-conversations'); element.hidden = true;
  const status = node('p', 'opt-codex-conversation-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const retry = node('button', 'opt-codex-history-retry'); retry.type = 'button'; retry.hidden = true;
  const list = node('ul', 'opt-codex-conversation-list');
  const more = node('button', 'opt-codex-history-more'); more.type = 'button'; more.hidden = true;
  const search = node('input','opt-codex-history-search');
  search.type = 'search'; search.maxLength = 128; search.autocomplete = 'off'; search.spellcheck = false;
  const hint = node('p','opt-codex-history-hint'); hint.hidden = true;
  const preview = node('section', 'opt-codex-history-preview'); preview.hidden = true;
  element.append(search, hint, status, retry, list, more, preview);
  let query = '', readOnly = false;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  const previewDisposers: Array<() => void> = [];
  let records: CodexPanelConversation[] = [], loading = false, switching = false, busy = false, destroyed = false;
  let revision = 0, error = '', retryAction: (() => Promise<void>) | undefined;
  let nextCursor: string | undefined;
  let pendingList: Promise<CodexConversationPage> | undefined;
  const text = () => labels[getLocale()];
  const actions = createConversationActions(element, options.hideTooltip);
  const refreshRows = new Map<string, () => void>();
  let store: ConversationMetadataStore | undefined, unsubscribe: (() => void) | undefined;
  let metadata = new Map<string, ConversationMetadata>(), reloadPending = false, metadataFailed = false;

  function applyField(id: string, field: ConversationField, value: string | undefined) {
    metadata.set(id, { ...metadata.get(id), [field]: value });
    if (field === 'title') options.onTitleChange?.(id, value);
    refreshRows.get(id)?.();
  }
  function resetMetadata() {
    unsubscribe?.(); unsubscribe = undefined; store = undefined;
    metadata.clear(); refreshRows.clear(); metadataFailed = false;
    actions.dismiss();
  }
  function show() {
    if (destroyed) return;
    element.hidden = false;
    const subscribed = store = options.metadata?.();
    unsubscribe = subscribed?.subscribe((id, field, value) => {
      if (refreshRows.has(id) && subscribed === store && store === options.metadata?.()) applyField(id, field, value);
    });
    void load();
  }

  function matches(row: CodexPanelConversation) {
    const local = metadata.get(row.id);
    return !!row.matchSnippet || [row.title, local?.title, local?.note].some(value => value?.toLowerCase().includes(query.toLowerCase()));
  }

  function render() {
    if (!preview.hidden) return;
    const t = text(); element.setAttribute('aria-label', t.history); element.setAttribute('aria-busy', String(loading || switching));
    search.placeholder = t.search; search.setAttribute('aria-label', t.search); search.disabled = switching || busy;
    hint.hidden = !readOnly; hint.textContent = t.readOnly;
    const term = query.toLowerCase();
    const visible = term ? records.filter(matches) : records;
    status.textContent = error || (switching ? t.opening : loading ? t.loading : !visible.length ? query ? t.none : t.empty : '');
    status.hidden = !status.textContent; status.classList.toggle('has-error', !!error);
    retry.textContent = t.retry; retry.hidden = !error || !retryAction; retry.disabled = loading || switching || busy;
    more.textContent = query ? t.moreSearch : t.more; more.hidden = !nextCursor; more.disabled = loading || switching || busy;
    actions.closePopovers(); refreshRows.clear(); list.replaceChildren();
    for (const record of visible) {
      const item = node('li', 'opt-codex-conversation'); item.dataset.conversationId = record.id;
      const choose = node('button', 'opt-codex-conversation-select'); choose.type = 'button'; choose.disabled = loading || switching || busy;
      choose.setAttribute('aria-current', String(!!record.current));
      const original = record.title.trim() || t.untitled;
      const title = node('span', 'opt-codex-conversation-title', original);
      const details = node('span', 'opt-codex-conversation-meta');
      if (Number.isFinite(record.updatedAt) && record.updatedAt > 0) {
        const date = new Date(record.updatedAt);
        if (!Number.isNaN(date.getTime())) {
          const updated = node('time', '', new Intl.DateTimeFormat(getLocale() === 'zh' ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(date));
          updated.dateTime = date.toISOString(); details.append(updated);
        }
      }
      if (record.current) details.append(node('span', 'opt-codex-conversation-current', t.current));
      choose.append(title);
      if (term && record.matchSnippet) {
        const snippet = node('span','opt-codex-history-match');
        const value = record.matchSnippet, offset = value.toLowerCase().indexOf(term);
        if (offset < 0) snippet.textContent = value;
        else {
          const before = Array.from(value.slice(0, offset));
          const prefix = before.length > 10 ? '…' + before.slice(-10).join('') : before.join('');
          snippet.append(prefix, node('mark', '', value.slice(offset, offset + query.length)), value.slice(offset + query.length));
        }
        choose.append(snippet);
      }
      choose.append(details); choose.onclick = () => void select(record); item.append(choose);
      const source = store;
      if (source && !metadataFailed) {
        const refresh = actions.attach(item, choose, async (field, value) => {
          if (source !== options.metadata?.() || source !== store || destroyed) throw new Error('Conversation source changed.');
          await source.write(record.id, field, value);
          if (source === store && !destroyed) applyField(record.id, field, value.trim() || undefined);
        }, readOnly);
        const updateRow = () => {
          const data = metadata.get(record.id);
          title.textContent = data?.title || original;
          refresh(title.textContent, data?.note);
        };
        refreshRows.set(record.id, updateRow); updateRow();
      }
      if (!readOnly && options.openInCodex && options.canOpenInCodex?.() !== false) {
        const open = node('button', 'opt-codex-icon-button opt-codex-open-conversation'); open.type = 'button'; open.disabled = loading || switching || busy;
        open.setAttribute('aria-label', t.open); const arrow = node('span', '', '↗'); arrow.setAttribute('aria-hidden', 'true'); open.append(arrow);
        options.bindTooltip(open); open.onclick = () => void openInCodex(record.id); item.append(open);
      }
      list.append(item);
    }
  }
  async function load(cursor?: string, lookAhead = 3) {
    if (destroyed || element.hidden || switching || busy) return;
    const request = ++revision; loading = true; error = ''; retryAction = undefined; render();
    const earlier = pendingList, needle = query;
    // A native helper runs one request at a time. Stale searches wait their
    // turn but do not issue work after a newer search supersedes them.
    const pending = pendingList = (async (): Promise<CodexConversationPage> => {
      try { await earlier; } catch { /* A failed earlier read need not block the new query. */ }
      if (destroyed || element.hidden || request !== revision) return {conversations: []};
      return needle ? options.list(cursor,needle) : options.list(cursor);
    })();
    try {
      const result = await pending;
      if (destroyed || request !== revision || element.hidden) return;
      const merged = new Map((cursor ? records : []).map(record => [record.id, record]));
      for (const record of result.conversations) merged.set(record.id, record);
      if (store) {
        try {
          const values = await store.read([...merged.keys()]);
          if (destroyed || request !== revision || element.hidden) return;
          metadata = values; metadataFailed = false;
        } catch {
          if (destroyed || request !== revision || element.hidden) return;
          // History remains readable. Don't let an empty editor overwrite an unread note.
          metadataFailed = true; error = text().metadataFailed; retryAction = () => load(cursor);
        }
      }
      records = [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt); nextCursor = result.nextCursor;
      // Look past sparse pages without ever scanning the whole archive on a
      // single keystroke. Further pages remain available through Search older.
      if (query && !error && nextCursor && nextCursor !== cursor && lookAhead > 0 && !result.conversations.some(matches)) {
        await load(nextCursor, lookAhead - 1);
      }
    } catch (reason) {
      if (destroyed || request !== revision || element.hidden) return;
      error = reason instanceof Error ? reason.message : text().failed; retryAction = () => load(cursor);
    } finally {
      if (pendingList === pending) pendingList = undefined;
      if (!destroyed && request === revision) { loading = false; render(); }
    }
  }
  async function select(record: CodexPanelConversation) {
    if (destroyed || loading || switching || busy) return;
    const match = record.matchSnippet && query ? query : undefined;
    if (readOnly) {
      // Never take over a generating conversation to seek a search result.
      if (options.read && (match || !record.current)) void showPreview(record, match);
      else if (record.current) options.onSelected(false);
      return;
    }
    switching = true; error = ''; retryAction = undefined; options.onSwitching(true); render();
    try {
      await options.select(record.id);
      if (destroyed) return;
      records = records.map(value => ({ ...value, current: value.id === record.id }));
      options.onSelected(true, match);
    } catch (reason) {
      if (!destroyed) { error = reason instanceof Error ? reason.message : text().selectFailed; retryAction = () => select(record); }
    } finally {
      switching = false;
      if (!destroyed) { options.onSwitching(false); render(); }
    }
  }
  async function openInCodex(id: string) {
    if (!options.openInCodex || options.canOpenInCodex?.() === false || loading || switching || busy || destroyed) return;
    error = ''; retryAction = undefined;
    try { await options.openInCodex(id); }
    catch (reason) { if (!destroyed) { error = reason instanceof Error ? reason.message : text().openFailed; retryAction = () => openInCodex(id); } }
    if (!destroyed) render();
  }
  function resetPreview() {
    for (const dispose of previewDisposers.splice(0)) dispose();
    preview.hidden = true; preview.replaceChildren(); search.hidden = list.hidden = false;
    element.setAttribute('aria-busy','false');
  }
  async function showPreview(record: CodexPanelConversation, match?: string) {
    if (!options.read || !readOnly) return;
    const request = ++revision, t = text(), offset = element.scrollTop;
    const back = node('button','opt-codex-history-more', '‹ ' + t.back); back.type = 'button';
    const heading = node('strong','opt-codex-conversation-title', metadata.get(record.id)?.title || record.title || t.untitled);
    const earlier = node('button','opt-codex-history-more',t.earlier); earlier.type = 'button';
    const info = node('p', 'opt-codex-conversation-status'); info.setAttribute('role','status');
    const messages = node('div','opt-codex-preview-messages');
    actions.dismiss();
    search.hidden = hint.hidden = status.hidden = retry.hidden = list.hidden = more.hidden = true;
    preview.hidden = false; preview.append(back,heading,node('p','opt-codex-history-hint',t.preview),earlier,info,messages);
    element.scrollTop = 0; back.focus({preventScroll:true});
    const valid = () => !destroyed && !element.hidden && !preview.hidden && request === revision;
    back.onclick = () => {
      if (!valid()) return;
      revision++; resetPreview(); render(); element.scrollTop = offset;
      search.focus({preventScroll:true});
    };
    const questions: Question[] = [];
    const turns = options.navigatorHost && createTurnNavigator(options.navigatorHost, element, earlier, target => {
      match = undefined;
      element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top - 12;
    });
    if (turns) previewDisposers.push(turns.destroy);
    const interrupt = (event: Event) => { if (event.target !== earlier) match = undefined; };
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      preview.addEventListener(type, interrupt, { passive: true });
      previewDisposers.push(() => preview.removeEventListener(type, interrupt));
    }
    async function read(cursor?: string, remaining = MAX_MATCH_PAGES) {
      if (!valid() || !options.read) return;
      earlier.hidden = true; turns?.update(); info.textContent = t.loading; element.setAttribute('aria-busy','true');
      try {
        const page = await options.read(record.id,cursor);
        if (!valid()) return;
        if (cursor && page.nextCursor === cursor) throw new Error(t.failed);
        const anchor = messages.firstElementChild, top = anchor?.getBoundingClientRect().top;
        const batch = document.createDocumentFragment();
        const added: Question[] = [];
        const hit = match && latestMatch(page.messages, match);
        let target: HTMLElement | undefined;
        for (const message of page.messages) {
          const row = node('article','opt-codex-message'), body = node('div','opt-codex-message-body');
          if (message === hit) target = body;
          row.dataset.role = message.role;
          if (message.role === 'user') added.push({element: row, text: message.text});
          row.append(node('div','opt-codex-message-role', message.role === 'user' ? t.user : t.assistant));
          for (const quote of [message.selection, message.answerQuote]) if (quote) {
            const details = node('details','opt-codex-message-selection');
            details.append(node('summary','', 'path' in quote ? quote.path : t.assistant),node('div','opt-codex-quote-full',quote.text));
            row.append(details);
          }
          row.append(body); batch.append(row);
          if (message.role === 'assistant' && options.renderReply) previewDisposers.push(options.renderReply(body,message.text));
          else body.textContent = message.text;
        }
        messages.prepend(batch);
        earlier.hidden = !page.nextCursor; earlier.textContent = t.earlier;
        earlier.onclick = () => void read(page.nextCursor);
        questions.unshift(...added);
        turns?.setTurns(questions);
        info.textContent = messages.childElementCount ? '' : t.emptyPreview;
        if (anchor && top !== undefined) element.scrollTop += anchor.getBoundingClientRect().top - top;
        if (match && target) {
          previewDisposers.push(revealHistoryHit(element, target, match));
          match = undefined;
        } else if (match && remaining > 0 && page.nextCursor) {
          await read(page.nextCursor, remaining - 1);
        } else if (match) {
          element.scrollTop = 0;
          info.textContent = matchNotice(getLocale() === 'zh', !!page.nextCursor);
        }
      } catch (error) {
        if (!valid()) return;
        if (match) element.scrollTop = 0;
        info.textContent = error instanceof Error ? error.message : t.failed;
        earlier.hidden = false; earlier.textContent = t.retry; earlier.onclick = () => void read(cursor);
      } finally { if (valid()) { turns?.update(); element.setAttribute('aria-busy','false'); } }
    }
    await read();
  }
  function searchHistory(immediate: boolean) {
    if (element.hidden || destroyed || switching || busy || !preview.hidden) return;
    clearTimeout(searchTimer);
    query = search.value.trim();
    revision++; loading = true; nextCursor = undefined; records = [];
    error = ''; render(); element.scrollTop = 0;
    if (!query || immediate) void load();
    else searchTimer = setTimeout(() => void load(), 250);
  }
  search.oninput = event => { if (!(event as InputEvent).isComposing) searchHistory(false); };
  search.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); searchHistory(true); }
  };
  retry.onclick = () => { if (!busy && !switching && !loading) void retryAction?.(); };
  more.onclick = () => { if (nextCursor) void load(nextCursor); };
  function hide() {
    element.hidden = true; revision++; loading = false; reloadPending = false;
    clearTimeout(searchTimer); search.value = query = ''; resetPreview();
    if (options.onClose) { pendingList = undefined; options.onClose(); }
    resetMetadata(); records = []; nextCursor = undefined; list.replaceChildren();
  }
  return {
    element,
    show, hide,
    dismissActions: actions.dismiss,
    resetSource() {
      if (element.hidden || destroyed) return;
      hide(); pendingList = undefined;
      if (busy) reloadPending = true;
      else show();
    },
    update() { if (!destroyed) render(); },
    setReadOnly(value: boolean) {
      if (readOnly === value || destroyed) return;
      readOnly = value;
      if (!element.hidden) render();
    },
    setBusy(value: boolean) {
      if (busy === value || destroyed) return;
      busy = value;
      if (reloadPending && !busy) { reloadPending = false; show(); }
      else render();
    },
    destroy() { destroyed = true; hide(); element.remove(); },
  };
}
