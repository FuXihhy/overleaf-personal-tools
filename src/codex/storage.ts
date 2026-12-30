import { projectSettings } from './provider-preferences';
import { DEFAULT_CODEX_SETTINGS, codexAccessMode, record, validateCodexSettings, type CodexAccessMode, type CodexSettings, type CodexMessage } from './types';
import { retryRuntimeRead } from '../runtime-connection';
import { getLocale } from '../i18n';

export const codexStorageKey = (projectId: string, accountId?: string, providerId?: string) => `codex:${accountId || 'unidentified'}:${projectId}${providerId ? `:api:${providerId}` : ''}`;
export type CodexPanelPosition = 'left' | 'right';
export type CodexBusyMessageBehavior = 'queue' | 'steer';
export interface CodexDefaults {
  settings: Omit<CodexSettings, 'instructions'>;
  panelPosition: CodexPanelPosition;
  busyMessageBehavior: CodexBusyMessageBehavior;
  askForTitle: boolean;
  clickToCopy: boolean;
  copyToast: boolean;
}
const codexDefaultsKey = (accountId: string) => `codex-defaults:${accountId}`;

// Defaults are scoped to the Overleaf account in this browser. A project's
// explicit value always wins, including false and the built-in defaults.
async function loadPreference(projectId: string, accountId: string | undefined, suffix: string, defaultName: keyof CodexDefaults): Promise<unknown> {
  const key = codexStorageKey(projectId, accountId) + suffix;
  const data = await chrome.storage.local.get(key);
  if (data[key] !== undefined || !accountId) return data[key];
  const defaultsKey = codexDefaultsKey(accountId);
  const defaults = await chrome.storage.local.get(defaultsKey);
  return record(defaults[defaultsKey])?.[defaultName];
}

export async function saveCodexDefaults(accountId: string | undefined, preferences: CodexDefaults): Promise<void> {
  if (!accountId) throw new Error('An Overleaf account is required to save assistant defaults.');
  // Document-specific instructions, credentials and conversation identifiers
  // must not be copied to another project by Set as default.
  const { instructions: _instructions, ...settings } = validateCodexSettings(preferences.settings);
  const defaults = validatedDefaults(settings, preferences);
  await chrome.storage.local.set({ [codexDefaultsKey(accountId)]: defaults });
}

function validatedDefaults(settings: CodexDefaults["settings"], preferences: Record<string, unknown> | CodexDefaults): CodexDefaults {
  return {
    settings,
    panelPosition: preferences.panelPosition === 'right' ? 'right' : 'left',
    busyMessageBehavior: preferences.busyMessageBehavior === 'steer' ? 'steer' : 'queue',
    askForTitle: preferences.askForTitle === true,
    clickToCopy: preferences.clickToCopy === true,
    copyToast: preferences.copyToast === true,
  };
}

export async function readCodexDefaults(accountId?:string):Promise<CodexDefaults> {
  const key = accountId && codexDefaultsKey(accountId);
  const raw = key && record((await chrome.storage.local.get(key))[key]) || {};
  const { instructions: _instructions, ...settings } = validateCodexSettings(raw.settings);
  return validatedDefaults(settings, raw);
}

