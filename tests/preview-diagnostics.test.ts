// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { emptyIndex, type ProjectIndex } from '../src/core/types';
import { attachFormulaDiagnostics } from '../src/preview/diagnostics';
import { renderFormula } from '../src/preview/render';

async function previewBody(tex: string, preview: ProjectIndex, project = preview, locale: 'zh'|'en' = 'en') {
  const result = await renderFormula(tex, preview, false, { tolerant: true });
  const body = document.createElement('div');
  if (result.svg) body.append(new DOMParser().parseFromString(result.svg, 'image/svg+xml').documentElement);
  attachFormulaDiagnostics(body, result, preview, project, locale);
  return body;
}

describe('formula preview diagnostics', () => {
  it('explains each red command, including repeated names, without adding visible formula text', async () => {
    const body = await previewBody('\\pdv{x}{y}+\\unknown+\\pdv{f}{t}', emptyIndex());
    const titles = [...body.querySelectorAll('svg [data-opt-missing] > title')].map(title => title.textContent);
    expect(titles).toHaveLength(3);
    expect(titles[0]).toContain('physics');
    expect(titles[1]).toContain('\\unknown · Unrecognized');
    expect(titles[2]).toBe(titles[0]);
    expect(body.title).toContain('\\pdv');
    expect(body.querySelector('svg text')).toBeNull();
  });

  it('distinguishes disabled and unsupported definitions and treats paths as inert text', async () => {
    const source = 'definitions/<img src=x>.sty';
    const project = emptyIndex();
    project.macros.push({ name: 'foo', body: '', source, args: 0, raw: '', offset: 0, kind: 'newcommand', supported: false });
    const disabled = await previewBody('\\foo', emptyIndex(), project);
    expect(disabled.querySelector('title')?.textContent).toContain('The definition in ' + source + ' is inactive.');
    expect(disabled.querySelector('img')).toBeNull();
    const unsupported = await previewBody('\\foo', project, project, 'zh');
    expect(unsupported.querySelector('title')?.textContent).toContain('请尝试 TeX 预览');
    expect(unsupported.querySelector('img')).toBeNull();
  });

  it('distinguishes conflicting packages, disabled packages and incomplete syntax', async () => {
    const project = emptyIndex();
    for (const name of ['physics','siunitx']) project.packages.push({ name, source:'main.tex', options:[] });
    expect((await previewBody('\\qty{x}', project)).title).toContain('Both physics and siunitx');
    expect((await previewBody('\\pdv', emptyIndex(), project)).title).toContain('physics package is inactive');
    expect((await previewBody('x^', emptyIndex())).title).toContain('Incomplete superscript');
  });
});
