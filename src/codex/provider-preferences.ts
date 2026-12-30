import { API_EFFORTS, record, validateCodexSettings, type CodexSettings } from './types';

// Inactive choices are UI state, scoped to one account and one project. Never
// put them into a native request, a queued prompt or another project's defaults.
type ExternalChoices = Pick<CodexSettings,'apiModel'|'apiEffort'|'apiMaxReadRounds'|'apiMaxToolCalls'|'apiTimeoutSeconds'>;
type RememberedEffort = { providerId?: string; model: string; effort: string; variant?: string };
type ProjectSettings = CodexSettings & {
  providerPreferences?: { codex?: 'research'|'full'; external?: Record<string,ExternalChoices>; efforts?: RememberedEffort[] };
};

function externalChoices(value: CodexSettings): ExternalChoices {
  const { apiModel, apiEffort, apiMaxReadRounds, apiMaxToolCalls, apiTimeoutSeconds } = value;
  return { ...(apiModel && {apiModel}), ...(apiEffort && {apiEffort}),
    ...(apiMaxReadRounds && {apiMaxReadRounds}), ...(apiMaxToolCalls && {apiMaxToolCalls}),
    ...(apiTimeoutSeconds && {apiTimeoutSeconds}) };
}

export function projectSettings(value: unknown): ProjectSettings {
  const active = validateCodexSettings(value);
  const raw = record(record(value)?.providerPreferences);
  if (!raw) return active;
  const prefs: NonNullable<ProjectSettings['providerPreferences']> = {};
  if (active.providerId && (raw.codex === 'research' || raw.codex === 'full')) prefs.codex = raw.codex;
  // Keep a bounded list, never use a remote model ID as an object property.
  if (Array.isArray(raw.efforts)) for (const item of raw.efforts.slice(-128)) {
    const saved = record(item);
    if (!saved || typeof saved.model !== 'string' || typeof saved.effort !== 'string') continue;
    const {model,effort,providerId,variant} = saved;
    if (providerId !== undefined) {
      const safe = validateCodexSettings({providerId,apiModel:model});
      if (!safe.providerId || (safe.apiModel ?? '') !== model || !API_EFFORTS.includes(effort)) continue;
      if (variant !== undefined && (typeof variant !== 'string' || !variant ||
          validateCodexSettings({providerId,apiModel:variant}).apiModel !== variant)) continue;
      (prefs.efforts ??= []).push({providerId:safe.providerId,model,effort,...(variant && {variant})});
    } else {
      const safe = validateCodexSettings({model,effort});
      if (safe.model === model && safe.effort === effort) (prefs.efforts ??= []).push({model,effort});
    }
  }
  for (const [key, settings] of Object.entries(record(raw.external) ?? {})) {
    const safe = validateCodexSettings({ ...record(settings), providerId:key });
    if (!safe.providerId || safe.providerId === active.providerId) continue;
    const choices = externalChoices(safe);
    if (Object.keys(choices).length) (prefs.external ??= {})[safe.providerId] = choices;
  }
  return Object.keys(prefs).length ? {...active, providerPreferences:prefs} : active;
}

/** Called only for an explicit source choice in the extension UI. */
export function switchCodexProvider(settings: CodexSettings, providerId:string): ProjectSettings {
  const current = projectSettings(settings);
  if ((current.providerId || '') === providerId) return current;
  const prefs = current.providerPreferences ?? {};
  if (current.providerId) {
    (prefs.external ??= {})[current.providerId] = externalChoices(current);
  } else if (current.accessMode && current.accessMode !== 'project') {
    prefs.codex = current.accessMode;
  }
  const { enabled, model, effort, contextMode, cacheMode, instructions } = current;
  const target = providerId ? { providerId, ...prefs.external?.[providerId] } : { accessMode:prefs.codex };
  return projectSettings({ enabled, model, effort, contextMode, cacheMode, instructions, ...target, providerPreferences:prefs });
}