export async function loadCodexPanelPosition(projectId: string, accountId?: string): Promise<CodexPanelPosition> {
  return await loadPreference(projectId, accountId, ':position', 'panelPosition') === 'right' ? 'right' : 'left';
}
export async function saveCodexPanelPosition(projectId: string, accountId: string | undefined, position: CodexPanelPosition): Promise<void> {
  await chrome.storage.local.set({ [codexStorageKey(projectId, accountId) + ':position']: position === 'right' ? 'right' : 'left' });
}
// This affects only how the composer sends a follow-up. Keep it separate from
// native model settings, including settings already captured in queued prompts.
export async function loadCodexBusyMessageBehavior(projectId: string, accountId?: string): Promise<CodexBusyMessageBehavior> {
  return await loadPreference(projectId, accountId, ':busy-message-behavior', 'busyMessageBehavior') === 'steer' ? 'steer' : 'queue';
}
export async function saveCodexBusyMessageBehavior(projectId: string, accountId: string | undefined, behavior: CodexBusyMessageBehavior): Promise<void> {
  await chrome.storage.local.set({ [codexStorageKey(projectId, accountId) + ':busy-message-behavior']: behavior === 'steer' ? 'steer' : 'queue' });
}
// Browser-only interaction preference; never part of model instructions or
// the native Codex settings payload. Unset values stay opt-in unless the user
// explicitly includes this preference in their account's saved defaults.
export async function loadCodexAskForTitle(projectId: string, accountId?: string): Promise<boolean> {
  return await loadPreference(projectId, accountId, ':ask-for-title', 'askForTitle') === true;
}
export async function saveCodexAskForTitle(projectId: string, accountId: string | undefined, enabled: boolean): Promise<void> {
  await chrome.storage.local.set({ [codexStorageKey(projectId, accountId) + ':ask-for-title']: enabled === true });
}
export async function loadCodexClickToCopy(projectId: string, accountId?: string): Promise<boolean> {
  return await loadPreference(projectId, accountId, ':click-to-copy', 'clickToCopy') === true;
}
export async function saveCodexClickToCopy(projectId: string, accountId: string | undefined, enabled: boolean): Promise<void> {
  await chrome.storage.local.set({ [codexStorageKey(projectId, accountId) + ':click-to-copy']: enabled === true });
}
export async function loadCodexCopyToast(projectId: string, accountId?: string): Promise<boolean> {
  return await loadPreference(projectId, accountId, ':copy-toast', 'copyToast') === true;
}
export async function saveCodexCopyToast(projectId: string, accountId: string | undefined, enabled: boolean): Promise<void> {
  await chrome.storage.local.set({ [codexStorageKey(projectId, accountId) + ':copy-toast']: enabled === true });
}
export async function loadCodexSettings(projectId: string, accountId?: string): Promise<CodexSettings> {
  const key = codexStorageKey(projectId, accountId) + ':settings';
  const data = await chrome.storage.local.get(key);
  if (data[key] !== undefined && data[key] !== null) return projectSettings(data[key]);
  if (!accountId) return { ...DEFAULT_CODEX_SETTINGS };
  const defaultsKey = codexDefaultsKey(accountId);
  const defaults = await chrome.storage.local.get(defaultsKey);
  const settings = validateCodexSettings(record(defaults[defaultsKey])?.settings);
  // Also enforce the project-only boundary when reading modified/legacy data.
  return { ...settings, instructions: '' };
}
// A delayed autosave may change one field while a sibling changed another.
// Never combine one model with a different model's effort or preferences.
function mergeProjectEdits(base: CodexSettings, saved: CodexSettings, draft: CodexSettings) {
  const original = projectSettings(base), next = projectSettings(draft);
  const groups: Array<Array<keyof typeof next>> = [
    ['enabled'], ['contextMode','cacheMode'], ['instructions'],
    ['model','effort','apiModel','apiEffort','providerPreferences'],
    ['apiMaxReadRounds','apiMaxToolCalls','apiTimeoutSeconds'],
  ];
  for (const keys of groups) {
    const values = (s: CodexSettings) => JSON.stringify(keys.map(key=>Reflect.get(s,key)));
    if (values(saved)===values(original) || values(saved)===values(next)) continue;
    if (values(next)!==values(original)) throw new Error(getLocale()==='zh'
      ? '另一页面刚刚更改了同一设置，请核对后重试。'
      : 'Another page edited the same setting. Review it before trying again.');
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(saved,key)) Reflect.set(next,key,Reflect.get(saved,key));
      else Reflect.deleteProperty(next,key);
    }
  }
  return projectSettings(next);
}
export async function saveCodexSettings(projectId: string, accountId: string | undefined, settings: CodexSettings,
  expectedAccessMode?: CodexAccessMode, expectedProviderId?: string | null, restore?:CodexDefaults, base?: CodexSettings): Promise<CodexSettings> {
  let next = projectSettings(settings);
  const write = async () => {
    if (expectedAccessMode !== undefined || expectedProviderId !== undefined) {
      const saved = await loadCodexSettings(projectId, accountId);
      // null explicitly means Codex. Both the CLI and all API connections
      // use project-only access, so checking access alone cannot identify them.
      if (expectedProviderId !== undefined && (saved.providerId ?? null) !== expectedProviderId && saved.providerId !== next.providerId) {
        throw new Error(getLocale() === 'zh' ? '另一个页面更改了模型来源。请保留草稿，刷新本页后再修改设置。'
          : 'Another tab changed the model source. Keep a copy of your draft and refresh this page before editing settings.');
      }
      if (expectedAccessMode !== undefined && codexAccessMode(saved) !== expectedAccessMode && codexAccessMode(saved) !== codexAccessMode(next)) {
        throw new Error(getLocale() === 'zh' ? '另一个页面更改了访问模式。请核对该设置，保留草稿后再刷新页面。'
          : 'Another tab changed the access mode. Review that setting and keep a copy of your draft before refreshing.');
      }
      if (base && !restore && base.providerId===saved.providerId && saved.providerId===next.providerId)
        next=mergeProjectEdits(base,saved,next);
    }
    const key = codexStorageKey(projectId, accountId);
    // Restore all project preferences in the same locked write. Preserve the
    // current project's instructions and leave conversations and files alone.
    await chrome.storage.local.set({ [key + ':settings']: next, ...(restore && {
      [key + ':position']: restore.panelPosition,
      [key + ':busy-message-behavior']: restore.busyMessageBehavior,
      [key + ':ask-for-title']: restore.askForTitle,
      [key + ':click-to-copy']: restore.clickToCopy,
      [key + ':copy-toast']: restore.copyToast,
    }) });
  };
  // chrome.storage has no compare-and-set. Hold one lock across the read
  // and write so two open project pages cannot both pass a stale check.
  const locks = globalThis.navigator?.locks;
  if (locks) await locks.request('opt:codex-settings:' + projectId, write);
  else await write();
  return next;
}
// Bounded display history stays in this browser profile (never Chrome sync).
// Codex owns the full conversation. Account identity is required for persistence.
export async function loadCodexMessages(projectId: string, accountId?: string, providerId?: string): Promise<CodexMessage[]> {
  if (!accountId) return [];
  // The worker validates the sender's project before accessing history.
  const data = await retryRuntimeRead(() => chrome.runtime.sendMessage({ type: 'opt:codex-history', projectId, accountId, ...(providerId ? {providerId} : {}), action: 'read' }));
  return Array.isArray(data?.messages) ? data.messages : [];
}
export async function saveCodexMessages(projectId: string, accountId: string | undefined, messages: CodexMessage[], providerId?: string): Promise<void> {
  if (!accountId) return;
  const budget = 350_000, messageLimit = 60;
  const size = (message: CodexMessage) => message.text.length + (message.activity?.length ?? 0) + (message.selection ? JSON.stringify(message.selection).length : 0) + (message.answerQuote ? JSON.stringify(message.answerQuote).length : 0);
  const turns: CodexMessage[][] = [];
  for (const message of messages) {
    if (message.role === 'user') turns.push([message]);
    else turns.at(-1)?.push(message);
  }
  const retained: CodexMessage[] = []; let length = 0;
  for (const turn of turns.reverse()) {
    let candidate = turn, turnSize = turn.reduce((sum, message) => sum + size(message), 0);
    if (!retained.length && (turnSize > budget || turn.length > messageLimit)) {
      // Keep the question and its exact quote. Only the display copy of the
      // answer is excerpted; Codex retains its own complete conversation.
      const question = turn[0], answers = turn.slice(1).slice(-(messageLimit - 1));
      const marker = '\n\n[Display history excerpt / 面板历史节选：此回答超出保存上限，后续内容未保存。]';
      const minimum = (answer: CodexMessage) => Math.min(answer.text.length, marker.length) + Math.min(answer.activity?.length ?? 0, marker.length);
      const excerptText = (value: string, available: number) => {
        if (value.length <= available) return value;
        let end = available - marker.length;
        if (end > 0 && /[\uD800-\uDBFF]/.test(value[end - 1])) end--;
        return value.slice(0, end) + marker;
      };
      let remaining = budget - size(question);
      if (remaining < answers.reduce((sum, answer) => sum + minimum(answer), 0)) throw new Error('The quoted question exceeds the display-history budget.');
      candidate = [question];
      for (let i = 0; i < answers.length; i++) {
        const answer = answers[i], available = remaining - answers.slice(i + 1).reduce((sum, value) => sum + minimum(value), 0);
        // Preserve the final answer first, while reserving an explicit excerpt
        // marker for commentary. The channels stay separate even at the limit.
        const text = excerptText(answer.text, available - Math.min(answer.activity?.length ?? 0, marker.length));
        const excerpt: CodexMessage = { ...answer, text, ...(answer.activity !== undefined ? { activity: excerptText(answer.activity, available - text.length) } : {}) };
        candidate.push(excerpt); remaining -= size(excerpt);
      }
      turnSize = candidate.reduce((sum, message) => sum + size(message), 0);
    }
    if (retained.length + candidate.length > messageLimit || length + turnSize > budget) break;
    retained.unshift(...candidate); length += turnSize;
  }
  // A malformed legacy transcript without a question must not erase a saved
  // conversation. An explicit empty transcript still implements New chat.
  if (messages.length && !retained.length) return;
  await chrome.runtime.sendMessage({ type: 'opt:codex-history', projectId, accountId, ...(providerId ? {providerId} : {}), action: 'write', messages: retained });
}
