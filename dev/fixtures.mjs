export const PROJECT_ID = '0123456789abcdef01234567';
export const sources = {
  'main.tex': String.raw`\documentclass{article}
\usepackage{physics,amsmath}
\input{defs/extra}
\begin{document}
An ordinary formula: $x^2 + y^2$.
A package command: $\pdv{f}{x} + \qty(\frac{a}{b})$.
A package-only trace: $\Tr_{\delta=0}$.
A custom definition: $\RR^n \quad \vect{x}$.
Unclicked custom formula: $\cN=(1,0)$.
A standard wrapper: $\ensuremath{\operatorname{Spec}(R)} + \bR$.
A source-order check: $\choice$.
Competing native output probe: $\fixtureNativeOnly$.
Unknown input probe: $\fixtureBothFail$.
Labelled equality: $\mathcal R_N(z)\xlongequal{def}~:\prod_{i=1}^N(D+J_i(z))$.
Operator arguments: $\Tr' + \Tr{}' + \det[A]'$.
\end{document}`,
  'macros.sty': String.raw`\newcommand{\RR}{\ensuremath{\mathbb{R}}}
\RequirePackage{extarrows}
\newcommand{\cN}{\mathcal{N}}
\newcommand{\vect}[1]{\mathbf{#1}}
\newcommand{\bR}{\ensuremath{\mathbb{R}}}
\newcommand{\bfR}{\ensuremath{\mathbf{R}}}
\newcommand{\biR}{\ensuremath{\mathit{R}}}
\newcommand{\brD}{\mathrm{D}}
\newcommand{\brF}{\mathrm{F}}
\def\choice{B}
% Artificial long definitions: completion help must stay compact.
\renewcommand{\maketitle}{
\pagestyle{empty}\setcounter{page}{0}
\noindent{\large Synthetic title for completion layout testing}\par
\vspace{2em}\hrule\vspace{2em}
\begin{center}Synthetic author and affiliation\end{center}
\vspace{2em}\noindent Synthetic abstract used only by the local fixture.\par
\vspace{2em}\noindent Synthetic supporting text to exercise a long definition.\par
\vspace{2em}\noindent More synthetic text, with no user manuscript content.\par
\clearpage
}
\newcommand{\massiveword}{` + 'synthetic'.repeat(200) + String.raw`}`,
  'defs/extra.tex': String.raw`\DeclareMathOperator{\Spec}{Spec}\def\choice{A}`,
  'notes/unloaded.tex': String.raw`\newcommand{\UNLOADED}{\mathbb{Q}}`,
};
