// Exercise the actual ESM bundle. Vitest resolves MathJax's CommonJS defaults
// differently and cannot catch broken method calls or constructors here.
import assert from 'node:assert/strict';
import { renderFormula } from '../dist/renderer.js';

const project = {
  commands: [], macros: [], files: [], diagnostics: [],
  packages: ['extarrows', 'physics'].map(name => ({name, options: [], source: 'main.tex'})),
};
const render = tex => renderFormula(tex, project, true, { tolerant: true });
async function svg(tex) {
  const result = await render(tex);
  assert.deepEqual(result.diagnostics, [], tex);
  assert.ok(result.svg && !result.svg.includes('data-opt-missing'), tex);
  return result.svg;
}

const equation = await svg('\\mathcal R_N(z)\\xlongequal{def}~:\\prod_{i=1}^N(D+J_i(z))');
assert.match(equation, /data-mml-node="mover"/);
assert.match(equation, /data-c="3D"/);
assert.match(equation, /data-c="220F"/);
assert.doesNotMatch(await svg("\\Tr'"), /data-c="7B"/);
assert.match(await svg("\\Tr{}'"), /data-c="7B".*data-c="7D".*data-c="2032"/s);
assert.match((await render('x+\\Tr{')).svg, /data-c="1D465"/);
for (const matrix of ['\\imat{2}', '\\xmat{x}{2}{2}', '\\dmat{a,b}']) {
  assert.match(await svg('\\mqty(' + matrix + ')'), /data-mml-node="mtr"/);
}
const limited = await render('\\imat{400}');
assert.equal(limited.svg, '');
assert.equal(limited.fallbackText, undefined);
assert.match(limited.diagnostics.join(' '), /0–32/);
console.log('Bundled renderer passed equality, prime, matrix and limit checks.');
