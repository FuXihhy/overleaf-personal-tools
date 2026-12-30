import { ANTIGRAVITY_PROVIDER_ID, API_EFFORTS, type APIProfile, type CodexSettings } from '../codex/types';
import type { PanelMessageKey } from './messages';
import type { ModelGroup } from './model-variants';

export interface EffortChoice {
  levels: readonly string[];
  value: string;
  hint: PanelMessageKey;
  emptyLabel?: PanelMessageKey;
  variants?: ModelGroup['variants'];
}

function apiLevels(profile?: APIProfile, advertised?: string[]): string[] {
  let host = '';
  try { if (profile) host = new URL(profile.baseUrl).hostname.toLowerCase().replace(/\.+$/, ''); } catch { /* No usable endpoint. */ }
  // Only offer distinct tiers on DeepSeek. Its compatibility aliases map to other levels.
  if (host === 'api.deepseek.com') return ['none', 'low', 'high', 'max'];
  const supported = API_EFFORTS.filter(level => advertised?.includes(level));
  if (supported.length) return supported;
  return [...API_EFFORTS];
}

/** A CLI variant is the complete model ID. Ordinary APIs take a separate option. */
export function externalEffort(settings: CodexSettings, group?: ModelGroup, profile?: APIProfile): EffortChoice {
  const id = settings.apiModel || profile?.model;
  if (!id) return {levels:[''], value:'', hint:'codexEffortChooseModel'};
  const variant = group?.variants.find(item => item.id === id);
  if (variant && group) {
    return {
      levels: group.variants.map(item => item.effort), value: variant.effort, variants: group.variants,
      hint: group.variants.length > 1 ? 'codexEffortDescription' : 'codexEffortFixedHint',
    };
  }
  if (settings.providerId === ANTIGRAVITY_PROVIDER_ID) {
    return group ? { levels:[''], value:'', emptyLabel:'codexEffortFixed', hint:'codexEffortFixedHint' }
      : { levels:[''], value:'', hint:'codexEffortNotListed' };
  }
  const levels = ['', ...apiLevels(profile, group?.efforts)];
  const value = settings.apiEffort || '';
  return { levels, value, hint: !levels.includes(value) ? 'codexEffortMissing'
    : group?.efforts?.length ? 'codexEffortDescription' : 'codexEffortAPIHint' };
}
