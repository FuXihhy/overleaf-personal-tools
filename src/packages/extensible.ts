// The LaTeX providers overlap but are not interchangeable. Share the supported
// symbols between the completion catalog, Visual routing and MathJax mappings.
export const extensibleRelations = {
  extarrows: {
    xlongequal: '=',
    xlongleftarrow: '←', xlongrightarrow: '→', xlongleftrightarrow: '↔',
    xLongleftarrow: '⇐', xLongrightarrow: '⇒', xLongleftrightarrow: '⇔',
    xleftrightarrow: '↔', xLeftrightarrow: '⇔',
  },
  extpfeil: {
    xlongequal: '=', xtwoheadrightarrow: '↠', xtwoheadleftarrow: '↞', xmapsto: '↦',
  },
} as const;
