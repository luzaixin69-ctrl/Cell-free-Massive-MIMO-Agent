import {existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, extname, join, relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {FileWorkspace, inside, safePath, sensitive} from './files.ts';
import {LocalResearchDb} from './local-db.ts';
import {stripCommentsExact} from './acronyms.ts';
import {delimitedMath, maskMath, mathFragments} from '../src/symbol-math.ts';
import {cacheKey, localChinese, parseTranslations, translated, translationBatch, type TranslationCache} from './symbol-translation.ts';
import {estimateTokenCount, type KnowledgeModelRunner} from './knowledge.ts';

export type SymbolCategory = 'scalar' | 'vector' | 'matrix' | 'set' | 'operator' | 'macro' | 'other';
export type SymbolSource = 'table' | 'prose' | 'macro' | 'manual';

export type SymbolLocation = {
  file: string;
  line: number;
  snippet: string;
  meaning?: string;
  meaningZh?: string;
  rawSymbol?: string;
};

export type MathSymbolItem = {
  id: string;
  symbol: string;
  canonicalKey: string;
  meaning: string;
  meaningZh?: string;
  zhSource?: 'original' | 'manual' | 'model' | 'local';
  dimension?: string;
  category: SymbolCategory;
  source: SymbolSource;
  confirmed: boolean;
  occurrences: number;
  firstFile?: string;
  firstLine?: number;
  definitions: SymbolLocation[];
  references: SymbolLocation[];
  updatedAt: string;
};

export type SymbolConflictKind = 'homonym' | 'style_mix';

export type SymbolConflict = {
  id: string;
  kind: SymbolConflictKind;
  severity: 'warning' | 'error';
  baseSymbol: string;
  title: string;
  detail: string;
  variants: string[];
  locations: SymbolLocation[];
};

export type UnitIssueFamily = 'power-db' | 'frequency' | 'rate-unit' | 'linear-power';

export type UnitIssueLocation = {
  file: string;
  line: number;
  unit: string;
  snippet: string;
};

export type UnitIssue = {
  id: string;
  family: UnitIssueFamily;
  severity: 'warning' | 'info';
  title: string;
  detail: string;
  variants: string[];
  locations: UnitIssueLocation[];
};

export type ProjectSymbolsReport = {
  projectId: string;
  projectRoot: string;
  mainTex?: string;
  scannedFiles: string[];
  symbols: MathSymbolItem[];
  conflicts: SymbolConflict[];
  unitIssues: UnitIssue[];
  injectIntoAgent: boolean;
  estimatedInjectTokens: number;
  translation: {missing: number; batchSize: number; estimatedInputTokens: number};
  summary: {
    totalSymbols: number;
    confirmedSymbols: number;
    tableSymbols: number;
    conflictCount: number;
    unitIssueCount: number;
  };
  scannedAt?: string;
  updatedAt?: string;
};

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'data',
  'tools',
  '__pycache__',
  'research-agent-web',
  'git-checkout',
]);

const MATH_ENV_RE =
  /\\begin\{(equation|align|alignat|gather|multline|IEEEeqnarray|eqnarray|subequations)\*?\}([\s\S]*?)\\end\{\1\*?\}/g;

const IGNORED_BASE_WORDS = new Set([
  'sin', 'cos', 'tan', 'log', 'ln', 'exp', 'max', 'min', 'arg', 'sup', 'inf', 'lim',
  'det', 'tr', 'diag', 'blkdiag', 'vec', 'rank', 'span', 'Re', 'Im', 'Pr', 'st', 'for',
  'and', 'or', 'if', 'else', 'where', 'with', 'in', 'to', 'of', 'the', 'subject', 'mathrm',
  'text', 'textbf', 'textit', 'mathbf', 'boldsymbol', 'bm', 'mathcal', 'mathbb', 'mathscr',
  'left', 'right', 'bigl', 'bigr', 'Bigl', 'Bigr', 'cdot', 'cdots', 'ldots', 'dots',
  'sum', 'prod', 'int', 'frac', 'sqrt', 'quad', 'qquad', 'nonumber', 'label', 'eqref',
  'ref', 'cite', 'forall', 'exists', 'approx', 'equiv', 'propto', 'infty', 'partial',
  'nabla', 'times', 'otimes', 'oplus', 'circ', 'star', 'dagger', 'sim', 'succeq', 'preceq',
  'le', 'ge', 'leq', 'geq', 'ne', 'neq', 'pm', 'mp', 'to', 'mapsto', 'rightarrow', 'leftarrow',
  'mathrm', 'rm', 'sf', 'tt', 'it', 'bf', 'cal', 'scr', 'hat', 'tilde', 'bar', 'vec', 'dot',
  'overline', 'underline', 'widehat', 'widetilde', 'substack', 'displaystyle', 'textstyle',
]);

function discoverTexFiles(projectRoot: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 8 || found.length >= 200) return;
    let entries;
    try {
      entries = readdirSync(dir, {withFileTypes: true});
    } catch {
      return;
    }
    for (const d of entries) {
      if (d.isSymbolicLink() || sensitive(d.name)) continue;
      if (d.isDirectory()) {
        if (SKIP_DIRS.has(d.name)) continue;
        walk(join(dir, d.name), depth + 1);
      } else if (d.isFile() && extname(d.name).toLowerCase() === '.tex') {
        const full = join(dir, d.name);
        if (inside(projectRoot, full)) {
          found.push(relative(projectRoot, full).replaceAll('\\', '/'));
        }
      }
    }
  };
  walk(projectRoot, 0);
  return found.sort();
}

function chooseMainTex(projectRoot: string, texFiles: string[], requested?: string): string {
  if (requested) {
    const normalized = requested.replaceAll('\\', '/').replace(/^\.\//, '');
    safePath(projectRoot, normalized);
    return normalized;
  }
  if (texFiles.length === 0) {
    throw Error('当前项目中未找到 .tex 文件。');
  }
  const scored = texFiles.map((rel) => {
    let score = 0;
    try {
      const content = readFileSync(safePath(projectRoot, rel), 'utf8');
      if (/\\documentclass\b/.test(content)) score += 10;
      if (/\\begin\{document\}/.test(content)) score += 5;
      if (!rel.includes('/')) score += 4;
      if (/^main/i.test(rel)) score += 3;
    } catch {
      // ignore
    }
    return {rel, score};
  });
  scored.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel));
  return scored[0].rel;
}

function resolveIncludePath(projectRoot: string, currentRel: string, targetRaw: string): string | null {
  const cleaned = targetRaw.trim().replaceAll('\\', '/');
  if (!cleaned || cleaned.includes('..') || cleaned.startsWith('/')) return null;
  const baseDir = dirname(currentRel);
  const withExt = extname(cleaned) ? [cleaned] : [`${cleaned}.tex`, cleaned];
  const candidates: string[] = [];
  for (const name of withExt) {
    if (baseDir && baseDir !== '.') {
      candidates.push(`${baseDir}/${name}`.replace(/\/+/g, '/'));
    }
    candidates.push(name);
  }
  for (const rel of candidates) {
    try {
      const abs = safePath(projectRoot, rel);
      if (existsSync(abs) && lstatSync(abs).isFile()) {
        return relative(projectRoot, abs).replaceAll('\\', '/');
      }
    } catch {
      // ignore outside root or symlink
    }
  }
  return null;
}

export function loadProjectTexFiles(
  projectRoot: string,
  requestedMainTex?: string,
): {mainTex: string; files: Array<{rel: string; raw: string; cleaned: string; lines: string[]}>} {
  const allTex = discoverTexFiles(projectRoot);
  const mainTex = chooseMainTex(projectRoot, allTex, requestedMainTex);
  const ordered: string[] = [];
  const visited = new Set<string>();
  const cache = new Map<string, {raw: string; cleaned: string; lines: string[]}>();

  const loadOne = (rel: string) => {
    if (cache.has(rel)) return cache.get(rel)!;
    const raw = readFileSync(safePath(projectRoot, rel), 'utf8');
    const cleaned = stripCommentsExact(raw);
    const entry = {raw, cleaned, lines: raw.split('\n')};
    cache.set(rel, entry);
    return entry;
  };

  const walkIncludes = (rel: string, stack: Set<string>) => {
    if (visited.has(rel)) return;
    visited.add(rel);
    ordered.push(rel);
    const entry = loadOne(rel);
    const includeRe = /\\(?:input|include)\s*\{([^}]+)\}/g;
    let m: RegExpExecArray | null;
    while ((m = includeRe.exec(entry.cleaned)) !== null) {
      const resolved = resolveIncludePath(projectRoot, rel, m[1]);
      if (resolved && !stack.has(resolved)) {
        stack.add(resolved);
        walkIncludes(resolved, stack);
        stack.delete(resolved);
      }
    }
  };

  walkIncludes(mainTex, new Set([mainTex]));
  for (const rel of allTex) {
    if (!visited.has(rel)) {
      visited.add(rel);
      loadOne(rel);
      ordered.push(rel);
    }
  }

  return {
    mainTex,
    files: ordered.map((rel) => ({rel, ...cache.get(rel)!})),
  };
}

