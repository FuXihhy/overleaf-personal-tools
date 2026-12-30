import { getRenderedMathSource } from './message-renderer';

// Search scans the local journal newest first. Bound automatic pagination even
// when a hit was removed during a desktop sync or a cursor stops advancing.
export const MAX_MATCH_PAGES = 10;
export function latestMatch<T extends { text: string }>(messages: T[], query: string) {
  const needle = query.toLowerCase();
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].text.toLowerCase().includes(needle)) return messages[i];
  }
}

export function matchNotice(zh: boolean, more: boolean) {
  if (more) return zh ? '自动查找已暂停。可加载更早的消息继续查阅。' : 'Search paused. Load earlier messages to keep looking.';
  return zh ? '这条消息可能已更新，请重新搜索。' : 'The matching message may have changed. Try searching again.';
}

function renderedHit(body: HTMLElement, query: string) {
  const needle = query.toLowerCase();
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node instanceof Element && node.matches('button, svg')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLElement && getRenderedMathSource(node)?.original.toLowerCase().includes(needle)) {
      return { target: node };
    }
    if (!(node instanceof Text)) continue;
    const start = node.data.toLowerCase().indexOf(needle);
    if (start < 0 || start + query.length > node.length) continue;
    const range = document.createRange();
    range.setStart(node, start); range.setEnd(node, start + query.length);
    return { target: node.parentElement?.closest<HTMLElement>('p,li,pre,blockquote,h3,h4,h5,h6') ?? body, range };
  }
  // A hit may span Markdown syntax that disappeared during rendering.
  return { target: body };
}

/** Scroll only the assistant pane. Do not alter Selection, copyable source, or rendered Markdown. */
export function revealHistoryHit(container: HTMLElement, body: HTMLElement, query: string) {
  const { target, range } = renderedHit(body, query);
  const bounds = range?.getBoundingClientRect?.();
  const top = bounds?.height ? bounds.top : target.getBoundingClientRect().top;
  container.scrollTop = Math.max(0, container.scrollTop + top - container.getBoundingClientRect().top - 48);
  if (bounds?.width && target.tagName === 'PRE') {
    const box = target.getBoundingClientRect();
    if (bounds.left < box.left || bounds.right > box.right) target.scrollLeft += bounds.left - box.left - 12;
  }
  const key = 'opt-codex-history-hit';
  const highlight = range && typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && CSS.highlights
    ? new Highlight(range) : undefined;
  if (highlight) CSS.highlights.set(key, highlight);
  target.classList.add('opt-codex-history-hit');
  function clear() {
    clearTimeout(timer);
    if (highlight && CSS.highlights.get(key) === highlight) CSS.highlights.delete(key);
    target.classList.remove('opt-codex-history-hit');
  }
  const timer = setTimeout(clear, 2200);
  return clear;
}
