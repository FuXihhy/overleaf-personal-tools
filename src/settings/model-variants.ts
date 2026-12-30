import type { CodexModel } from '../codex/types';

export interface ModelGroup extends CodexModel {
  variants: { id: string; effort: string }[];
}

const order = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** Group advertised IDs only. Never construct a model ID from the selected effort. */
export function groupModelVariants(models: readonly CodexModel[]): ModelGroup[] {
  const unique = new Map<string, CodexModel>();
  const candidates = new Map<string, { name: string; labeled: boolean; variants: ModelGroup['variants'] }>();
  for (const model of models) {
    const { id, displayName } = model;
    if (unique.has(id)) continue;
    unique.set(id, model);
    // A model which already exposes its own effort parameter must keep it.
    if (model.efforts?.length) continue;
    const suffix = /^(.+)-([a-z]+)$/i.exec(id);
    if (!suffix) continue;
    const [, stem, level] = suffix;
    const effort = level.toLowerCase();
    if (!order.includes(effort)) continue;
    const label = /^(.+?)\s+\(([^()]+)\)$/.exec(displayName);
    if (label ? label[2].toLowerCase().replace(/^extra[ -]high$/, 'xhigh') !== effort : displayName !== id) continue;
    const name = label ? label[1] : stem;
    const family = candidates.get(stem) ?? { name, labeled: !!label, variants: [] };
    if (family.name !== name) continue;
    family.variants.push({ id, effort });
    candidates.set(stem, family);
  }

  // Bare API IDs like "model-max" are ambiguous without a sibling.
  const families = [...candidates].filter(([, { labeled, variants }]) =>
    (labeled || variants.length > 1) && new Set(variants.map(v => v.effort)).size === variants.length);
  // A nested family (e.g. model-high-low) must not claim an existing variant as its base.
  const suffixed = new Set(families.flatMap(([, family]) => family.variants.map(v => v.id)));
  const byId = new Map<string, ModelGroup>();
  for (const [stem, { name, variants }] of families) {
    const base = unique.get(stem);
    if (base && base.displayName === name && !base.efforts?.length && !suffixed.has(stem)) {
      variants.push({ id: stem, effort: '' });
    }
    variants.sort((a, b) => order.indexOf(a.effort) - order.indexOf(b.effort));
    const preferred = variants.find(v => v.effort === '') ?? variants.find(v => v.effort === 'medium')
      ?? variants.find(v => v.effort === 'high') ?? variants[0];
    const group = { id: preferred.id, displayName: name, variants };
    for (const choice of variants) byId.set(choice.id, group);
  }

  // Preserve catalogue ordering at each family's first occurrence.
  const result = new Set<ModelGroup>();
  for (const model of unique.values()) {
    result.add(byId.get(model.id) ?? { ...model, variants: [] });
  }
  return [...result];
}
