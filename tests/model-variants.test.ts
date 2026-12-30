import { describe, expect, it } from 'vitest';
import { groupModelVariants } from '../src/settings/model-variants';

const model = (id: string, displayName = id) => ({ id, displayName });

describe('groupModelVariants', () => {
  it('separates advertised CLI effort variants and preserves each exact model ID', () => {
    const models = [
      model('sample-v2-high', 'Sample (High)'),
      model('orchestrator-blue', 'Orchestrator (Blue)'),
      model('sample-v2-xhigh', 'Sample (XHigh)'),
      model('sample-v2-medium', 'Sample (Medium)'),
      model('orchestrator', 'Orchestrator (Green)'),
      model('sample-v2-low', 'Sample (Low)'),
    ];
    const groups = groupModelVariants(models);
    expect(groups).toEqual([
      {
        id: 'sample-v2-medium', displayName: 'Sample',
        variants: ['low', 'medium', 'high', 'xhigh'].map(effort => ({ id: 'sample-v2-' + effort, effort })),
      },
      { ...models[1], variants: [] },
      { ...models[4], variants: [] },
    ]);
  });

  it('uses a matching label as evidence for a single variant but does not guess from one suffix', () => {
    const standalone = [model('single-max'), model('other', 'Other (High)'), model('third-high', 'Third (Low)'),
      model('fourth-high', 'Fourth'), model('high-speed'), model('high'), model('single-ultra', 'Single (Ultra)')];
    expect(groupModelVariants(standalone)).toEqual(standalone.map(item => ({ ...item, variants: [] })));
    expect(groupModelVariants([model('example-XHigh', 'Example (Extra High)')])).toEqual([
      { id: 'example-XHigh', displayName: 'Example', variants: [{ id: 'example-XHigh', effort: 'xhigh' }] },
    ]);
  });

  it('groups API IDs in strength order including the real base model, without duplicating entries', () => {
    const levels = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    const ids = levels.map(level => level ? 'vendor/A-v1-' + level : 'vendor/A-v1');
    const groups = groupModelVariants([...ids].reverse().concat(ids).map(id => model(id)));
    expect(groups).toEqual([{
      id: ids[0], displayName: ids[0], variants: levels.map((effort, i) => ({ id: ids[i], effort })),
    }]);
    expect(groupModelVariants([model('a-low'), model('a-high')])[0].id).toBe('a-high');
    expect(groupModelVariants([model('a-low'), model('a-xhigh')])[0].id).toBe('a-low');
  });

  it('keeps advertised effort controls and ambiguous mappings as separate models', () => {
    const raw = [{ ...model('a-high'), efforts: ['low', 'high'] }, model('a-low'),
      model('other-high'), model('other-HIGH'), model('other-low'), model('basic')];
    expect(groupModelVariants(raw)).toEqual(raw.map(item => ({ ...item, variants: [] })));
  });

  it('uses an unclaimed suffixed model as a base but never takes it from its own family', () => {
    const nested = [model('foo-low-low'), model('foo-low-medium'), model('foo-low')];
    const [only] = groupModelVariants(nested);
    expect(only.id).toBe('foo-low');
    expect(only.variants.map(v => v.effort)).toEqual(['', 'low', 'medium']);
    const [child, parent] = groupModelVariants([...nested, model('foo-high')]);
    expect(child.variants.map(v => v.id)).toEqual(['foo-low-low', 'foo-low-medium']);
    expect(parent.variants.map(v => v.id)).toEqual(['foo-low', 'foo-high']);
  });

  it('round-trips every ID once, including nested families and identical labels from distinct vendors', () => {
    const models = [model('group-high-low'), model('group-high-high'), model('group-low'), model('group-high'),
      model('first-low', 'Demo (Low)'), model('second-high', 'Demo (High)'), model('single')];
    for (const items of [models, [...models].reverse()]) {
      const groups = groupModelVariants(items);
      expect(groups).toHaveLength(5);
      const restored = groups.flatMap(group => group.variants.length ? group.variants.map(v => v.id) : [group.id]);
      expect(restored.sort()).toEqual(items.map(item => item.id).sort());
    }
  });
});
