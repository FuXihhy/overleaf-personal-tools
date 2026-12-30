// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTurnNavigator, type Question } from '../src/codex/turn-navigator';

function fixture(count = 6, height = 120) {
  const host = document.createElement('div'), viewport = document.createElement('div');
  const earlier = document.createElement('button');
  viewport.append(earlier); host.append(viewport); document.body.append(host);
  const positions: Question[] = Array.from({length: count}, (_, i) => {
    const element = document.createElement('article');
    element.getBoundingClientRect = () => new DOMRect(0, 116 + i * 200 - viewport.scrollTop, 220, 100);
    viewport.append(element);
    return {element, text: 'question ' + (i + 1)};
  });
  const jump = vi.fn((target: HTMLElement) => { viewport.scrollTop = positions.findIndex(q => q.element === target) * 200; });
  const control = createTurnNavigator(host, viewport, earlier, jump);
  const slider = host.querySelector<HTMLElement>('[role=slider]')!;
  const preview = host.querySelector<HTMLElement>('.opt-codex-turn-preview')!;
  const button = host.querySelector<HTMLButtonElement>('.opt-codex-turn-rail button')!;
  let captured: number | undefined;
  slider.setPointerCapture = id => { captured = id; };
  slider.hasPointerCapture = id => captured === id;
  slider.releasePointerCapture = () => { captured = undefined; };
  host.getBoundingClientRect = viewport.getBoundingClientRect = () => new DOMRect(0, 100, 250, height + 20);
  slider.getBoundingClientRect = () => new DOMRect(220, 110, 20, height);
  Object.defineProperty(slider, 'clientHeight', {value: height});
  Object.defineProperty(host, 'clientHeight', {value: height + 20});
  Object.defineProperty(preview, 'offsetHeight', {value: 80});
  Object.defineProperties(viewport, {
    scrollHeight: {value: count * 200}, clientHeight: {value: height + 20}, offsetWidth: {value: 250}, clientWidth: {value: 237},
  });
  function pointer(type: string, y: number, x = 230, id = 4, pointerType = 'mouse') {
    const event = new MouseEvent('pointer' + type, {bubbles: true, cancelable: true, clientX: x, clientY: y});
    Object.defineProperties(event, {pointerId: {value: id}, pointerType: {value: pointerType}});
    slider.dispatchEvent(event);
  }
  control.setTurns(positions);
  return {host, viewport, slider, earlier, button, preview, control, positions, jump, pointer};
}

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.lang = 'en';
  vi.useRealTimers();
});

describe('question rail gestures', () => {
  it('previews only compact plain text, leaves scroll alone, and clamps both edges', () => {
    const {slider, control, positions, preview, jump, pointer} = fixture();
    positions[0].text = '  <b>Show</b> \n   the argument   ' + '文'.repeat(300);
    control.setTurns(positions);
    pointer('enter', 111);
    expect(preview.hidden).toBe(false);
    expect(preview.textContent).toContain('<b>Show</b> the argument');
    expect(preview.textContent!.length).toBeLessThan(220);
    expect(preview.querySelector('b')).toBeNull();
    expect(preview.style.top).toBe('4px');
    pointer('move', 229);
    expect(preview.textContent).toContain('question 6');
    expect(preview.style.top).toBe('56px');
    expect(slider.querySelectorAll('.is-hovered')).toHaveLength(1);
    expect(jump).not.toHaveBeenCalled();
    pointer('leave', 229);
    expect(preview.hidden).toBe(true);
    expect(preview.textContent).toBe('');
    control.destroy();
  });

  it('scrubs both ways with capture, ignores a second pointer, and stops on release', () => {
    const {control, positions, preview, slider, jump, pointer, host} = fixture();
    expect(host.style.getPropertyValue('--opt-turn-inset')).toBe('14px');
    pointer('enter', 132); pointer('down', 132);
    expect(slider.hasPointerCapture(4)).toBe(true);
    expect(jump).toHaveBeenLastCalledWith(positions[1].element);
    pointer('move', 174, 150, 9);
    expect(jump).toHaveBeenCalledTimes(1);
    pointer('move', 290, 150);
    expect(jump).toHaveBeenLastCalledWith(positions[5].element);
    expect(preview.textContent).toContain('question 6');
    pointer('up', 30, 150);
    expect(jump).toHaveBeenLastCalledWith(positions[0].element);
    expect(preview.hidden).toBe(true);
    expect(host.querySelectorAll('.opt-codex-turn-hit')).toHaveLength(1);
    expect(positions[0].element.classList.contains('opt-codex-turn-hit')).toBe(true);
    pointer('move', 134);
    expect(slider.getAttribute('aria-valuenow')).toBe('1');
    expect(jump).toHaveBeenCalledTimes(3);
    control.destroy();
    expect(host.querySelector('.opt-codex-turn-hit')).toBeNull();
  });

  it('cancels a gesture on replacement, drops stale question text, and clears touch previews', () => {
    const {control, pointer, preview, positions, jump, slider} = fixture();
    pointer('down', 112);
    positions[0].text = 'updated';
    control.setTurns(positions);
    expect(slider.hasPointerCapture(4)).toBe(false);
    expect(preview.textContent).toBe('');
    pointer('move', 114);
    expect(preview.textContent).toContain('updated');
    expect(jump).toHaveBeenCalledTimes(1);
    pointer('down', 120); pointer('cancel', 120);
    expect(preview.hidden).toBe(true);
    pointer('down', 184, 230, 2, 'touch'); pointer('up', 184, 230, 2, 'touch');
    expect(preview.hidden).toBe(true);
    expect(jump).toHaveBeenCalledTimes(3);
    control.destroy();
  });

  it('keeps every question reachable when the rail is dense, and tracks manual scrolling', async () => {
    const {slider, viewport, pointer, jump, control, positions} = fixture(300);
    expect(slider.childElementCount).toBeLessThanOrEqual(24);
    expect(slider.getAttribute('aria-valuemax')).toBe('300');
    pointer('down', 170); pointer('up', 170);
    expect(jump).toHaveBeenLastCalledWith(positions[150].element);
    slider.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown'}));
    expect(jump).toHaveBeenLastCalledWith(positions[151].element);
    viewport.scrollTop = 1800; viewport.dispatchEvent(new Event('scroll'));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    expect(slider.getAttribute('aria-valuenow')).toBe('10');
    control.destroy();
  });

  it('uses the existing paging action and respects language, loading and the end of history', () => {
    const {control, preview, earlier, button, slider} = fixture();
    const load = vi.fn();
    earlier.onclick = load;
    document.documentElement.lang = 'zh';
    earlier.disabled = true; control.update(); button.click();
    expect(load).not.toHaveBeenCalled();
    earlier.disabled = false; control.update(); button.focus();
    expect(preview.textContent).toContain('加载更早的问题');
    button.click();
    expect(load).toHaveBeenCalledTimes(1);
    earlier.hidden = true; control.update();
    expect(button.hidden).toBe(true);
    expect(slider.getAttribute('aria-valuetext')).toContain('问题 6 / 6');
    control.destroy();
  });
});
