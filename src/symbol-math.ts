// Keep offsets and exact spelling for scanning, translation placeholders and display.
export type MathFragment = {start: number; end: number; latex: string; display: boolean};

export function delimitedMath(text: string): MathFragment[] {
  const result: MathFragment[] = [];
  const delimiters = /\\[()[\]]|\$\$?|\\[\s\S]/g;
  let open = '', start = 0;
  for (const match of text.matchAll(delimiters)) {
    const token = match[0];
    if (!open) {
      if (!['$', '$$', '\\(', '\\['].includes(token)) continue;
      open = token;
      start = match.index;
      continue;
    }
    const close = open === '\\(' ? '\\)' : open === '\\[' ? '\\]' : open;
    // Two adjacent inline spans can share a run of dollar signs.
    const adjacent = open === '$' && token === '$$';
    if (token !== close && !adjacent) continue;
    const latex = text.slice(start + open.length, match.index);
    // Two currency amounts such as "$10 and $20" are ordinary text.
    if (open === '$' && /^\d/.test(latex) && /\s$/.test(latex) && /\d/.test(text[match.index + 1] || '')) {
      start = match.index;
      continue;
    }
    if (latex.trim()) result.push({start, end: match.index + close.length, latex, display: open === '$$' || open === '\\['});
    open = adjacent ? '$' : '';
    if (adjacent) start = match.index + 1;
  }
  return result;
}

// Only infer unambiguous TeX atoms. Leave file names, prose, USD and identifiers intact.
function bareMath(text: string, offset: number): MathFragment[] {
  const result: MathFragment[] = [];
  const atom = /(?<![A-Za-z0-9_\\])(?:\\(?:boldsymbol|mathbf|mathrm|mathbb|mathcal|mathsf|mathscr|bm|hat|bar|vec|tilde|widehat|overline|sqrt|operatorname)\s*(?:\{(?:[^{}]|\{[^{}]*\})+\}|\\[a-zA-Z]+|[a-zA-Z])|\\(?:alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|muW|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega|infty)|[A-Za-z0-9](?=[_^]))(?:[_^](?:\{(?:[^{}]|\{[^{}]*\})+\}|\\[A-Za-z]+|[A-Za-z0-9*+-]))*(?![A-Za-z0-9_^])/g;
  for (const m of text.matchAll(atom)) {
    if (/\.\w/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 2))) continue;
    const start = offset + m.index;
    result.push({start, end: start + m[0].length, latex: m[0], display: false});
  }
  return result;
}

export function mathFragments(text: string): MathFragment[] {
  const result: MathFragment[] = [];
  let cursor = 0;
  for (const part of delimitedMath(text)) {
    result.push(...bareMath(text.slice(cursor, part.start), cursor), part);
    cursor = part.end;
  }
  result.push(...bareMath(text.slice(cursor), cursor));
  return result;
}

export function maskMath(text: string, parts = mathFragments(text)) {
  const formulas: string[] = [];
  let cursor = 0, masked = '';
  for (const {start, end} of parts) {
    masked += text.slice(cursor, start) + '⟦' + formulas.length + '⟧';
    formulas.push(text.slice(start, end));
    cursor = end;
  }
  masked += text.slice(cursor);
  const restore = (s: string) => s.replace(/⟦(\d+)⟧/g, (m, n) => formulas[Number(n)] ?? m);
  return {masked, formulas, restore};
}
