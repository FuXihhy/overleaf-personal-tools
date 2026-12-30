import { projectSettings } from '../codex/provider-preferences';
import type { APIProfile, CodexModel, CodexSettings } from '../codex/types';
import { externalEffort } from './external-effort';
import { groupModelVariants } from './model-variants';

export function codexEffortLevels(models: readonly CodexModel[], id: string) {
  const supported = models.find(model => model.id === id)?.efforts;
  return ['', ...new Set(supported?.length ? supported : ['low','medium','high','xhigh'])];
}

/** Both model menus use the same transition. Keep only inactive choices in the
 * browser-only preference list. Active settings remain authoritative, including
 * a user's explicit return to Default. Never manufacture a CLI variant ID. */
export function chooseModel(settings: CodexSettings, value: string, models: readonly CodexModel[],
  profile?: APIProfile, manualId = false) {
  const next = projectSettings(settings);
  const {providerId} = next;
  const groups = providerId ? groupModelVariants(models) : [];
  const groupFor = (id: string) => groups.find(g => g.id === id || g.variants.some(v => v.id === id));
  const previousId = providerId ? next.apiModel || '' : next.model;
  const from = previousId ? groupFor(previousId) : undefined;
  const to = value ? groupFor(value) : undefined;
  const previous = from?.id ?? previousId, target = to?.id ?? value;
  if (previousId === value || (!manualId && target === previous)) return {next, unavailable:false};

  const prefs = next.providerPreferences ?? {};
  const saved = prefs.efforts ?? [];
  const matches = (item: typeof saved[number], key: string) => item.providerId === providerId &&
    (item.model === key || (!!item.variant && groupFor(item.variant)?.id === key));
  const remembered = saved.find(item => matches(item, target));
  const keep = saved.filter(item => !matches(item, previous) && !matches(item, target));
  // The implicit connection default is separate from an explicit variant.
  const variant = from?.variants.find(v => v.id === previousId);
  const departing = providerId ? (variant?.effort ?? next.apiEffort ?? '') : next.effort;
  if (departing || (!providerId && previous)) {
    keep.push({...(providerId && {providerId}), model:previous, effort:departing, ...(variant && {variant:variant.id})});
  }
  if (keep.length) prefs.efforts = keep.slice(-128);
  else delete prefs.efforts;
  if (Object.keys(prefs).length) next.providerPreferences = prefs;
  else delete next.providerPreferences;

  if (!providerId) {
    const levels = codexEffortLevels(models, value);
    // On the first visit keep a compatible Codex level. Follow Codex defaults
    // to the account setting unless the user gave it a specific override.
    const wanted = remembered?.effort ?? (value ? departing : '');
    next.model = value;
    next.effort = levels.includes(wanted) ? wanted : '';
    return {next, unavailable:!!wanted && wanted !== next.effort};
  }

  delete next.apiEffort;
  if (value) next.apiModel = value;
  else delete next.apiModel;
  const choice = externalEffort(next, to ?? (!value ? groupFor(profile?.model ?? '') : undefined), profile);
  const wanted = remembered?.effort;
  if (remembered?.variant && !manualId) {
    // A removed CLI/API variant must not become a separate API parameter
    // when only one model in the family remains in the catalogue.
    const exact = choice.variants?.find(v => v.id === remembered.variant && v.effort === wanted);
    if (exact && value) next.apiModel = exact.id;
    return {next,unavailable:!exact};
  }
  if (!remembered?.variant && !choice.variants && wanted && choice.levels.includes(wanted)) next.apiEffort = wanted;
  const unavailable = !!value && choice.levels.length > 1 && !!(wanted || departing) &&
    !choice.levels.includes(wanted || departing);
  return {next, unavailable};
}