function lineAtOffset(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

function lineSnippet(lines: string[], line: number): string {
  return (lines[line - 1] || '').trim().slice(0, 220);
}

/**
 * Normalizes a LaTeX math symbol for comparison & KaTeX display.
 */
export function normalizeSymbolLatex(raw: string): string {
  let s = raw.trim();
  const [part] = delimitedMath(s);
  if (part?.start === 0 && part.end === s.length) s = part.latex.trim();
  // Strip outer braces if redundant
  while (s.startsWith('{') && s.endsWith('}') && isBalancedBraces(s.slice(1, -1))) {
    s = s.slice(1, -1).trim();
  }
  // Remove trailing punctuation or spacing commands
  s = s.replace(/[,.;:\s]+$/, '').trim();
  // Normalize `\boldsymbol X` -> `\boldsymbol{X}`, `\mathbf h` -> `\mathbf{h}`, `\mathcal X` -> `\mathcal{X}`
  s = s.replace(
    /\\(boldsymbol|mathbf|bm|mathcal|mathbb|mathscr|mathrm|hat|tilde|bar|vec)\s+([A-Za-z]|\\[A-Za-z]+)/g,
    '\\$1{$2}',
  );
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function isBalancedBraces(s: string): boolean {
  let d = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') {
      i++;
      continue;
    }
    if (s[i] === '{') d++;
    else if (s[i] === '}') {
      d--;
      if (d < 0) return false;
    }
  }
  return d === 0;
}

export function canonicalSymbolKey(sym: string): string {
  const norm = normalizeSymbolLatex(sym);
  return norm
    .replace(/\\(?:boldsymbol|bm)\{([^}]+)\}/g, '\\mathbf{$1}')
    .replace(/\s+/g, '');
}

type StyleInfo = {
  base: string;
  style: 'scalar' | 'mathbf' | 'boldsymbol' | 'bm' | 'mathcal' | 'mathbb' | 'macro' | 'other';
  category: SymbolCategory;
};

export function analyzeSymbolStyle(sym: string): StyleInfo {
  const norm = normalizeSymbolLatex(sym);
  const stripSubSup = norm.replace(/(_(?:\{[^}]*\}|[A-Za-z0-9])|\^(?:\{[^}]*\}|[A-Za-z0-9]))+$/g, '').trim();

  if (/^\\(newcommand|renewcommand|DeclareMathOperator)/.test(norm)) {
    return {base: norm, style: 'macro', category: 'macro'};
  }

  let m = /^\\(mathbf|boldsymbol|bm|mathcal|mathbb|mathscr)\{([^}]+)\}/.exec(stripSubSup);
  if (m) {
    const cmd = m[1];
    const inner = m[2].replace(/\\(?:hat|tilde|bar|vec)\{([^}]+)\}/g, '$1').trim();
    const base = inner.replace(/[^A-Za-z\\]/g, '') || inner;
    if (cmd === 'mathcal' || cmd === 'mathscr' || cmd === 'mathbb') {
      return {base, style: cmd === 'mathbb' ? 'mathbb' : 'mathcal', category: 'set'};
    }
    const isUpper = /^[A-Z]$/.test(base) || /^\\(?:Phi|Psi|Theta|Omega|Lambda|Gamma|Delta|Sigma|Upsilon|Xi|Pi)$/.test(base);
    return {
      base,
      style: cmd as 'mathbf' | 'boldsymbol' | 'bm',
      category: isUpper ? 'matrix' : 'vector',
    };
  }

  // Check accented bold e.g. \hat{\mathbf{h}}
  m = /^\\(?:hat|tilde|bar|vec)\{\\(mathbf|boldsymbol|bm)\{([^}]+)\}\}/.exec(stripSubSup);
  if (m) {
    const cmd = m[1] as 'mathbf' | 'boldsymbol' | 'bm';
    const base = m[2].trim();
    const isUpper = /^[A-Z]$/.test(base);
    return {base, style: cmd, category: isUpper ? 'matrix' : 'vector'};
  }

  // Plain Greek or Latin scalar
  m = /^(?:\\(?:hat|tilde|bar|vec)\{)?(\\[A-Za-z]+|[A-Za-z])\}?$/.exec(stripSubSup);
  if (m) {
    const base = m[1];
    if (base.startsWith('\\') && IGNORED_BASE_WORDS.has(base.slice(1))) {
      return {base, style: 'other', category: 'operator'};
    }
    return {base, style: 'scalar', category: 'scalar'};
  }

  return {base: stripSubSup.slice(0, 24), style: 'other', category: 'other'};
}

/**
 * Splits a comma-separated math list like `M,N,K,R` or `\boldsymbol X,\mathcal X`
 * while respecting brace depth `{...}` and parenthesized tuples.
 */
function splitTopLevelCommas(expr: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '\\') {
      cur += ch + (expr[i + 1] || '');
      i++;
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}' && braceDepth > 0) braceDepth--;
    else if (ch === '(' || ch === '[') parenDepth++;
    else if ((ch === ')' || ch === ']') && parenDepth > 0) parenDepth--;
    else if (ch === ',' && braceDepth === 0 && parenDepth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/**
 * Extracts clean symbol + optional dimension from an inline math expression such as:
 * `\boldsymbol d_{mk}\in\mathbb C^{1\times N}` -> symbol `\boldsymbol{d}_{mk}`, dim `\in \mathbb{C}^{1\times N}`
 * `P_k = S_k + I_k` -> symbol `P_k`
 * `e_r \in [0,1]` -> symbol `e_r`, dim `\in [0,1]`
 */
function splitSymbolAndDimension(rawMath: string): {symbol: string; dimension?: string} | null {
  let expr = rawMath.trim().replace(/^\$+|\$+$/g, '').trim();
  if (!expr || expr.length > 140) return null;

  let dimension: string | undefined;

  // Handle membership / distribution / inequality annotations like `\in \mathbb{C}^{...}`, `\sim \mathcal{CN}(...)`, `> 0`
  const relMatch = /^(.+?)\s*(\\in\b|\\sim\b|\\subseteq\b|\\subset\b|>|<|\\geq?\b|\\leq?\b|\\succeq\b)(.+)$/.exec(expr);
  if (relMatch && isBalancedBraces(relMatch[1]) && isBalancedBraces(relMatch[3])) {
    expr = relMatch[1].trim();
    dimension = `${relMatch[2]} ${relMatch[3].trim()}`.replace(/\s+/g, ' ');
  }

  // Handle definition equation like `P_k = S_k + I_k` or `\boldsymbol X = \{\boldsymbol x_m\}`
  const eqIdx = expr.indexOf('=');
  if (eqIdx > 0 && isBalancedBraces(expr.slice(0, eqIdx))) {
    const lhs = expr.slice(0, eqIdx).trim();
    const rhs = expr.slice(eqIdx + 1).trim();
    if (lhs.length > 0 && lhs.length <= 42) {
      expr = lhs;
      if (!dimension && rhs.length <= 60 && /\\mathbb|\\mathcal|\[|\]/.test(rhs)) {
        dimension = `= ${rhs}`;
      }
    }
  }

  // Strip function arguments like `f_k(p)` or `\boldsymbol a_m(u; \boldsymbol x_m)`? Keep short `f_k(\cdot)` or strip args for key
  expr = expr.replace(/\^H\b|\^T\b|\^\{\\mathsf\{[HT]\}\}/g, '').trim();
  const sym = normalizeSymbolLatex(expr);
  if (!isPlausibleMathSymbol(sym)) return null;
  return {symbol: sym, dimension};
}

function isPlausibleMathSymbol(sym: string): boolean {
  if (!sym || sym.length > 48 || !isBalancedBraces(sym)) return false;
  if (/^\d+(\.\d+)?$/.test(sym)) return false;
  if (/[=<>+]|\\sum|\\prod|\\int|\\frac|\\begin|\\end|\\cite|\\ref|\\eqref/.test(sym)) return false;
  // Must contain at least one letter or Greek command
  if (!/[A-Za-z]/.test(sym)) return false;
  const bare = sym.replace(/^\\/, '').trim();
  if (IGNORED_BASE_WORDS.has(bare)) return false;
  // Reject pure multi-letter plain English words like "where" or "and" without braces/subscripts
  if (/^[a-zA-Z]{4,}$/.test(sym)) return false;
  return true;
}

function cleanMeaningText(raw: string): string {
  const {masked, restore} = maskMath(raw);
  let s = masked
    .replace(/\\(?:cite|citep|citet|ref|eqref|pageref)\s*(?:\[[^\]]*\])?\{[^}]*\}/g, '')
    .replace(/\\(?:textit|textbf|emph|textrm)\{([^}]*)\}/g, '$1')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(/^[:;,.\-–—\s]+/, '').replace(/[,;:\s]+$/, '').trim();
  return restore(s);
}

