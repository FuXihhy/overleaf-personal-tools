// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CommandEntry } from '../src/core/types';
import { macroToCommand, parseTex } from '../src/core/parser';
import { createCompletionInfo } from '../src/overleaf/completion-info';
import { expandSnippet } from '../src/overleaf/snippet';

const command = (extra: Partial<CommandEntry> = {}): CommandEntry => ({
  name: 'custom', signature: '\\custom', source: 'macros.sty', preview: 'supported', ...extra,
});
afterEach(() => { document.documentElement.lang = ''; document.head.replaceChildren(); document.body.removeAttribute('style'); });

describe('compact completion information', () => {
  it.each(['\\pagestyle{empty}\n\\thispagestyle{titlepage}\n'.repeat(80), 'x'.repeat(6000)])(
    'bounds long definitions without changing the original command', description => {
      const input = command({ description });
      const root = createCompletionInfo(input);
      const shown = root.querySelector('.opt-completion-info-description')!.textContent!;
      expect(shown.length).toBeLessThanOrEqual(200);
      expect(shown.endsWith('…')).toBe(true);
      expect(shown).not.toMatch(/[\r\n\t]/);
      expect(input.description).toBe(description);
      expect(root.getAttribute('title')).toBeNull();
    },
  );

  it('preserves a full parsed macro and its long default argument while bounding its signature', () => {
    const defaultValue = 'longDefault'.repeat(70);
    const body = '\\mathrm{' + 'body'.repeat(300) + '}';
    const event = parseTex(`\\newcommand\\custom[1][${defaultValue}]{${body}}`, 'macros.sty').events[0];
    if (event.type !== 'macro') throw new Error('Expected a parsed macro');
    const input = macroToCommand(event.macro);
    const root = createCompletionInfo(input);
    const signature = root.querySelector('.opt-completion-info-signature')!.textContent!;
    expect(signature.length).toBeLessThanOrEqual(120);
    expect(signature.endsWith('…')).toBe(true);
    expect(event.macro.body).toBe(body);
    expect(input.description).toBe(body);
    expect(expandSnippet(input.snippet!).text).toBe('\\custom[' + defaultValue + ']');
  });

  it('retains short package guidance and presents markup as inert text', () => {
    const input = command({ name: 'pdv', signature: '\\pdv{f}{x}', source: 'package:physics', description: '  Partial derivative.\n\tUse <img src=x onerror=alert(1)> literally.  ' });
    const root = createCompletionInfo(input);
    expect(root.querySelector('.opt-completion-info-signature')!.textContent).toBe('\\pdv{f}{x}');
    expect(root.querySelector('.opt-completion-info-description')!.textContent).toBe('Partial derivative. Use <img src=x onerror=alert(1)> literally.');
    expect(root.querySelector('img,script')).toBeNull();
    expect(root.querySelector('.opt-completion-info-status')).toBeNull();
  });

  it('ignores malformed optional metadata and uses the command as its signature', () => {
    const input = command({ signature: { bad: true } as unknown as string, description: 42 as unknown as string });
    const root = createCompletionInfo(input);
    expect(root.textContent).toBe('\\custom');
    expect(root.querySelector('.opt-completion-info-description')).toBeNull();
  });

  it('follows the site language for unsupported status and inherits the interface font', () => {
    document.body.style.fontFamily = '"Noto Sans", sans-serif';
    document.documentElement.lang = 'en';
    const english = createCompletionInfo(command({ preview: 'unsupported' }));
    expect(english.querySelector('.opt-completion-info-status')!.textContent).toBe('Formula preview is not supported for this command.');
    expect(english.style.getPropertyValue('--opt-interface-font')).toBe('"Noto Sans", sans-serif');
    const metadata = document.createElement('meta'); metadata.name = 'ol-i18n'; metadata.content = '{"currentLangCode":"zh-CN"}'; document.head.append(metadata);
    const chinese = createCompletionInfo(command({ preview: 'unsupported' }));
    expect(chinese.querySelector('.opt-completion-info-status')!.textContent).toBe('此命令暂不支持公式预览');
  });
});
