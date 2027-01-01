import type { Previews } from "#lib/images/preview.js";
import { renderFormula, renderText } from "./formula.js";

// One formula per TeX extension the module loads, plus its own macros and the
// text mode: an update of MathJax that changes any of them shows here. A
// command none of them uses escapes the check: a new extension or macro comes
// with its entry.
export default {
  // Base: fractions, roots, sums, integrals, Greek letters, accents.
  base: () =>
    renderFormula(
      String.raw`\hat{f}(\xi) = \int_{-\infty}^{+\infty} f(x)\, e^{-2i\pi x \xi}\, dx \quad \sqrt[3]{\frac{a+b}{\sum_{k=1}^{n} k^2}}`
    ),
  // AMS: aligned equations, cases, matrices, operators.
  ams: () =>
    renderFormula(
      String.raw`\begin{aligned} |x| &= \begin{cases} x & \text{si } x \geq 0 \\ -x & \text{sinon} \end{cases} \\ \det \begin{pmatrix} a & b \\ c & d \end{pmatrix} &= ad - bc \end{aligned}`
    ),
  // mhchem: equations and states.
  chemistry: () =>
    renderFormula(
      String.raw`\ce{2H2 + O2 -> 2H2O} \qquad \ce{CO2 + H2O <=> H2CO3} \qquad \ce{SO4^2- (aq)}`
    ),
  // cancel, color, boldsymbol, braket.
  annotations: () =>
    renderFormula(
      String.raw`\frac{\cancel{3}x}{\cancel{3}} = \textcolor{red}{x} \qquad \boldsymbol{\alpha} \cdot \mathbf{v} \qquad \braket{\psi | \hat{H} | \phi}`
    ),
  // mathtools and the module's paired delimiters.
  delimiters: () =>
    renderFormula(
      String.raw`\abs{x - y} \leq \norm{x} + \norm{y} \qquad \floor{\frac{n}{2}} + \ceil{\frac{n}{2}} = n \qquad \set{x \in \RR \given x^2 < 2}`
    ),
  // The module's own macros, and one defined with \newcommand.
  macros: () =>
    renderFormula(
      String.raw`\newcommand{\pr}[1]{\PP\left(#1\right)} \pr{A \union B} = \pr{A} + \pr{B} - \pr{A \sect B} \qquad \card{\range{1}{n}} = n \qquad \int_0^1 x \dd x \qquad \comp{A}`
    ),
  // Text mode: prose with inline and display math, a list, accents.
  text: () =>
    renderText(
      String.raw`Soit $f : \RR \to \RR$ dérivable. D'après le théorème des accroissements finis :
$$f(b) - f(a) = f'(c)(b - a)$$
\begin{itemize}
\item pour un $c \in ]a, b[$ ;
\item \textbf{donc} $f$ est croissante si $f' \geq 0$.
\end{itemize}`
    ),
  // The layout commands of the prose: paragraphs, new lines, \noindent.
  layout: () =>
    renderText(
      String.raw`Premier paragraphe.\par Second paragraphe,\newline à la ligne.\medskip
\noindent Troisième, après un espace.`
    ),
  // The dark theme.
  dark: () =>
    renderFormula(
      String.raw`e^{i\pi} + 1 = 0 \qquad \ce{H+ + OH- -> H2O}`,
      "dark"
    ),
} satisfies Previews;