/**
 * Distribute comma/and-separated table description across multiple symbols when counts match cleanly.
 */
function distributeTableDescription(symbols: string[], desc: string): string[] {
  const {masked: clean, restore} = maskMath(cleanMeaningText(desc));
  if (symbols.length <= 1) return [restore(clean)];

  // Try splitting e.g. "APs, antennas per AP, users, and surface elements" -> 4 items
  // or "Direct and AP--surface channels" -> 2 items
  let parts: string[] = [];
  if (clean.includes(',')) {
    const rawParts = clean
      .split(/,\s*(?:and\s+)?|\s+and\s+(?=[^,]*$)/i)
      .map((p) => p.trim())
      .filter(Boolean);
    if (rawParts.length === symbols.length) {
      parts = rawParts;
    }
  } else if (symbols.length === 2 && /\s+and\s+/i.test(clean)) {
    const rawParts = clean.split(/\s+and\s+/i).map((p) => p.trim()).filter(Boolean);
    if (rawParts.length === 2 && rawParts[0].length >= 3 && rawParts[1].length >= 3) {
      parts = rawParts;
    }
  }

  if (parts.length === symbols.length) {
    return parts.map(restore);
  }
  return symbols.map(() => restore(clean));
}

type RawCandidate = {
  symbol: string;
  meaning: string;
  dimension?: string;
  source: SymbolSource;
  file: string;
  line: number;
  snippet: string;
};

function extractFromNotationTables(
  file: string,
  cleaned: string,
  lines: string[],
): RawCandidate[] {
  const results: RawCandidate[] = [];
  const tabularRe = /\\begin\{tabularx?\}(?:\[[^\]]*\])?(?:\{[^}]*\})?\{[^}]*\}([\s\S]*?)\\end\{tabularx?\}/g;
  let tm: RegExpExecArray | null;

  while ((tm = tabularRe.exec(cleaned)) !== null) {
    const body = tm[1];
    const bodyStartOffset = tm.index + tm[0].indexOf(body);
    // Check surrounding context (caption or header row) to see if this is a notation/symbol/parameter table
    const contextBefore = cleaned.slice(Math.max(0, tm.index - 400), tm.index);
    const hasNotationCue =
      /notation|symbol|variable|parameter|符号|参数|变量/i.test(contextBefore) ||
      /symbol\s*&|notation\s*&|符号\s*&|变量\s*&/i.test(body.slice(0, 260));

    // Split by `\\` tracking offset
    let cursor = 0;
    const rows: Array<{text: string; offset: number}> = [];
    const parts = body.split(/\\\\(?:\s*\[[^\]]*\])?/);
    for (const part of parts) {
      const idx = body.indexOf(part, cursor);
      rows.push({text: part, offset: bodyStartOffset + (idx >= 0 ? idx : cursor)});
      cursor = (idx >= 0 ? idx : cursor) + part.length + 2;
    }

    const rowCandidates: RawCandidate[] = [];
    let dimColumn = -1;
    for (const row of rows) {
      const stripped = row.text
        .replace(/\\(?:toprule|midrule|bottomrule|hline|cline\{[^}]*\}|hhline\{[^}]*\}|addlinespace)(?:\[[^\]]*\])?/g, '')
        .trim();
      if (!stripped || !stripped.includes('&')) continue;
      // Split by unescaped `&`
      const cols = stripped.split(/(?<!\\)&/).map((c) => c.trim());
      if (cols.length < 2) continue;

      const col0 = cols[0];
      const col1 = cols[1];
      if (!col0 || !col1) continue;
      if (/^(?:\\textbf\{)?(?:symbol|notation|variable|parameter|reference|符号|参数)/i.test(col0)) {
        dimColumn = cols.findIndex(col => /dimension|size|domain|range|维度|取值/i.test(col));
        continue;
      }

      const mathSegments = delimitedMath(col0).map(part => part.latex.trim());
      if (!mathSegments.length && hasNotationCue && mathFragments(col0).some(p => p.start === 0 && p.end === col0.length)) {
        mathSegments.push(col0);
      }

      const expandedSymbols: Array<{symbol: string; dimension?: string}> = [];
      for (const seg of mathSegments) {
        for (const piece of splitTopLevelCommas(seg)) {
          const parsed = splitSymbolAndDimension(piece);
          if (parsed) expandedSymbols.push(parsed);
        }
      }
      if (expandedSymbols.length === 0) continue;

      const meanings = distributeTableDescription(
        expandedSymbols.map((x) => x.symbol),
        dimColumn === 1 ? cols[2] || '' : col1,
      );
      const line = lineAtOffset(cleaned, row.offset + Math.max(0, row.text.indexOf(col0)));
      for (let k = 0; k < expandedSymbols.length; k++) {
        if (!meanings[k]) continue;
        rowCandidates.push({
          symbol: expandedSymbols[k].symbol,
          dimension: expandedSymbols[k].dimension || cols[dimColumn] || undefined,
          meaning: meanings[k],
          source: 'table',
          file,
          line,
          snippet: lineSnippet(lines, line),
        });
      }
    }

    if (hasNotationCue || rowCandidates.length >= 3) {
      results.push(...rowCandidates);
    }
  }

  return results;
}

function extractFromProse(
  file: string,
  cleaned: string,
  lines: string[],
): RawCandidate[] {
  const results: RawCandidate[] = [];

  // Protect decimal points, commas and TeX groups inside formulas from prose rules.
  // Offsets in the masked text still have the original line numbers.
  const parts = mathFragments(cleaned);
  let cursor = 0;
  const source = cleaned;
  cleaned = parts.map(({start, end}, i) => {
    const part = source.slice(cursor, start) + '$' + i + '$' + (source.slice(start, end).match(/\n/g) || []).join('');
    cursor = end;
    return part;
  }).join('') + source.slice(cursor);
  const latex = (id: string) => parts[Number(id)]?.latex ?? '';
  const restore = (s: string) => s.replace(/\$(\d+)\$/g, (m, i) => {
    const part = parts[Number(i)];
    return part ? source.slice(part.start, part.end) : m;
  });

  // Standard English and Chinese prose definitions:
  // "where $X$ denotes/is/represents ...", "let $X$ be/denote ...", ", and $X$ is ..."
  const patterns: RegExp[] = [
    /(?:\bwhere\b|\blet\b|\bhere\b|,\s*(?:and\s+)?)\s*\$(\d+)\$\s+(?:denotes?|represents?|is|are|indicates?|collects?|gives?|stands?\s+for|controls?|selects?|models?|quantifies?|measures?|specifies?|be)\s+(?:the\s+|a\s+|an\s+)?([^.;\n]{3,600})/gi,
    /(?:\bdefine\b|\bdenote\b)\s+\$(\d+)\$\s+(?:as|to\s+be)\s+(?:the\s+|a\s+|an\s+)?([^.;\n]{3,600})/gi,
    /(?:其中|令|记|设|这里)\s*\$(\d+)\$\s*(?:表示|代表|为|是|指|定义为)\s*([^。；;\n]{2,120})/g,
  ];

  // Symbol in group 1, meaning in group 2.
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(cleaned)) !== null) {
      const rawMath = latex(m[1]);
      let rawDesc = m[2];
      // Stop description before the next `, $...$ is/denotes` clause
      const nextClause = /,\s*(?:and\s+)?\$[^$\n]+\$\s+(?:denotes?|represents?|is|are|indicates?|controls?|selects?)/i.exec(
        rawDesc,
      );
      if (nextClause && nextClause.index > 3) {
        re.lastIndex -= rawDesc.length - nextClause.index;
        rawDesc = rawDesc.slice(0, nextClause.index);
      }
      const meaning = cleanMeaningText(restore(rawDesc));
      if (meaning.length < 2) continue;

      const pieces = splitTopLevelCommas(rawMath);
      const line = lineAtOffset(cleaned, m.index + m[0].indexOf('$'));
      const parsedList = pieces.map(splitSymbolAndDimension).filter((x): x is NonNullable<typeof x> => Boolean(x));
      const meanings = distributeTableDescription(
        parsedList.map((x) => x.symbol),
        meaning,
      );
      for (let i = 0; i < parsedList.length; i++) {
        results.push({
          symbol: parsedList[i].symbol,
          dimension: parsedList[i].dimension,
          meaning: meanings[i],
          source: 'prose',
          file,
          line,
          snippet: lineSnippet(lines, line),
        });
      }
    }
  }

  // "The direct channel row $\boldsymbol d_{mk}\in\mathbb C^{1\times N}$" or "the antenna placement $\boldsymbol X=...$ contains..."
  const nounBeforeMathRe =
    /\b(?:the|a|an)\s+([a-zA-Z][a-zA-Z0-9\-\s]{3,52}?)\s+\$(\d+)\$(?=\s*(?:is|are|where\b|denotes?|contains?|has|have|satisfies?|obeys?|with|and\b|,|\.))/gi;
  let nm: RegExpExecArray | null;
  while ((nm = nounBeforeMathRe.exec(cleaned)) !== null) {
    const noun = cleanMeaningText(nm[1]);
    if (noun.split(/\s+/).length > 7 || /\b(?:of|at|for|by|and|from|is|are|uses|gives|receives|solve)$/i.test(noun)) continue;
    if (/\b(?:of|for|at|by|from)\s+(?:ap|user|user group|element|incident path)$/i.test(noun)) continue;
    if (/^(?:case|fact|following|figure|table|section|equation|problem|result|number of|set of)$/i.test(noun)) {
      continue;
    }
    const parsed = splitSymbolAndDimension(latex(nm[2]));
    if (!parsed) continue;
    const line = lineAtOffset(cleaned, nm.index + nm[0].indexOf('$'));
    results.push({
      symbol: parsed.symbol,
      dimension: parsed.dimension,
      meaning: noun,
      source: 'prose',
      file,
      line,
      snippet: lineSnippet(lines, line),
    });
  }

  // Also capture explicit "where $A$ and $B$ are ..."
  const pairWhereRe =
    /\bwhere\s+\$(\d+)\$\s+and\s+\$(\d+)\$\s+(?:are|denote|represent)\s+(?:the\s+)?([^.;\n]{4,140})/gi;
  let pm: RegExpExecArray | null;
  while ((pm = pairWhereRe.exec(cleaned)) !== null) {
    const p1 = splitSymbolAndDimension(latex(pm[1]));
    const p2 = splitSymbolAndDimension(latex(pm[2]));
    const desc = cleanMeaningText(restore(pm[3]));
    if (!desc) continue;
    const line = lineAtOffset(cleaned, pm.index);
    if (p1) {
      results.push({
        symbol: p1.symbol,
        dimension: p1.dimension,
        meaning: desc,
        source: 'prose',
        file,
        line,
        snippet: lineSnippet(lines, line),
      });
    }
    if (p2) {
      results.push({
        symbol: p2.symbol,
        dimension: p2.dimension,
        meaning: desc,
        source: 'prose',
        file,
        line,
        snippet: lineSnippet(lines, line),
      });
    }
  }

  return results;
}

