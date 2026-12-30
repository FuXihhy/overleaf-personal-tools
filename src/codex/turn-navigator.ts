import { getLocale } from '../i18n';

export interface Question { element: HTMLElement; text: string }

/** The rail lives outside the scrollport. It indexes only displayed user rows,
 * never assistant activity, hidden references, or unsent composer text. */
export function createTurnNavigator(host: HTMLElement, viewport: HTMLElement, earlier: HTMLButtonElement,
  onNavigate: (target: HTMLElement) => void) {
  const rail = document.createElement('div');
  rail.className = 'opt-codex-turn-rail';
  const more = document.createElement('button');
  more.type = 'button';
  more.textContent = '⋯';
  const slider = document.createElement('div');
  slider.className = 'opt-codex-turn-slider';
  slider.tabIndex = 0;
  slider.setAttribute('role', 'slider');
  slider.setAttribute('aria-orientation', 'vertical');
  slider.setAttribute('aria-valuemin', '1');
  const preview = document.createElement('div');
  preview.className = 'opt-codex-turn-preview';
  preview.setAttribute('aria-hidden', 'true');
  const caption = document.createElement('div'), excerpt = document.createElement('div');
  excerpt.dir = 'auto';
  preview.append(caption, excerpt);
  rail.append(more, slider);
  rail.hidden = preview.hidden = true;
  host.append(rail, preview);

  let questions: Question[] = [];
  let active = 0, hover = -1, frame = 0;
  let drag: number | undefined;
  let pinnedTop: number | undefined;
  let highlighted: HTMLElement | undefined;
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  function clearHighlight() {
    clearTimeout(highlightTimer);
    highlighted?.classList.remove('opt-codex-turn-hit');
    highlighted = undefined;
  }
  let zh = getLocale() === 'zh';
  const clamp = (index: number) => Math.min(questions.length - 1, Math.max(0, index));
  function summary(index: number) {
    const text = questions[index].text.trim().replace(/\s+/g, ' ');
    if (!text) return zh ? '提问' : 'Question';
    return text.length > 180 ? text.slice(0, 180) + '…' : text;
  }
  function label(index: number) {
    const prefix = more.hidden ? (zh ? '问题' : 'Question') : (zh ? '已加载的问题' : 'Loaded question');
    return prefix + ' ' + (index + 1) + ' / ' + questions.length;
  }
  // In a dense thread, group nearby marks without dropping any slider values.
  function mark(index: number) {
    return slider.children[Math.floor((index + .5) * slider.childElementCount / questions.length)];
  }
  function paint() {
    slider.querySelector('.is-active')?.classList.remove('is-active');
    slider.querySelector('.is-hovered')?.classList.remove('is-hovered');
    mark(active)?.classList.add('is-active');
    if (hover >= 0) mark(hover)?.classList.add('is-hovered');
    if (slider.getAttribute('aria-valuenow') !== String(active + 1) || !slider.hasAttribute('aria-valuetext')) {
      slider.setAttribute('aria-valuenow', String(active + 1));
      slider.setAttribute('aria-valuetext', label(active) + ' · ' + summary(active));
    }
  }
  function show(index: number) {
    const bounds = slider.getBoundingClientRect();
    const y = index < 0 ? more.getBoundingClientRect().top + more.offsetHeight / 2
      : bounds.top + (index + .5) * bounds.height / questions.length;
    hover = index;
    caption.hidden = index < 0;
    caption.textContent = index < 0 ? '' : label(index);
    excerpt.textContent = index < 0 ? more.getAttribute('aria-label') : summary(index);
    preview.hidden = false;
    const height = preview.offsetHeight;
    const top = y - host.getBoundingClientRect().top - height / 2;
    preview.style.top = Math.max(4, Math.min(top, host.clientHeight - height - 4)) + 'px';
    paint();
  }
  function dismiss() {
    const id = drag;
    drag = undefined;
    if (id !== undefined && slider.hasPointerCapture?.(id)) slider.releasePointerCapture(id);
    hover = -1;
    preview.hidden = true;
    caption.textContent = excerpt.textContent = '';
    slider.querySelector('.is-hovered')?.classList.remove('is-hovered');
  }
  function readPosition() {
    if (!questions.length || drag !== undefined || pinnedTop === viewport.scrollTop) return;
    pinnedTop = undefined;
    const top = viewport.getBoundingClientRect().top + 24;
    let lo = 0, hi = questions.length;
    if (viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 3) lo = hi;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (questions[mid].element.getBoundingClientRect().top <= top) lo = mid + 1;
      else hi = mid;
    }
    const index = clamp(lo - 1);
    if (index !== active) { active = index; paint(); }
  }
  function schedule() {
    if (!frame && !rail.hidden) frame = requestAnimationFrame(() => { frame = 0; readPosition(); });
  }
  function layout() {
    if (rail.hidden) return;
    // Keep the hit area clear of both the native scrollbar and the resize edge.
    host.style.setProperty('--opt-turn-inset', Math.max(6, viewport.offsetWidth - viewport.clientWidth + 1) + 'px');
    const count = Math.min(questions.length, Math.max(2, Math.floor((slider.clientHeight || 400) / 5)));
    if (slider.childElementCount !== count) {
      slider.replaceChildren(...Array.from({length: count}, () => document.createElement('i')));
    }
    if (!preview.hidden) show(hover);
    else paint();
    schedule();
  }
  function jump(index: number) {
    active = index;
    clearHighlight();
    const target = questions[index].element;
    onNavigate(target);
    highlighted = target;
    target.classList.add('opt-codex-turn-hit');
    highlightTimer = setTimeout(clearHighlight, 1400);
    // Several short final questions can clamp to the very same scrollTop.
    pinnedTop = viewport.scrollTop;
    show(index);
  }
  function pointer(event: PointerEvent) {
    if (!questions.length || (drag !== undefined && drag !== event.pointerId)) return;
    const rect = slider.getBoundingClientRect();
    if (!rect.height) return;
    const index = clamp(Math.floor((event.clientY - rect.top) * questions.length / rect.height));
    if (index === hover && (drag === undefined || active === index && pinnedTop === viewport.scrollTop)) return;
    if (drag !== undefined) jump(index);
    else show(index);
  }
  slider.addEventListener('pointerenter', pointer);
  slider.addEventListener('pointermove', pointer);
  slider.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag !== undefined) return;
    event.preventDefault();
    drag = event.pointerId;
    slider.setPointerCapture?.(drag);
    pinnedTop = undefined;
    pointer(event);
  });
  slider.addEventListener('pointerup', event => {
    if (event.pointerId !== drag) return;
    pointer(event);
    drag = undefined;
    const rect = slider.getBoundingClientRect();
    if (event.pointerType === 'touch' || event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dismiss();
  });
  const cancel = (event: PointerEvent) => { if (event.pointerId === drag) dismiss(); };
  slider.addEventListener('lostpointercapture', cancel);
  slider.addEventListener('pointercancel', cancel);
  slider.addEventListener('pointerleave', () => { if (drag === undefined) dismiss(); });
  slider.onfocus = () => { if (questions.length) show(active); };
  slider.onblur = dismiss;
  slider.onkeydown = event => {
    if (event.key === 'Escape') { dismiss(); return; }
    if (event.metaKey || event.ctrlKey || event.altKey || !questions.length) return;
    const steps: Record<string, number> = { ArrowUp: active - 1, ArrowDown: active + 1,
      Home: 0, End: questions.length - 1, PageUp: active - 5, PageDown: active + 5 };
    if (!Object.hasOwn(steps, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    jump(clamp(steps[event.key]));
  };
  more.addEventListener('pointerenter', () => show(-1));
  more.addEventListener('pointerleave', dismiss);
  more.onfocus = () => show(-1);
  more.onblur = dismiss;
  more.onclick = () => { dismiss(); earlier.click(); };

  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(layout) : undefined;
  observer?.observe(slider);
  observer?.observe(viewport);
  viewport.addEventListener('scroll', schedule, {passive: true});
  function update(force = false) {
    const hidden = earlier.hidden || earlier.parentElement?.hidden === true;
    const chinese = getLocale() === 'zh';
    more.disabled = earlier.disabled;
    if (!force && hidden === more.hidden && zh === chinese) return;
    if (hidden && hover < 0 && !preview.hidden) dismiss();
    zh = chinese;
    more.hidden = hidden;
    more.setAttribute('aria-label', zh ? '加载更早的问题' : 'Load earlier questions');
    slider.setAttribute('aria-label', zh ? '按问题浏览对话' : 'Browse questions');
    slider.removeAttribute('aria-valuetext');
    slider.setAttribute('aria-valuemax', String(Math.max(1, questions.length)));
    if (!rail.hidden) layout();
  }
  return {
    setTurns(next: Question[]) {
      if (next.length === questions.length && next.every((q, i) => q.element === questions[i].element && q.text === questions[i].text)) {
        schedule(); return;
      }
      dismiss(); clearHighlight();
      pinnedTop = undefined;
      questions = next.map(({element, text}) => ({element, text}));
      active = Math.max(0, next.length - 1);
      rail.hidden = next.length < 2;
      viewport.classList.toggle('opt-codex-has-turns', !rail.hidden);
      slider.style.height = next.length * 20 + 'px';
      slider.removeAttribute('aria-valuenow');
      update(true);
    },
    update, dismiss,
    resume() { if (highlighted) clearHighlight(); pinnedTop = undefined; schedule(); },
    destroy() {
      dismiss(); clearHighlight();
      observer?.disconnect();
      viewport.removeEventListener('scroll', schedule);
      cancelAnimationFrame(frame);
      viewport.classList.remove('opt-codex-has-turns');
      host.style.removeProperty('--opt-turn-inset');
      rail.remove(); preview.remove(); questions = [];
    },
  };
}
