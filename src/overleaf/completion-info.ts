import type { CommandEntry } from '../core/types';
import { getLocale } from '../i18n';

const SIGNATURE_LIMIT = 120;
const DESCRIPTION_LIMIT = 200;

/** Only the displayed summary is shortened; definitions and insertion templates stay intact. */
function summary(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const compact = value.replace(/\s+/g, ' ').trim();
  if (compact.length <= limit) return compact;
  let prefix = compact.slice(0, limit - 1);
  // Do not leave half of a Unicode character at the truncation boundary.
  if (/[\uD800-\uDBFF]$/.test(prefix)) prefix = prefix.slice(0, -1);
  return prefix.trimEnd() + '…';
}

/** Called by CodeMirror only when this completion's information is displayed. */
export function createCompletionInfo(command: CommandEntry, ownerDocument: Document = document): HTMLElement {
  const root = ownerDocument.createElement('div');
  root.className = 'opt-completion-info';
  const font = ownerDocument.body && ownerDocument.defaultView?.getComputedStyle(ownerDocument.body).fontFamily;
  if (font) root.style.setProperty('--opt-interface-font', font);
  const append = (className: string, text: string) => {
    if (!text) return;
    const part = ownerDocument.createElement('div');
    part.className = className;
    part.textContent = text;
    root.append(part);
  };
  append('opt-completion-info-signature', summary(command.signature, SIGNATURE_LIMIT) || summary('\\' + command.name, SIGNATURE_LIMIT));
  append('opt-completion-info-description', summary(command.description, DESCRIPTION_LIMIT));
  if (command.preview === 'unsupported') {
    append('opt-completion-info-status', getLocale() === 'zh'
      ? '此命令暂不支持公式预览'
      : 'Formula preview is not supported for this command.');
  }
  return root;
}