function extractMacros(file: string, cleaned: string, lines: string[]): RawCandidate[] {
  const results: RawCandidate[] = [];
  const macroRe =
    /\\(newcommand|renewcommand|providecommand)\s*\{?(\\[A-Za-z@]+)\}?\s*(?:\[\d+\])?\s*(?:\[[^\]]*\])?\s*\{((?:[^{}\n]|\{(?:[^{}\n]|\{[^{}\n]*\})*\}){1,120})\}/g;
  let m: RegExpExecArray | null;
  while ((m = macroRe.exec(cleaned)) !== null) {
    const macroName = m[2];
    const body = m[3].trim();
    if (/^\\(?:BibTeX|arraystretch|tabcolsep)$/.test(macroName)) continue;
    const line = lineAtOffset(cleaned, m.index);
    results.push({
      symbol: macroName,
      meaning: `自定义 LaTeX 宏：${body}`,
      source: 'macro',
      file,
      line,
      snippet: lineSnippet(lines, line),
    });
  }

  const opRe = /\\DeclareMathOperator\*?\s*\{(\\[A-Za-z@]+)\}\s*\{([^}]{1,80})\}/g;
  while ((m = opRe.exec(cleaned)) !== null) {
    const line = lineAtOffset(cleaned, m.index);
    results.push({
      symbol: m[1],
      meaning: `数学算子：${m[2].trim()}`,
      source: 'macro',
      file,
      line,
      snippet: lineSnippet(lines, line),
    });
  }

  return results;
}

type MathSpan = {
  file: string;
  line: number;
  content: string;
  snippet: string;
};

function extractAllMathSpans(file: string, cleaned: string, lines: string[]): MathSpan[] {
  const spans: MathSpan[] = [];

  // Display environments
  const envRe = new RegExp(MATH_ENV_RE.source, 'g');
  const environments: {start: number; end: number}[] = [];
  let m: RegExpExecArray | null;
  while ((m = envRe.exec(cleaned)) !== null) {
    environments.push({start: m.index, end: envRe.lastIndex});
    const startLine = lineAtOffset(cleaned, m.index);
    const bodyLines = m[2].split('\n');
    for (let i = 0; i < bodyLines.length; i++) {
      const txt = bodyLines[i].trim();
      if (!txt) continue;
      const ln = startLine + i;
      spans.push({file, line: ln, content: txt, snippet: lineSnippet(lines, ln)});
    }
  }

  let envIndex = 0;
  for (const {start, latex} of mathFragments(cleaned)) {
    while (envIndex < environments.length && environments[envIndex].end <= start) envIndex++;
    if (environments[envIndex]?.start <= start) continue;
    const line = lineAtOffset(cleaned, start);
    spans.push({file, line, content: latex.trim(), snippet: lineSnippet(lines, line)});
  }

  return spans;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSymbolMatchRegex(sym: string): RegExp {
  const norm = normalizeSymbolLatex(sym);
  // Allow both `\mathbf{h}` and `\boldsymbol{h}` / `\boldsymbol h` matching the exact style of this symbol
  let pattern = escapeRegExp(norm);
  // Allow optional space/braces around single-token commands like `\boldsymbol{X}` matching `\boldsymbol X`
  pattern = pattern.replace(
    /\\\\(boldsymbol|mathbf|bm|mathcal|mathbb|mathscr|mathrm)\\\{([A-Za-z]|\\\\[A-Za-z]+)\\\}/g,
    '\\\\$1(?:\\s*\\{$2\\}|\\s+$2)',
  );
  // Word boundary guard when symbol starts/ends with ASCII letter
  const prefix = /^[A-Za-z]/.test(norm) ? '(?<![A-Za-z\\\\])' : '';
  const suffix = /[A-Za-z0-9]$/.test(norm) ? '(?![A-Za-z0-9])' : '';
  return new RegExp(`${prefix}${pattern}${suffix}`, 'g');
}

function meaningWords(meaning: string): Set<string> {
  const stop = new Set([
    'the', 'a', 'an', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'with', 'and', 'or', 'is', 'are',
    'be', 'that', 'this', 'its', 'their', 'each', 'all', 'per', 'from', 'as', 'between',
    '的', '与', '和', '中', '为', '是', '各', '其',
  ]);
  const tokens = meaning
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w));
  return new Set(tokens);
}

function meaningsLookConflicting(m1: string, m2: string): boolean {
  const w1 = meaningWords(m1);
  const w2 = meaningWords(m2);
  if (w1.size < 2 || w2.size < 2) return false;
  let inter = 0;
  for (const w of w1) {
    if (w2.has(w)) inter++;
  }
  const union = w1.size + w2.size - inter;
  const jaccard = union > 0 ? inter / union : 0;
  if (jaccard >= 0.25) return false;
  // Also check substring containment
  const n1 = m1.toLowerCase().trim();
  const n2 = m2.toLowerCase().trim();
  if (n1.includes(n2) || n2.includes(n1)) return false;
  return true;
}

function detectConflicts(
  items: MathSymbolItem[],
  mathSpans: MathSpan[],
): SymbolConflict[] {
  const conflicts: SymbolConflict[] = [];

  // 1. Homonym check: same canonicalKey defined with conflicting meanings at different lines
  for (const item of items) {
    if (item.source === 'macro') continue;
    const distinctDefs: SymbolLocation[] = [];
    for (const def of item.definitions) {
      if (!def.meaning || def.meaning.length < 4) continue;
      if (distinctDefs.every((prev) => meaningsLookConflicting(prev.meaning || '', def.meaning || ''))) {
        distinctDefs.push(def);
      }
    }
    if (distinctDefs.length >= 2) {
      conflicts.push({
        id: `homonym-${item.canonicalKey}`,
        kind: 'homonym',
        severity: 'error',
        baseSymbol: item.symbol,
        title: `一符多义疑似冲突：$${item.symbol}$`,
        detail: `符号 $${item.symbol}$ 在多处被赋予不同含义：「${distinctDefs[0].meaning}」 vs. 「${distinctDefs[1].meaning}」。`,
        variants: distinctDefs.map((d) => d.meaning || ''),
        locations: distinctDefs.slice(0, 6),
      });
    }
  }

  // 2. Style mixing check:
  // (a) Same base letter mixed between `\mathbf{x}` and `\boldsymbol{x}` / `\bm{x}`
  // (b) Same base letter used as both bare scalar `x` and bold vector/matrix `\mathbf{x}` / `\boldsymbol{x}`
  const byBase = new Map<
    string,
    {
      styles: Map<string, {rawExamples: Set<string>; locs: SymbolLocation[]}>;
    }
  >();

  const addStyleHit = (base: string, style: string, rawSym: string, loc: SymbolLocation) => {
    if (!base || base.length > 16) return;
    if (!byBase.has(base)) byBase.set(base, {styles: new Map()});
    const entry = byBase.get(base)!;
    if (!entry.styles.has(style)) entry.styles.set(style, {rawExamples: new Set(), locs: []});
    const st = entry.styles.get(style)!;
    st.rawExamples.add(rawSym);
    if (
      st.locs.length < 4 &&
      !st.locs.some((l) => l.file === loc.file && l.line === loc.line)
    ) {
      st.locs.push(loc);
    }
  };

  for (const item of items) {
    if (item.source === 'macro') continue;
    const info = analyzeSymbolStyle(item.symbol);
    if (info.style === 'scalar' || info.style === 'mathbf' || info.style === 'boldsymbol' || info.style === 'bm') {
      const loc: SymbolLocation = item.definitions[0] || {
        file: item.firstFile || '',
        line: item.firstLine || 1,
        snippet: item.meaning,
        rawSymbol: item.symbol,
      };
      addStyleHit(info.base, info.style, item.symbol, {...loc, rawSymbol: item.symbol});
    }
  }

  // Also scan math spans specifically for `\mathbf{x}` vs `\boldsymbol{x}` vs bare scalar `x` on already-tracked bold bases
  const trackedBoldBases = new Set<string>();
  for (const [base, data] of byBase.entries()) {
    if (data.styles.has('mathbf') || data.styles.has('boldsymbol') || data.styles.has('bm')) {
      trackedBoldBases.add(base);
    }
  }

  const boldTokenRe = /\\(mathbf|boldsymbol|bm)(?:\s*\{([A-Za-z]|\\[A-Za-z]+)\}|\s+([A-Za-z]))/g;
  for (const span of mathSpans) {
    let bm: RegExpExecArray | null;
    boldTokenRe.lastIndex = 0;
    while ((bm = boldTokenRe.exec(span.content)) !== null) {
      const cmd = bm[1];
      const base = bm[2] || bm[3];
      if (!base || IGNORED_BASE_WORDS.has(base.replace(/^\\/, ''))) continue;
      if (base === '0' || base === '1' || base === 'I') continue;
      addStyleHit(base, cmd, `\\${cmd}{${base}}`, {
        file: span.file,
        line: span.line,
        snippet: span.snippet,
        rawSymbol: `\\${cmd}{${base}}`,
      });
      trackedBoldBases.add(base);
    }
  }

  // Check for style mixes
  const commonIndices = new Set(['i', 'j', 'k', 'l', 'm', 'n', 'r', 't', 'u', 'p', 'q', 's', 'a', 'b', 'c', 'e', 'f', 'g', 'x', 'y', 'z', 'd']);
  for (const [base, data] of byBase.entries()) {
    const hasMathbf = data.styles.has('mathbf');
    const hasBoldsymbol = data.styles.has('boldsymbol');
    const hasBm = data.styles.has('bm');
    const hasScalar = data.styles.has('scalar');

    // Macro style mix: \mathbf{h} AND \boldsymbol{h}
    const boldStyles = [
      hasMathbf ? 'mathbf' : null,
      hasBoldsymbol ? 'boldsymbol' : null,
      hasBm ? 'bm' : null,
    ].filter((x): x is string => Boolean(x));

    if (boldStyles.length >= 2) {
      const variants: string[] = [];
      const locs: SymbolLocation[] = [];
      for (const bs of boldStyles) {
        const st = data.styles.get(bs)!;
        variants.push(...[...st.rawExamples].slice(0, 2));
        locs.push(...st.locs.slice(0, 2));
      }
      conflicts.push({
        id: `style-bold-${base}`,
        kind: 'style_mix',
        severity: 'warning',
        baseSymbol: base,
        title: `粗体宏混用：${variants.map((v) => `$${v}$`).join(' vs. ')}`,
        detail: `基符号 ${base} 同时使用了多种粗体命令（${boldStyles.map((s) => `\\${s}`).join('、')}），建议全篇统一。`,
        variants,
        locations: locs.slice(0, 6),
      });
    }

    // Scalar vs bold vector/matrix mix when both were explicitly defined as symbols
    if (hasScalar && boldStyles.length >= 1) {
      const scalarEntry = data.styles.get('scalar')!;
      const boldEntry = data.styles.get(boldStyles[0])!;
      // Avoid noisy warning when scalar is clearly a subscripted element like x_{mn} of vector \boldsymbol{x}_m,
      // unless the bare scalar without subscript OR same-level symbol is defined!
      const scalarExamples = [...scalarEntry.rawExamples];
      const boldExamples = [...boldEntry.rawExamples];
      const hasBareScalar = scalarExamples.some((ex) => !ex.includes('_')) || !commonIndices.has(base);
      if (hasBareScalar) {
        const variants = [...scalarExamples.slice(0, 2), ...boldExamples.slice(0, 2)];
        conflicts.push({
          id: `style-sv-${base}`,
          kind: 'style_mix',
          severity: 'warning',
          baseSymbol: base,
          title: `标量/向量样式混用候选：${variants.map((v) => `$${v}$`).join(' vs. ')}`,
          detail: `同一基符号 ${base} 同时以标量斜体（${scalarExamples[0]}）与粗体向量/矩阵（${boldExamples[0]}）定义，请核查是否存在含义混淆。`,
          variants,
          locations: [...scalarEntry.locs.slice(0, 2), ...boldEntry.locs.slice(0, 3)],
        });
      }
    }
  }

  return conflicts;
}

function detectUnitIssues(
  files: Array<{rel: string; raw: string; cleaned: string; lines: string[]}>,
): UnitIssue[] {
  const issues: UnitIssue[] = [];

  const dbHits = new Map<string, UnitIssueLocation[]>();
  const freqHits = new Map<string, UnitIssueLocation[]>();
  const rateHits = new Map<string, UnitIssueLocation[]>();
  const powerLinearHits = new Map<string, UnitIssueLocation[]>();
  const powerWithBareDb: UnitIssueLocation[] = [];

  const pushHit = (map: Map<string, UnitIssueLocation[]>, key: string, loc: UnitIssueLocation) => {
    if (!map.has(key)) map.set(key, []);
    const arr = map.get(key)!;
    if (arr.length < 15 && !arr.some((x) => x.file === loc.file && x.line === loc.line && x.unit === loc.unit)) {
      arr.push(loc);
    }
  };

  for (const f of files) {
    const cleanLines = f.cleaned.split('\n');
    for (let i = 0; i < cleanLines.length; i++) {
      const lineText = cleanLines[i];
      if (!lineText.trim()) continue;
      // Skip preamble / package / label / cite lines
      if (/^\s*\\(?:usepackage|documentclass|bibliographystyle|bibliography|soulregister|definecolor)\b/.test(lineText)) {
        continue;
      }
      const lineNo = i + 1;
      const snip = lineSnippet(f.lines, lineNo);

      // 1. dB / dBm / dBW
      const dbRe = /(?<![A-Za-z])(dBm|dBW|dBi|dB)(?![A-Za-z])/g;
      let dm: RegExpExecArray | null;
      while ((dm = dbRe.exec(lineText)) !== null) {
        const unit = dm[1];
        pushHit(dbHits, unit, {file: f.rel, line: lineNo, unit, snippet: snip});
        if (
          unit === 'dB' &&
          /\b(?:power|budget|transmit|P_\{?\\max\}?|P_m|threshold|noise\s+power)\b/i.test(lineText) &&
          !/\b(?:SNR|SINR|gain|loss|attenuation|ratio|margin|dB\s*\/\s*m|path\s*loss|factor)\b/i.test(lineText)
        ) {
          powerWithBareDb.push({file: f.rel, line: lineNo, unit: 'dB (疑似功率值)', snippet: snip});
        }
      }

      // 2. Frequency: Hz / kHz / MHz / GHz (including wrong casing like Ghz / Mhz)
      const freqRe = /(?<![A-Za-z/])(GHz|MHz|kHz|Hz|Ghz|Mhz|Khz)(?![A-Za-z])/g;
      let fm: RegExpExecArray | null;
      while ((fm = freqRe.exec(lineText)) !== null) {
        const unit = fm[1];
        // Ignore "/Hz" part of "bps/Hz" or "bit/s/Hz"
        const before = lineText.slice(Math.max(0, fm.index - 8), fm.index);
        if (/\/\s*$/.test(before)) continue;
        pushHit(freqHits, unit, {file: f.rel, line: lineNo, unit, snippet: snip});
      }

      // 3. Spectral efficiency / rate units: bps/Hz vs bit/s/Hz vs bits/s/Hz vs b/s/Hz
      const rateRe = /(?<![A-Za-z])(bits\s*\/\s*s\s*\/\s*Hz|bit\s*\/\s*s\s*\/\s*Hz|bps\s*\/\s*Hz|b\s*\/\s*s\s*\/\s*Hz)/gi;
      let rm: RegExpExecArray | null;
      while ((rm = rateRe.exec(lineText)) !== null) {
        const normUnit = rm[1].replace(/\s+/g, '').toLowerCase().replace('hz', 'Hz');
        pushHit(rateHits, normUnit, {file: f.rel, line: lineNo, unit: normUnit, snippet: snip});
      }

      // 4. Linear power units (W / mW / \mu W / uW) next to numbers
      const pwrRe = /\b\d+(?:\.\d+)?\s*(?:\\,|~|\s)?\s*(?:\\(?:mathrm|text)\{)?(mW|uW|\\mu\s*W|nW|W)(?:\})?(?![A-Za-z])/g;
      let pm: RegExpExecArray | null;
      while ((pm = pwrRe.exec(lineText)) !== null) {
        const unit = pm[1].replace(/\s+/g, '');
        pushHit(powerLinearHits, unit, {file: f.rel, line: lineNo, unit, snippet: snip});
      }
    }
  }

  // Evaluate dB / dBm / dBW findings
  const dbVariants = [...dbHits.keys()];
  if (dbHits.has('dBm') && dbHits.has('dBW')) {
    const locs = [...(dbHits.get('dBm') || []).slice(0, 4), ...(dbHits.get('dBW') || []).slice(0, 4)];
    issues.push({
      id: 'unit-dbm-dbw',
      family: 'power-db',
      severity: 'warning',
      title: '功率对数单位混用：dBm 与 dBW',
      detail: `全文同时出现 dBm（${dbHits.get('dBm')!.length} 处）与 dBW（${dbHits.get('dBW')!.length} 处），建议统一功率基准单位以避免 30 dB 换算误解。`,
      variants: ['dBm', 'dBW'],
      locations: locs,
    });
  } else if (dbVariants.length >= 2 && dbHits.has('dB') && (dbHits.has('dBm') || dbHits.has('dBW'))) {
    const locs = dbVariants.flatMap((v) => (dbHits.get(v) || []).slice(0, 3));
    issues.push({
      id: 'unit-db-family',
      family: 'power-db',
      severity: powerWithBareDb.length > 0 ? 'warning' : 'info',
      title: `dB 系列量纲核查（${dbVariants.join(' / ')}）`,
      detail:
        powerWithBareDb.length > 0
          ? `检测到绝对功率语境中出现裸 dB，且全文同时使用 ${dbVariants.join(' / ')}，请核查是否应写为 dBm 或 dBW。`
          : `全文同时包含 ${dbVariants.join(' / ')}，请确认比值/增益使用 dB、绝对功率使用 ${dbHits.has('dBm') ? 'dBm' : 'dBW'}。`,
      variants: dbVariants,
      locations: powerWithBareDb.length > 0 ? [...powerWithBareDb.slice(0, 4), ...locs.slice(0, 4)] : locs.slice(0, 8),
    });
  } else if (powerWithBareDb.length > 0) {
    issues.push({
      id: 'unit-power-bare-db',
      family: 'power-db',
      severity: 'warning',
      title: '疑似将绝对功率误写为 dB',
      detail: '在发射功率/功率预算/门限语境中检测到 dB，IEEE 论文中绝对功率应标注为 dBm 或 dBW。',
      variants: ['dB'],
      locations: powerWithBareDb.slice(0, 6),
    });
  }

  // Evaluate Frequency findings
  const freqVariants = [...freqHits.keys()];
  const hasBadCaseFreq = freqVariants.some((v) => /^(?:Ghz|Mhz|Khz)$/.test(v));
  if (freqVariants.length >= 2 || hasBadCaseFreq) {
    const locs = freqVariants.flatMap((v) => (freqHits.get(v) || []).slice(0, 3));
    issues.push({
      id: 'unit-frequency',
      family: 'frequency',
      severity: hasBadCaseFreq ? 'warning' : 'info',
      title: hasBadCaseFreq
        ? `频率单位大小写或量级混写：${freqVariants.join(' / ')}`
        : `频率单位多量级并存：${freqVariants.join(' / ')}`,
      detail: hasBadCaseFreq
        ? `检测到非标准大小写（如 Ghz/Mhz），国际单位制应为 GHz / MHz / kHz / Hz。`
        : `全文同时出现 ${freqVariants.join('、')}，请核查带宽、载频与噪声谱密度换算是否一致。`,
      variants: freqVariants,
      locations: locs.slice(0, 8),
    });
  }

  // Evaluate Spectral Efficiency / Rate unit findings
  const rateVariants = [...rateHits.keys()];
  if (rateVariants.length >= 2) {
    const locs = rateVariants.flatMap((v) => (rateHits.get(v) || []).slice(0, 4));
    issues.push({
      id: 'unit-rate-se',
      family: 'rate-unit',
      severity: 'warning',
      title: `频谱效率单位混写：${rateVariants.join(' vs. ')}`,
      detail: `全文混用了多种频谱效率写法（${rateVariants.join('、')}），IEEE 论文建议全篇（含正文与图注）统一为同一种（如 bps/Hz 或 bit/s/Hz）。`,
      variants: rateVariants,
      locations: locs.slice(0, 8),
    });
  }

  // Evaluate linear power unit inconsistency (`uW` vs `\mu W`)
  const linVariants = [...powerLinearHits.keys()];
  if (powerLinearHits.has('uW') || (linVariants.length >= 2 && (dbHits.has('dBm') || dbHits.has('dBW')))) {
    const locs = linVariants.flatMap((v) => (powerLinearHits.get(v) || []).slice(0, 3));
    issues.push({
      id: 'unit-linear-power',
      family: 'linear-power',
      severity: powerLinearHits.has('uW') ? 'warning' : 'info',
      title: powerLinearHits.has('uW')
        ? `线性功率单位排版建议：${linVariants.join(' / ')}`
        : `线性与对数功率单位并存：${linVariants.join(' / ')}`,
      detail: powerLinearHits.has('uW')
        ? '检测到 ASCII 写法 uW，建议在 LaTeX 中规范写为 \\mu\\mathrm{W}。'
        : `全文同时使用线性功率单位（${linVariants.join('、')}）与对数功率单位，请核查公式与仿真参数表换算一致。`,
      variants: linVariants,
      locations: locs.slice(0, 8),
    });
  }

  return issues;
}

/**
 * Pure deterministic scanner over a list of loaded `.tex` files (exported for unit tests).
 */
export function scanTexFilesForSymbols(
  files: Array<{rel: string; raw: string; cleaned: string; lines: string[]}>,
): {
  symbols: MathSymbolItem[];
  conflicts: SymbolConflict[];
  unitIssues: UnitIssue[];
} {
  const candidates: RawCandidate[] = [];
  const mathSpans: MathSpan[] = [];

  for (const f of files) {
    candidates.push(...extractFromNotationTables(f.rel, f.cleaned, f.lines));
    candidates.push(...extractFromProse(f.rel, f.cleaned, f.lines));
    candidates.push(...extractMacros(f.rel, f.cleaned, f.lines));
    mathSpans.push(...extractAllMathSpans(f.rel, f.cleaned, f.lines));
  }

  const now = new Date().toISOString();
  const byKey = new Map<string, MathSymbolItem>();
  const sourceRank: Record<SymbolSource, number> = {manual: 4, table: 3, macro: 2, prose: 1};

  for (const cand of candidates) {
    const key = canonicalSymbolKey(cand.symbol);
    if (!key) continue;
    const styleInfo = analyzeSymbolStyle(cand.symbol);
    const loc: SymbolLocation = {
      file: cand.file,
      line: cand.line,
      snippet: cand.snippet,
      meaning: cand.meaning,
      rawSymbol: cand.symbol,
    };

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        id: 'sym-' + randomUUID().slice(0, 10),
        symbol: cand.symbol,
        canonicalKey: key,
        meaning: cand.meaning,
        dimension: cand.dimension,
        category: cand.source === 'macro' ? 'macro' : styleInfo.category,
        source: cand.source,
        confirmed: cand.source === 'table',
        occurrences: 0,
        firstFile: cand.file,
        firstLine: cand.line,
        definitions: [loc],
        references: [],
        updatedAt: now,
      });
    } else {
      if (
        !existing.definitions.some(
          (d) => d.file === loc.file && d.line === loc.line && d.meaning === loc.meaning,
        )
      ) {
        existing.definitions.push(loc);
      }
      // Prefer table meaning over prose meaning
      if (sourceRank[cand.source] > sourceRank[existing.source]) {
        existing.source = cand.source;
        existing.meaning = cand.meaning;
        existing.symbol = cand.symbol;
        existing.firstFile = cand.file;
        existing.firstLine = cand.line;
        if (cand.source === 'table') existing.confirmed = true;
      } else if (!existing.meaning && cand.meaning) {
        existing.meaning = cand.meaning;
      }
      if (!existing.dimension && cand.dimension) {
        existing.dimension = cand.dimension;
      }
    }
  }

  const symbols = [...byKey.values()];

  // Count occurrences and collect references across all math spans
  for (const sym of symbols) {
    const re = buildSymbolMatchRegex(sym.symbol);
    let count = 0;
    const refs: SymbolLocation[] = [];
    for (const span of mathSpans) {
      re.lastIndex = 0;
      const matches = span.content.match(re);
      if (matches && matches.length > 0) {
        count += matches.length;
        if (
          refs.length < 12 &&
          !refs.some((r) => r.file === span.file && r.line === span.line)
        ) {
          refs.push({file: span.file, line: span.line, snippet: span.snippet});
        }
      }
    }
    sym.occurrences = Math.max(count, sym.definitions.length);
    sym.references = refs;
  }

  // Sort: table/manual first, then higher occurrences, then alphabetical
  symbols.sort((a, b) => {
    const rankDiff = sourceRank[b.source] - sourceRank[a.source];
    if (rankDiff !== 0) return rankDiff;
    if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
    return a.symbol.localeCompare(b.symbol);
  });

  const conflicts = detectConflicts(symbols, mathSpans);
  const unitIssues = detectUnitIssues(files);

  return {symbols, conflicts, unitIssues};
}

type StoredProjectState = {
  projectId: string;
  projectRoot: string;
  mainTex?: string;
  scannedFiles: string[];
  injectIntoAgent: boolean;
  conflicts: SymbolConflict[];
  unitIssues: UnitIssue[];
  scannedAt?: string;
  updatedAt: string;
  symbols: MathSymbolItem[];
  translations?: TranslationCache;
};

export class SymbolsService {
  private fallbackDir: string;

  constructor(
    private files: FileWorkspace,
    private db: LocalResearchDb,
    dataRoot: string,
    private runner?: KnowledgeModelRunner,
  ) {
    this.fallbackDir = join(dataRoot, 'symbols');
    mkdirSync(this.fallbackDir, {recursive: true});
  }

  private fallbackPath(projectId: string): string {
    return join(this.fallbackDir, `${projectId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
  }

  private loadState(projectId: string): StoredProjectState | null {
    if (this.db.available && this.db.raw) {
      const row = this.db.raw
        .prepare('SELECT * FROM project_symbol_state WHERE project_id = ?')
        .get(projectId);
      if (!row) return null;
      const itemRows = this.db.raw
        .prepare('SELECT * FROM project_symbol_items WHERE project_id = ? ORDER BY confirmed DESC, occurrences DESC, symbol ASC')
        .all(projectId);
      const parseJson = <T>(raw: unknown, fallback: T): T => {
        try {
          return JSON.parse(String(raw || '')) as T;
        } catch {
          return fallback;
        }
      };
      const symbols: MathSymbolItem[] = itemRows.map((r: any) => ({
        id: String(r.id),
        symbol: String(r.symbol),
        canonicalKey: String(r.canonical_key),
        meaning: String(r.meaning),
        dimension: r.dimension ?? undefined,
        category: (r.category || 'other') as SymbolCategory,
        source: (r.source || 'prose') as SymbolSource,
        confirmed: Boolean(r.confirmed),
        occurrences: Number(r.occurrences || 0),
        firstFile: r.first_file ?? undefined,
        firstLine: r.first_line !== null && r.first_line !== undefined ? Number(r.first_line) : undefined,
        definitions: parseJson<SymbolLocation[]>(r.definitions_json, []),
        references: parseJson<SymbolLocation[]>(r.references_json, []),
        updatedAt: String(r.updated_at),
      }));
      return {
        projectId: String(row.project_id),
        projectRoot: String(row.project_root),
        mainTex: row.main_tex ?? undefined,
        scannedFiles: parseJson<string[]>(row.scanned_files_json, []),
        injectIntoAgent: Boolean(row.inject_into_agent),
        conflicts: parseJson<SymbolConflict[]>(row.conflicts_json, []),
        unitIssues: parseJson<UnitIssue[]>(row.unit_issues_json, []),
        scannedAt: row.scanned_at ?? undefined,
        updatedAt: String(row.updated_at),
        symbols,
        translations: this.db.getKv<TranslationCache>('symbolTranslations:' + projectId) || {},
      };
    }

    const fp = this.fallbackPath(projectId);
    if (!existsSync(fp)) return null;
    try {
      return JSON.parse(readFileSync(fp, 'utf8')) as StoredProjectState;
    } catch {
      return null;
    }
  }

  private saveState(state: StoredProjectState) {
    if (this.db.available) {
      this.db.transaction((db) => {
        if (state.translations) this.db.setKv('symbolTranslations:' + state.projectId, state.translations);
        db.prepare(`
          INSERT OR REPLACE INTO project_symbol_state (
            project_id, project_root, main_tex, scanned_files_json,
            inject_into_agent, conflicts_json, unit_issues_json, scanned_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          state.projectId,
          state.projectRoot,
          state.mainTex ?? null,
          JSON.stringify(state.scannedFiles),
          state.injectIntoAgent ? 1 : 0,
          JSON.stringify(state.conflicts),
          JSON.stringify(state.unitIssues),
          state.scannedAt ?? null,
          state.updatedAt,
        );
        db.prepare('DELETE FROM project_symbol_items WHERE project_id = ?').run(state.projectId);
        const ins = db.prepare(`
          INSERT INTO project_symbol_items (
            id, project_id, symbol, canonical_key, meaning, dimension,
            category, source, confirmed, occurrences, first_file, first_line,
            definitions_json, references_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const item of state.symbols) {
          ins.run(
            item.id,
            state.projectId,
            item.symbol,
            item.canonicalKey,
            item.meaning,
            item.dimension ?? null,
            item.category,
            item.source,
            item.confirmed ? 1 : 0,
            item.occurrences,
            item.firstFile ?? null,
            item.firstLine ?? null,
            JSON.stringify(item.definitions),
            JSON.stringify(item.references),
            item.updatedAt,
          );
        }
      });
      return;
    }
    writeFileSync(this.fallbackPath(state.projectId), JSON.stringify(state, null, 2), 'utf8');
  }

  private buildReport(projectId: string, state: StoredProjectState | null): ProjectSymbolsReport {
    const proj = this.files.project(projectId);
    const cache = state?.translations || {};
    const symbols = (state?.symbols || []).map(item => translated(item, cache));
    const batch = translationBatch(symbols);
    const conflicts = (state?.conflicts || []).map(conflict => ({
      ...conflict,
      locations: conflict.locations.map(loc => {
        if (!loc.meaning) return loc;
        const key = canonicalSymbolKey(loc.rawSymbol || conflict.baseSymbol);
        const saved = cache[cacheKey({canonicalKey: key, meaning: loc.meaning})];
        return {...loc, meaningZh: saved?.meaningZh || localChinese(loc.meaning, key)};
      }),
    }));
    const unitIssues = state?.unitIssues || [];
    const injectIntoAgent = Boolean(state?.injectIntoAgent);
    const promptPreview = this.formatSymbolsPromptBlock(symbols);
    return {
      projectId,
      projectRoot: proj.root,
      mainTex: state?.mainTex,
      scannedFiles: state?.scannedFiles || [],
      symbols,
      conflicts,
      unitIssues,
      injectIntoAgent,
      estimatedInjectTokens: promptPreview ? estimateTokenCount(promptPreview) : 0,
      translation: {
        missing: symbols.filter(s => !s.meaningZh).length,
        batchSize: batch.rows.length,
        estimatedInputTokens: batch.tokens,
      },
      summary: {
        totalSymbols: symbols.length,
        confirmedSymbols: symbols.filter((s) => s.confirmed).length,
        tableSymbols: symbols.filter((s) => s.source === 'table').length,
        conflictCount: conflicts.length,
        unitIssueCount: unitIssues.length,
      },
      scannedAt: state?.scannedAt,
      updatedAt: state?.updatedAt,
    };
  }

  getProjectSymbols(projectId: string): ProjectSymbolsReport {
    this.files.project(projectId);
    return this.buildReport(projectId, this.loadState(projectId));
  }

  private pendingTranslations = new Set<string>();

  async translateMissing(projectId: string, confirm: boolean, version: string) {
    if (confirm !== true) throw Error('模型翻译会消耗 Token，请先确认。');
    if (this.pendingTranslations.has(projectId)) throw Error('此项目正在翻译，请稍后再试。');
    const report = this.getProjectSymbols(projectId);
    const batch = translationBatch(report.symbols);
    if (!batch.rows.length) return report;
    if (report.updatedAt !== version) throw Error('符号表已更新，请刷新后重新确认翻译范围。');
    if (!this.runner) throw Error('请先配置模型。');
    this.pendingTranslations.add(projectId);
    try {
      const status = await this.runner.isReady();
      if (!status.ready) throw Error(status.message || '请先配置模型。');
      const {systemPrompt, userPrompt} = batch;
      const output = await this.runner.generate({systemPrompt, userPrompt});
      const updates = parseTranslations(output, batch);
      // Re-read after inference so concurrent edits, deletions and injection changes survive.
      const state = this.loadState(projectId);
      if (!state) throw Error('项目符号表已移除。');
      const cache = state.translations ??= {};
      for (const item of state.symbols) {
        const key = cacheKey(item);
        if (updates[key] && !cache[key]) cache[key] = updates[key];
      }
      state.updatedAt = new Date().toISOString();
      this.saveState(state);
      return this.buildReport(projectId, state);
    } finally {
      this.pendingTranslations.delete(projectId);
    }
  }

  scanProject(projectId: string, requestedMainTex?: string): ProjectSymbolsReport {
    const proj = this.files.project(projectId);
    const prev = this.loadState(projectId);
    const {mainTex, files} = loadProjectTexFiles(proj.root, requestedMainTex);
    const scanned = scanTexFilesForSymbols(files);
    const now = new Date().toISOString();

    // Preserve user manual symbols and user-edited/confirmed meanings on existing canonical keys
    const prevByKey = new Map<string, MathSymbolItem>();
    const manualExtras: MathSymbolItem[] = [];
    for (const old of prev?.symbols || []) {
      prevByKey.set(old.canonicalKey, old);
      if (old.source === 'manual') manualExtras.push(old);
    }

    const merged: MathSymbolItem[] = [];
    const seenKeys = new Set<string>();
    for (const fresh of scanned.symbols) {
      seenKeys.add(fresh.canonicalKey);
      const old = prevByKey.get(fresh.canonicalKey);
      if (old && (old.source === 'manual' || old.confirmed)) {
        merged.push({
          ...fresh,
          id: old.id,
          meaning: old.meaning || fresh.meaning,
          dimension: old.dimension || fresh.dimension,
          confirmed: old.confirmed,
          source: old.source === 'manual' ? 'manual' : fresh.source,
          updatedAt: now,
        });
      } else {
        merged.push(fresh);
      }
    }
    for (const extra of manualExtras) {
      if (!seenKeys.has(extra.canonicalKey)) {
        merged.unshift(extra);
      }
    }

    const nextState: StoredProjectState = {
      projectId,
      projectRoot: proj.root,
      mainTex,
      scannedFiles: files.map((f) => f.rel),
      injectIntoAgent: Boolean(prev?.injectIntoAgent),
      conflicts: scanned.conflicts,
      unitIssues: scanned.unitIssues,
      scannedAt: now,
      updatedAt: now,
      symbols: merged,
      translations: prev?.translations,
    };
    this.saveState(nextState);
    return this.buildReport(projectId, nextState);
  }

  upsertSymbolItem(
    projectId: string,
    params: {
      id?: string;
      symbol: string;
      meaning: string;
      meaningZh?: string;
      dimension?: string;
      category?: SymbolCategory;
      confirmed?: boolean;
    },
  ): ProjectSymbolsReport {
    const proj = this.files.project(projectId);
    const symbol = normalizeSymbolLatex(String(params.symbol || ''));
    const meaning = String(params.meaning || '').trim();
    if (symbol.length > 512 || meaning.length > 4096 || (params.dimension?.length || 0) > 1024 || (params.meaningZh?.length || 0) > 480) {
      throw Error('输入过长，请精简符号、释义或维度。');
    }
    if (!symbol) throw Error('请输入有效的数学符号（如 \\mathbf{h}_{kl} 或 P_{\\max}）。');
    if (!meaning) throw Error('请输入该符号的物理/数学含义。');

    const now = new Date().toISOString();
    const prev: StoredProjectState = this.loadState(projectId) || {
      projectId,
      projectRoot: proj.root,
      scannedFiles: [],
      injectIntoAgent: false,
      conflicts: [],
      unitIssues: [],
      updatedAt: now,
      symbols: [],
    };

    const key = canonicalSymbolKey(symbol);
    const styleInfo = analyzeSymbolStyle(symbol);
    const dimension = params.dimension ? String(params.dimension).trim() : undefined;
    const category = params.category || styleInfo.category;

    const existingIdx = params.id
      ? prev.symbols.findIndex((s) => s.id === params.id)
      : prev.symbols.findIndex((s) => s.canonicalKey === key);

    const cache = prev.translations ??= {};
    if (params.id && existingIdx < 0) throw Error('条目已更新，请重新打开符号表。');
    if (existingIdx >= 0) {
      const existing = prev.symbols[existingIdx];
      if (existing.canonicalKey !== key || existing.meaning !== meaning) delete cache[cacheKey(existing)];
      prev.symbols[existingIdx] = {
        ...existing,
        symbol,
        canonicalKey: key,
        meaning,
        dimension,
        category,
        confirmed: params.confirmed !== undefined ? Boolean(params.confirmed) : true,
        updatedAt: now,
      };
    } else {
      prev.symbols.unshift({
        id: 'sym-' + randomUUID().slice(0, 10),
        symbol,
        canonicalKey: key,
        meaning,
        dimension,
        category,
        source: 'manual',
        confirmed: params.confirmed !== undefined ? Boolean(params.confirmed) : true,
        occurrences: 0,
        definitions: [],
        references: [],
        updatedAt: now,
      });
    }

    if (params.meaningZh !== undefined) {
      const zh = params.meaningZh.trim();
      const k = cacheKey({canonicalKey: key, meaning});
      if (!zh) delete cache[k];
      else if (cache[k]?.meaningZh !== zh) cache[k] = {meaningZh: zh, zhSource: 'manual'};
    }
    prev.updatedAt = now;
    this.saveState(prev);
    return this.buildReport(projectId, prev);
  }

  deleteSymbolItem(projectId: string, itemId: string): ProjectSymbolsReport {
    const proj = this.files.project(projectId);
    const prev = this.loadState(projectId);
    if (!prev) throw Error('当前项目尚未建立符号表。');
    const removed = prev.symbols.find(s => s.id === itemId);
    if (removed && prev.translations) delete prev.translations[cacheKey(removed)];
    const before = prev.symbols.length;
    prev.symbols = prev.symbols.filter((s) => s.id !== itemId);
    if (prev.symbols.length === before) throw Error('未找到指定的符号条目。');
    prev.projectRoot = proj.root;
    prev.updatedAt = new Date().toISOString();
    this.saveState(prev);
    return this.buildReport(projectId, prev);
  }

  setInjectIntoAgent(projectId: string, injectIntoAgent: boolean): ProjectSymbolsReport {
    const proj = this.files.project(projectId);
    const now = new Date().toISOString();
    const prev: StoredProjectState = this.loadState(projectId) || {
      projectId,
      projectRoot: proj.root,
      scannedFiles: [],
      injectIntoAgent: false,
      conflicts: [],
      unitIssues: [],
      updatedAt: now,
      symbols: [],
    };
    prev.injectIntoAgent = Boolean(injectIntoAgent);
    prev.updatedAt = now;
    this.saveState(prev);
    return this.buildReport(projectId, prev);
  }

  private formatSymbolsPromptBlock(symbols: MathSymbolItem[]): string {
    if (symbols.length === 0) return '';
    // Prioritize confirmed & manual & table symbols; fall back to all symbols if none explicitly confirmed
    const confirmed = symbols.filter((s) => s.confirmed || s.source === 'manual' || s.source === 'table');
    const selected = (confirmed.length > 0 ? confirmed : symbols);
    if (selected.length === 0) return '';

    const lines = [
      '【项目全局数学符号约定表（撰写公式、推导与正文时请严格遵守以下符号与维度，不得擅自更改字体、上下标或复用冲突符号）】',
    ];
    for (const s of selected) {
      const dim = s.dimension ? ` [${s.dimension}]` : '';
      lines.push(`- $${s.symbol}$${dim}：${s.meaning}`);
    }
    return lines.join('\n');
  }

  buildAgentSymbolsPromptBlock(projectId?: string): {
    enabled: boolean;
    symbolCount: number;
    estimatedTokens: number;
    promptBlock: string;
  } {
    if (!projectId) {
      return {enabled: false, symbolCount: 0, estimatedTokens: 0, promptBlock: ''};
    }
    const state = this.loadState(projectId);
    if (!state || !state.injectIntoAgent || state.symbols.length === 0) {
      return {enabled: false, symbolCount: 0, estimatedTokens: 0, promptBlock: ''};
    }
    const promptBlock = this.formatSymbolsPromptBlock(state.symbols);
    const confirmedCount = state.symbols.filter(
      (s) => s.confirmed || s.source === 'manual' || s.source === 'table',
    ).length;
    return {
      enabled: true,
      symbolCount: confirmedCount > 0 ? confirmedCount : state.symbols.length,
      estimatedTokens: promptBlock ? estimateTokenCount(promptBlock) : 0,
      promptBlock,
    };
  }
}
