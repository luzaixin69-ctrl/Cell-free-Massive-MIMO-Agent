import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import {dirname, extname, join, relative, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createTwoFilesPatch, diffLines} from 'diff';
import {FileWorkspace, inside, safePath, sensitive, version} from './files.ts';

export type AcronymDomain = 'abstract' | 'body';
export type AcronymIssueKind =
  | 'repeated_expansion'
  | 'undefined_or_forward'
  | 'ambiguous_expansion';
export type AcronymSeverity = 'error' | 'warning' | 'info';

export type AcronymFix = {
  file: string;
  line: number;
  startOffset: number;
  endOffset: number;
  originalText: string;
  replacementText: string;
  description: string;
};

export type AcronymIssue = {
  id: string;
  kind: AcronymIssueKind;
  severity: AcronymSeverity;
  domain: AcronymDomain;
  acronym: string;
  title: string;
  detail: string;
  file: string;
  line: number;
  col: number;
  snippet: string;
  suggestion: string;
  fixable: boolean;
  fix?: AcronymFix;
  candidates?: Array<{fullName: string; domain: AcronymDomain; file: string; line: number}>;
};

export type AcronymDefinitionRecord = {
  acronym: string;
  fullName: string;
  normalizedFullName: string;
  domain: AcronymDomain;
  file: string;
  line: number;
  isPlural: boolean;
};

export type AcronymScanReport = {
  projectRoot: string;
  mainTex: string;
  scannedFiles: string[];
  fileVersions: Record<string, string>;
  hasAbstract: boolean;
  definitions: AcronymDefinitionRecord[];
  issues: AcronymIssue[];
  summary: {
    total: number;
    fixable: number;
    byKind: Record<AcronymIssueKind, number>;
    byDomain: Record<AcronymDomain, number>;
  };
  scannedAt: string;
};

export type AcronymFixPreviewItem = {
  index: number;
  issueId: string;
  file: string;
  line: number;
  col: number;
  domain?: AcronymDomain;
  kind?: AcronymIssueKind;
  acronym?: string;
  description: string;
  originalText: string;
  replacementText: string;
  contextBefore: string;
  contextAfter: string;
  startOffset: number;
  endOffset: number;
};

export type AcronymFileDiffPreview = {
  file: string;
  beforeVersion: string;
  editCount: number;
  addedLines: number;
  removedLines: number;
  before: string;
  after: string;
  unifiedDiff: string;
};

export type AcronymFixPreview = {
  proposalId: string;
  projectId: string;
  items: AcronymFixPreviewItem[];
  files: AcronymFileDiffPreview[];
  appliedIssueIds: string[];
  skippedIssueIds: string[];
  createdAt: string;
};

type StoredFixProposal = {
  id: string;
  projectId: string;
  created: number;
  files: Array<{
    file: string;
    beforeVersion: string;
    before: string;
    after: string;
  }>;
  items: Array<{
    issueId: string;
    file: string;
    fix: AcronymFix;
  }>;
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

const KNOWN_ACRONYMS = new Set([
  'MIMO', 'CSI', 'SINR', 'SNR', 'SE', 'EE', 'AP', 'UE', 'TDD', 'FDD',
  'MMSE', 'LMMSE', 'ZF', 'MRT', 'MRC', 'RIS', 'STAR-RIS', 'IRS', 'SWIPT',
  'MA', 'FA', 'FPA', 'BS', 'CPU', 'DCC', 'QoS', 'RF', 'EH', 'ID', 'PS', 'TS',
  'WMMSE', 'BCD', 'SCA', 'SDR', 'SOCP', 'SDP', 'KKT', 'AO', 'WSR',
  'LoS', 'NLoS', 'AoA', 'AoD', 'IoT', 'AWGN', 'CDF', 'PDF', 'DRL',
  'BER', 'SER', 'MSE', 'NMSE', 'SVD', 'EVD', 'OFDM', 'NOMA', 'UAV',
  'ADC', 'DAC', 'ULA', 'UPA', 'MISO', 'SIMO', 'SISO', 'SIC', 'LS',
  'CRB', 'CRLB', 'ISAC', 'WPT', 'EH', 'MR', 'LP-MMSE', 'P-MMSE', 'RZF',
]);

// Common uppercase tokens that are NOT paper acronyms requiring expansion
const IGNORED_TOKENS = new Set([
  'IEEE', 'MATLAB', 'CVX', 'SDPT', 'MOSEK', 'CPU', 'GPU', 'RAM', 'ROM',
  'PDF', 'EPS', 'PNG', 'JPG', 'JPEG', 'SVG', 'BIB', 'TEX', 'URL', 'DOI',
  'HTTP', 'HTTPS', 'UTF', 'ASCII', 'HTML', 'JSON', 'XML', 'CSV', 'RGB',
  'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII', 'XIII', 'XIV', 'XV',
  'US', 'UK', 'EU', 'NO', 'OK', 'VS', 'ET', 'AL', 'FIG', 'TAB', 'EQ', 'SEC', 'ALG',
  'DB', 'DBM', 'GHZ', 'MHZ', 'KHZ', 'HZ', 'MW', 'KW', 'KM', 'CM', 'MM',
  'MAX', 'MIN', 'EXP', 'LOG', 'SIN', 'COS', 'TAN', 'DET', 'TR', 'DIAG', 'VEC',
  'ST', 'WRT', 'IID', 'RHS', 'LHS', 'WLOG', 'IFF', 'NOTE', 'TODO', 'TABLE', 'FIGURE',
  'NP', 'LP', 'QP', 'MILP', 'MINLP', 'GP', 'AM', 'PM', 'AC', 'DC', 'IT', 'IS', 'IN', 'ON', 'AT', 'TO', 'OR', 'OF', 'BY', 'AS', 'AN',
]);

const STOP_WORDS = new Set(['of', 'the', 'and', 'for', 'in', 'to', 'a', 'an', 'with', 'on', 'by', 'plus', 'per', 'at']);

const MATH_ENVS = new Set([
  'equation', 'align', 'alignat', 'gather', 'multline', 'displaymath',
  'math', 'eqnarray', 'flalign', 'IEEEeqnarray', 'subequations', 'split', 'cases',
]);

const VERBATIM_ENVS = new Set(['verbatim', 'Verbatim', 'lstlisting', 'minted']);

const MASK_ARG_COMMANDS = new Set([
  'cite', 'citet', 'citep', 'citealt', 'citealp', 'citeauthor', 'citeyear', 'citen', 'onlinecite', 'autocite',
  'ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref', 'hyperref',
  'label', 'url', 'path', 'includegraphics', 'input', 'include',
  'bibliography', 'bibliographystyle', 'addbibresource',
  'documentclass', 'usepackage', 'newcommand', 'renewcommand', 'providecommand',
  'DeclareMathOperator', 'def', 'soulregister', 'newtheorem', 'allowdisplaybreaks',
  'setlength', 'color', 'textcolor', 'definecolor', 'hypersetup',
  'acro', 'ac', 'acs', 'acl', 'acf', 'gls', 'glspl', 'Gls', 'Glspl',
  'vspace', 'hspace', 'vskip', 'hskip', 'phantom', 'vphantom', 'hphantom',
  'title', 'author', 'thanks', 'markboth', 'IEEEpubid',
]);

function replaceWithSpacesPreserveNewlines(s: string): string {
  return s.replace(/[^\n]/g, ' ');
}

/**
 * Strips `%` comments while preserving exact string length & newlines,
 * correctly ignoring escaped `\%` (odd number of preceding backslashes).
 */
export function stripCommentsExact(tex: string): string {
  const out = tex.split('');
  let i = 0;
  while (i < tex.length) {
    const ch = tex[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '%') {
      while (i < tex.length && tex[i] !== '\n') {
        out[i] = ' ';
        i++;
      }
      continue;
    }
    i++;
  }
  return out.join('');
}

function findMatchingBrace(text: string, openPos: number): number {
  if (text[openPos] !== '{') return openPos;
  let depth = 0;
  for (let j = openPos; j < text.length; j++) {
    if (text[j] === '\\') {
      j++;
      continue;
    }
    if (text[j] === '{') depth++;
    else if (text[j] === '}') {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return text.length;
}

function findMatchingBracket(text: string, openPos: number): number {
  if (text[openPos] !== '[') return openPos;
  let depth = 0;
  for (let j = openPos; j < text.length; j++) {
    if (text[j] === '\\') {
      j++;
      continue;
    }
    if (text[j] === '[') depth++;
    else if (text[j] === ']') {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return text.length;
}

/**
 * Masks comments, math environments, inline math, verbatim blocks,
 * and non-prose LaTeX commands/arguments with spaces while preserving
 * exact string length and all `\n` characters so offsets map 1:1 to raw TeX.
 */
export function maskTexToProseExact(tex: string): string {
  const cleaned = stripCommentsExact(tex);
  const chars = cleaned.split('');
  const maskRange = (start: number, end: number) => {
    for (let k = start; k < end && k < chars.length; k++) {
      if (chars[k] !== '\n') chars[k] = ' ';
    }
  };

  let i = 0;
  let inDollarMath: null | '$' | '$$' = null;
  let inParenMath = false;
  let inBracketMath = false;
  let mathEnvDepth = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];

    // Escaped characters
    if (ch === '\\') {
      const cmdMatch = /^\\([a-zA-Z@]+\*?|.)/.exec(cleaned.slice(i));
      const cmdRaw = cmdMatch?.[1] || '';
      const cmdBase = cmdRaw.replace(/\*$/, '');
      const cmdStart = i;
      const cmdEnd = i + (cmdMatch?.[0].length || 1);

      if (cmdRaw === '(') {
        inParenMath = true;
        maskRange(cmdStart, cmdEnd);
        i = cmdEnd;
        continue;
      }
      if (cmdRaw === ')') {
        inParenMath = false;
        maskRange(cmdStart, cmdEnd);
        i = cmdEnd;
        continue;
      }
      if (cmdRaw === '[') {
        inBracketMath = true;
        maskRange(cmdStart, cmdEnd);
        i = cmdEnd;
        continue;
      }
      if (cmdRaw === ']') {
        inBracketMath = false;
        maskRange(cmdStart, cmdEnd);
        i = cmdEnd;
        continue;
      }

      if (cmdBase === 'begin' || cmdBase === 'end') {
        let cur = cmdEnd;
        while (cur < cleaned.length && cleaned[cur] === ' ') cur++;
        let envName = '';
        if (cleaned[cur] === '{') {
          const argEnd = findMatchingBrace(cleaned, cur);
          envName = cleaned.slice(cur + 1, argEnd - 1).trim();
          cur = argEnd;
        }
        const envBase = envName.replace(/\*$/, '');

        if (cmdBase === 'begin' && VERBATIM_ENVS.has(envBase)) {
          const endToken = `\\end{${envName}}`;
          const endIdx = cleaned.indexOf(endToken, cur);
          const stop = endIdx < 0 ? cleaned.length : endIdx + endToken.length;
          maskRange(cmdStart, stop);
          i = stop;
          continue;
        }

        if (cmdBase === 'begin' && envBase === 'IEEEkeywords') {
          const endToken = `\\end{${envName}}`;
          const endIdx = cleaned.indexOf(endToken, cur);
          const stop = endIdx < 0 ? cleaned.length : endIdx + endToken.length;
          maskRange(cmdStart, stop);
          i = stop;
          continue;
        }

        if (MATH_ENVS.has(envBase)) {
          if (cmdBase === 'begin') mathEnvDepth++;
          else if (mathEnvDepth > 0) mathEnvDepth--;
        }

        // Skip optional placement spec like \begin{table*}[!t] or tabular col spec {c|c|l}
        if (cmdBase === 'begin') {
          while (cur < cleaned.length && cleaned[cur] === ' ') cur++;
          if (cleaned[cur] === '[') cur = findMatchingBracket(cleaned, cur);
          if (/^(tabular|tabularx|array|IEEEeqnarray)$/.test(envBase)) {
            while (cur < cleaned.length && cleaned[cur] === ' ') cur++;
            if (cleaned[cur] === '{') cur = findMatchingBrace(cleaned, cur);
            if (envBase === 'tabularx') {
              while (cur < cleaned.length && cleaned[cur] === ' ') cur++;
              if (cleaned[cur] === '{') cur = findMatchingBrace(cleaned, cur);
            }
          }
        }

        maskRange(cmdStart, cur);
        i = cur;
        continue;
      }

      if (inDollarMath || inParenMath || inBracketMath || mathEnvDepth > 0) {
        maskRange(cmdStart, cmdEnd);
        i = cmdEnd;
        continue;
      }

      if (cmdBase === 'verb' || cmdBase === 'lstinline') {
        const delim = cleaned[cmdEnd];
        const close = delim ? cleaned.indexOf(delim, cmdEnd + 1) : -1;
        const stop = close < 0 ? cleaned.length : close + 1;
        maskRange(cmdStart, stop);
        i = stop;
        continue;
      }

      if (cmdBase === 'href') {
        // Mask URL arg, keep display text arg
        let cur = cmdEnd;
        while (cur < cleaned.length && cleaned[cur] === ' ') cur++;
        if (cleaned[cur] === '{') cur = findMatchingBrace(cleaned, cur);
        maskRange(cmdStart, cur);
        i = cur;
        continue;
      }

      if (cmdBase === 'multicolumn' || cmdBase === 'multirow') {
        // Mask first 2 args, keep 3rd text arg
        let cur = cmdEnd;
        for (let a = 0; a < 2; a++) {
          while (cur < cleaned.length && cleaned[cur] === ' ') cur++;
          if (cleaned[cur] === '{') cur = findMatchingBrace(cleaned, cur);
        }
        maskRange(cmdStart, cur);
        i = cur;
        continue;
      }

      if (cmdBase === 'resizebox') {
        let cur = cmdEnd;
        for (let a = 0; a < 2; a++) {
          while (cur < cleaned.length && cleaned[cur] === ' ') cur++;
          if (cleaned[cur] === '{') cur = findMatchingBrace(cleaned, cur);
        }
        maskRange(cmdStart, cur);
        i = cur;
        continue;
      }

      if (MASK_ARG_COMMANDS.has(cmdBase) || /^cite/.test(cmdBase)) {
        let cur = cmdEnd;
        while (cur < cleaned.length) {
          let ws = cur;
          while (ws < cleaned.length && (cleaned[ws] === ' ' || cleaned[ws] === '\t')) ws++;
          if (cleaned[ws] === '[') {
            cur = findMatchingBracket(cleaned, ws);
          } else if (cleaned[ws] === '{') {
            cur = findMatchingBrace(cleaned, ws);
          } else {
            break;
          }
        }
        maskRange(cmdStart, cur);
        i = cur;
        continue;
      }

      // Formatting/structural commands like \textbf, \textit, \section, \caption, \IEEEPARstart:
      // mask only the command name (and optional [...] argument), keep inner brace text intact!
      let cur = cmdEnd;
      if (cmdBase === 'IEEEPARstart') {
        // Leave inner letters intact, only mask command + braces
        maskRange(cmdStart, cmdEnd);
        i = cmdEnd;
        continue;
      }
      if (/^[a-zA-Z@]+$/.test(cmdBase)) {
        let ws = cur;
        while (ws < cleaned.length && (cleaned[ws] === ' ' || cleaned[ws] === '\t')) ws++;
        if (cleaned[ws] === '[') {
          cur = findMatchingBracket(cleaned, ws);
        }
        maskRange(cmdStart, cur);
        i = cur;
        continue;
      }

      // Escaped single symbol like \%, \$, \&, \_, \{, \}, \\
      maskRange(cmdStart, cmdEnd);
      i = cmdEnd;
      continue;
    }

    // Dollar math delimiters (unescaped because `\` was handled above)
    if (ch === '$') {
      const isDouble = cleaned[i + 1] === '$';
      const tokenLen = isDouble ? 2 : 1;
      if (!inDollarMath) {
        inDollarMath = isDouble ? '$$' : '$';
      } else if ((inDollarMath === '$$' && isDouble) || (inDollarMath === '$' && !isDouble)) {
        inDollarMath = null;
      } else if (inDollarMath === '$' && isDouble) {
        // Treat `$` closing immediately
        inDollarMath = null;
      }
      maskRange(i, i + tokenLen);
      i += tokenLen;
      continue;
    }

    if (inDollarMath || inParenMath || inBracketMath || mathEnvDepth > 0) {
      if (ch !== '\n') chars[i] = ' ';
      i++;
      continue;
    }

    // Mask non-breaking space `~`, braces `{}` and table column separators `&` to clean word boundaries
    if (ch === '~' || ch === '{' || ch === '}' || ch === '&') {
      chars[i] = ' ';
    }

    i++;
  }

  return chars.join('');
}

function lineAndColAt(raw: string, offset: number): {line: number; col: number} {
  let line = 1;
  let lastNewline = -1;
  const clamped = Math.min(offset, raw.length);
  for (let i = 0; i < clamped; i++) {
    if (raw[i] === '\n') {
      line++;
      lastNewline = i;
    }
  }
  return {line, col: clamped - lastNewline};
}

function getLineSnippet(rawLines: string[], line: number): string {
  return (rawLines[line - 1] || '').trim().slice(0, 220);
}

export function normalizeBaseAcronym(raw: string): {acronym: string; isPlural: boolean} {
  const trimmed = raw.trim();
  if (trimmed.length >= 3 && trimmed.endsWith('s')) {
    const base = trimmed.slice(0, -1);
    const upperCount = (base.match(/[A-Z]/g) || []).length;
    if (upperCount >= 2 || KNOWN_ACRONYMS.has(base)) {
      return {acronym: base, isPlural: true};
    }
  }
  return {acronym: trimmed, isPlural: false};
}

function isValidAcronymToken(raw: string): boolean {
  const {acronym} = normalizeBaseAcronym(raw);
  if (acronym.length < 2 || acronym.length > 12) return false;
  if (IGNORED_TOKENS.has(acronym.toUpperCase())) return false;
  if (/^[IVXLCDM]+$/.test(acronym)) return false;
  if (/^\d+[A-Z]?$/.test(acronym)) return false;
  if (KNOWN_ACRONYMS.has(acronym)) return true;
  // Must contain at least 2 uppercase letters, start with uppercase, only letters/digits/hyphen
  if (!/^[A-Z][A-Za-z0-9-]{1,11}$/.test(acronym)) return false;
  const upperCount = (acronym.match(/[A-Z]/g) || []).length;
  if (upperCount < 2) return false;
  // Exclude ALL-CAPS English words of 4+ chars that aren't known acronyms if needed? No, allow them if defined or known.
  return true;
}

export function normalizeFullName(phrase: string): string {
  const words = phrase
    .toLowerCase()
    .replace(/[-–—/]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';
  // Singularize trailing word for consistent comparison
  const last = words[words.length - 1];
  if (last.length > 3 && last.endsWith('ies')) {
    words[words.length - 1] = last.slice(0, -3) + 'y';
  } else if (last.length > 3 && last.endsWith('s') && !last.endsWith('ss') && !last.endsWith('us') && !last.endsWith('is')) {
    words[words.length - 1] = last.slice(0, -1);
  }
  return words.join(' ');
}

type WordSpan = {
  text: string;
  start: number;
  end: number;
};

/**
 * Schwartz-Hearst style backward alignment to locate the exact full-name span
 * immediately preceding `(ACR)` without grabbing leading articles or preceding prose.
 */
function extractFullNameBeforeParen(
  masked: string,
  parenStart: number,
  acronym: string,
): {fullName: string; startOffset: number; endOffset: number} | null {
  // Look back up to 160 chars, stopping at sentence/clause boundary
  const windowStart = Math.max(0, parenStart - 160);
  let slice = masked.slice(windowStart, parenStart);

  // Truncate at last strong boundary (period/semicolon/colon/exclamation/question/parens/newline-double)
  const boundaryMatch = /[.;:!?)\[\]]|\n\s*\n/.exec(slice.split('').reverse().join(''));
  let effectiveStart = windowStart;
  if (boundaryMatch) {
    const cut = slice.length - boundaryMatch.index;
    slice = slice.slice(cut);
    effectiveStart = windowStart + cut;
  }

  // Extract words with exact offsets
  const words: WordSpan[] = [];
  const wordRe = /[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g;
  let wm: RegExpExecArray | null;
  while ((wm = wordRe.exec(slice)) !== null) {
    words.push({
      text: wm[0],
      start: effectiveStart + wm.index,
      end: effectiveStart + wm.index + wm[0].length,
    });
  }
  if (words.length === 0) return null;

  // Ensure the last word is right before `(` (only spaces/hyphens between)
  const gapAfterLast = masked.slice(words[words.length - 1].end, parenStart);
  if (/[^ \t\r\n-]/.test(gapAfterLast)) return null;

  // Flatten words into sub-units (splitting hyphens) for matching initials
  type Unit = {wordIdx: number; text: string; lower: string};
  const units: Unit[] = [];
  for (let wIdx = 0; wIdx < words.length; wIdx++) {
    const parts = words[wIdx].text.split('-').filter(Boolean);
    for (const part of parts) {
      units.push({wordIdx: wIdx, text: part, lower: part.toLowerCase()});
    }
  }

  const letters = acronym.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
  if (letters.length < 2) return null;

  // Try exact/relaxed backward subsequence match of acronym letters across units
  // Strategy: match letters[k] from right to left against unit initials first,
  // allowing internal characters inside a unit (e.g., NLoS -> Non-Line-of-Sight, QoS -> Quality of Service)
  // and skipping stop words.
  const maxSpanUnits = Math.min(units.length, letters.length + 5);

  const matchFromStartUnit = (startUnitIdx: number): boolean => {
    if (startUnitIdx < 0 || startUnitIdx >= units.length) return false;
    const subUnits = units.slice(startUnitIdx);
    // First letter of acronym MUST match first letter of first unit
    if (!subUnits[0].lower.startsWith(letters[0])) return false;

    // Match remaining letters in order across subUnits
    let li = 1;
    let ui = 0;
    let charPos = 1;
    let matchedUnits = new Set<number>([0]);

    while (li < letters.length) {
      const target = letters[li];
      // Prefer matching the initial of the next unit (skipping at most 2 stop words)
      let foundNextUnit = -1;
      for (let probe = ui + 1; probe < subUnits.length; probe++) {
        if (subUnits[probe].lower.startsWith(target)) {
          foundNextUnit = probe;
          break;
        }
        if (!STOP_WORDS.has(subUnits[probe].lower)) {
          // Only allow skipping a non-stop word if we still have letters left and haven't skipped far
          if (probe - ui > 1) break;
        }
      }
      if (foundNextUnit >= 0) {
        ui = foundNextUnit;
        charPos = 1;
        matchedUnits.add(ui);
        li++;
        continue;
      }

      // Otherwise check internal character in current unit (e.g., "Radio-Frequency" or "Non-Line")
      const idxInCurrent = subUnits[ui].lower.indexOf(target, charPos);
      if (idxInCurrent >= 0) {
        charPos = idxInCurrent + 1;
        li++;
        continue;
      }

      // Or internal char in immediately following unit
      if (ui + 1 < subUnits.length) {
        const idxInNext = subUnits[ui + 1].lower.indexOf(target);
        if (idxInNext >= 0) {
          ui = ui + 1;
          charPos = idxInNext + 1;
          matchedUnits.add(ui);
          li++;
          continue;
        }
      }
      return false;
    }

    // Ensure the last unit is reasonably part of the match (at most 1 trailing unmatched unit? Actually last unit should be matched!)
    if (!matchedUnits.has(subUnits.length - 1)) return false;
    // Must not skip too many non-stop words
    let unmatchedContent = 0;
    for (let k = 0; k < subUnits.length; k++) {
      if (!matchedUnits.has(k) && !STOP_WORDS.has(subUnits[k].lower)) {
        unmatchedContent++;
      }
    }
    if (unmatchedContent > 2) return false;
    return true;
  };

  // Search from shortest valid span (closest to paren) outward up to maxSpanUnits
  // Actually for acronyms like STAR-RIS (7 letters -> 7 words), prefer the shortest span that uses >=2 units or a hyphenated word,
  // and if letters.length >= 3 check shortest first so we don't eat extra leading words like "a" or "every".
  for (let span = 1; span <= maxSpanUnits; span++) {
    const startUnitIdx = units.length - span;
    const startWordIdx = units[startUnitIdx].wordIdx;
    // Ensure we start at the beginning of a word (not mid-hyphen)
    if (startUnitIdx > 0 && units[startUnitIdx - 1].wordIdx === startWordIdx) continue;
    // Require at least 2 words or a hyphenated word (unless acronym is e.g. 2 letters from hyphenated word like RF / PS)
    const spanWords = words.slice(startWordIdx);
    const hasMulti = spanWords.length >= 2 || spanWords[0].text.includes('-');
    if (!hasMulti && letters.length >= 2) {
      // Allow single long compound word only if length >= 6 and acronym length <= 2
      if (spanWords[0].text.length < 6 || letters.length > 2) continue;
    }
    if (matchFromStartUnit(startUnitIdx)) {
      const startOffset = words[startWordIdx].start;
      const endOffset = words[words.length - 1].end;
      const fullName = masked.slice(startOffset, endOffset).replace(/\s+/g, ' ').trim();
      if (fullName.length >= 4) {
        return {fullName, startOffset, endOffset};
      }
    }
  }

  return null;
}

type DomainSegment = {
  file: string;
  domain: AcronymDomain;
  rawTex: string;
  rawLines: string[];
  masked: string;
  segmentStart: number; // offset inside file
  segmentEnd: number;
};

function discoverTexFilesInProject(projectRoot: string): string[] {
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
  // Prefer root-level file containing \documentclass or \begin{document}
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
  const candidates: string[] = [];
  const baseDir = dirname(currentRel);
  const withExt = extname(cleaned) ? [cleaned] : [`${cleaned}.tex`, cleaned];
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
      // outside root or symlink -> strictly ignore
    }
  }
  return null;
}

function expandSegmentsWithIncludes(
  projectRoot: string,
  relFile: string,
  domain: AcronymDomain,
  rangeStart: number,
  rangeEnd: number,
  fileCache: Map<string, {raw: string; lines: string[]; masked: string; version: string}>,
  visitedStack: Set<string>,
  scannedFiles: Set<string>,
): DomainSegment[] {
  const entry = fileCache.get(relFile);
  if (!entry) return [];
  scannedFiles.add(relFile);

  const cleaned = stripCommentsExact(entry.raw);
  const slice = cleaned.slice(rangeStart, rangeEnd);
  const includeRe = /\\(?:input|include)\s*\{([^}]+)\}/g;

  const segments: DomainSegment[] = [];
  let cursor = rangeStart;
  let m: RegExpExecArray | null;
  while ((m = includeRe.exec(slice)) !== null) {
    const matchStart = rangeStart + m.index;
    const matchEnd = matchStart + m[0].length;
    if (matchStart > cursor) {
      segments.push({
        file: relFile,
        domain,
        rawTex: entry.raw,
        rawLines: entry.lines,
        masked: entry.masked,
        segmentStart: cursor,
        segmentEnd: matchStart,
      });
    }
    const resolved = resolveIncludePath(projectRoot, relFile, m[1]);
    if (resolved && !visitedStack.has(resolved)) {
      loadFileIntoCache(projectRoot, resolved, fileCache);
      const child = fileCache.get(resolved);
      if (child) {
        visitedStack.add(resolved);
        segments.push(
          ...expandSegmentsWithIncludes(
            projectRoot,
            resolved,
            domain,
            0,
            child.raw.length,
            fileCache,
            visitedStack,
            scannedFiles,
          ),
        );
        visitedStack.delete(resolved);
      }
    }
    cursor = matchEnd;
  }

  if (rangeEnd > cursor) {
    segments.push({
      file: relFile,
      domain,
      rawTex: entry.raw,
      rawLines: entry.lines,
      masked: entry.masked,
      segmentStart: cursor,
      segmentEnd: rangeEnd,
    });
  }

  return segments;
}

function loadFileIntoCache(
  projectRoot: string,
  relFile: string,
  cache: Map<string, {raw: string; lines: string[]; masked: string; version: string}>,
) {
  if (cache.has(relFile)) return;
  const abs = safePath(projectRoot, relFile);
  const bytes = readFileSync(abs);
  const raw = bytes.toString('utf8');
  cache.set(relFile, {
    raw,
    lines: raw.split('\n'),
    masked: maskTexToProseExact(raw),
    version: version(bytes),
  });
}

type DomainDef = {
  acronym: string;
  isPlural: boolean;
  fullName: string;
  normalizedFullName: string;
  file: string;
  line: number;
  col: number;
  startOffset: number; // start of full name
  endOffset: number;   // end of `(ACR)`
  orderIndex: number;  // global order within domain stream
  rawMatch: string;
  fromDenotes?: boolean;
};

type DomainUse = {
  acronym: string;
  isPlural: boolean;
  file: string;
  line: number;
  col: number;
  startOffset: number;
  endOffset: number;
  orderIndex: number;
  token: string;
};

/**
 * Core pure scanner over an ordered list of domain segments.
 */
function analyzeDomainSegments(
  domain: AcronymDomain,
  segments: DomainSegment[],
): {
  defs: DomainDef[];
  uses: DomainUse[];
  repeatedFullNameHits: Array<{
    acronym: string;
    firstDef: DomainDef;
    file: string;
    line: number;
    col: number;
    startOffset: number;
    endOffset: number;
    matchedText: string;
    isPlural: boolean;
    snippet: string;
  }>;
} {
  const defs: DomainDef[] = [];
  const uses: DomainUse[] = [];
  let streamOffsetBase = 0;

  // Track definition spans so standalone usage scanner skips the `(ACR)` inside definitions
  const defSpansBySeg = new Map<number, Array<{start: number; end: number}>>();

  // Pass 1: Extract explicit definitions `Full Name (ACR)` and `ACR denotes Full Name`
  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const subMasked = seg.masked.slice(seg.segmentStart, seg.segmentEnd);
    const spans: Array<{start: number; end: number}> = [];
    defSpansBySeg.set(segIdx, spans);

    // 1a. Parenthesized definitions: `... (ACR)` or `... (ACRs)`
    const parenRe = /\(([A-Z][A-Za-z0-9-]{1,11}?)\)/g;
    let pm: RegExpExecArray | null;
    while ((pm = parenRe.exec(subMasked)) !== null) {
      const rawAcr = pm[1];
      if (!isValidAcronymToken(rawAcr)) continue;
      const {acronym, isPlural} = normalizeBaseAcronym(rawAcr);
      const parenAbsStart = seg.segmentStart + pm.index;
      const parenAbsEnd = parenAbsStart + pm[0].length;
      const extracted = extractFullNameBeforeParen(seg.masked, parenAbsStart, acronym);
      if (!extracted) continue;
      if (extracted.startOffset < seg.segmentStart) continue;

      const {line, col} = lineAndColAt(seg.rawTex, extracted.startOffset);
      const rawMatch = seg.rawTex.slice(extracted.startOffset, parenAbsEnd);
      defs.push({
        acronym,
        isPlural,
        fullName: extracted.fullName,
        normalizedFullName: normalizeFullName(extracted.fullName),
        file: seg.file,
        line,
        col,
        startOffset: extracted.startOffset,
        endOffset: parenAbsEnd,
        orderIndex: streamOffsetBase + (extracted.startOffset - seg.segmentStart),
        rawMatch,
      });
      spans.push({start: extracted.startOffset, end: parenAbsEnd});
    }

    // 1b. Explicit "ACR denotes [a/an/the] Full Name" (e.g., table caption "FPA Denotes a Fixed-Position Antenna")
    const denotesRe = /\b([A-Z][A-Za-z0-9-]{1,11})\s+denotes\s+(?:a\s+|an\s+|the\s+)?([A-Za-z][A-Za-z0-9\-\s]{3,70}?)(?=[.,;:\n]|$)/gi;
    let dm: RegExpExecArray | null;
    while ((dm = denotesRe.exec(subMasked)) !== null) {
      const rawAcr = dm[1];
      if (!/^[A-Z]/.test(rawAcr) || !isValidAcronymToken(rawAcr)) continue;
      const {acronym, isPlural} = normalizeBaseAcronym(rawAcr);
      const absStart = seg.segmentStart + dm.index;
      const absEnd = absStart + dm[0].length;
      const fullName = dm[2].replace(/\s+/g, ' ').trim();
      const {line, col} = lineAndColAt(seg.rawTex, absStart);
      defs.push({
        acronym,
        isPlural,
        fullName,
        normalizedFullName: normalizeFullName(fullName),
        file: seg.file,
        line,
        col,
        startOffset: absStart,
        endOffset: absEnd,
        orderIndex: streamOffsetBase + (absStart - seg.segmentStart),
        rawMatch: seg.rawTex.slice(absStart, absEnd),
        fromDenotes: true,
      });
      spans.push({start: absStart, end: absEnd});
    }

    streamOffsetBase += seg.segmentEnd - seg.segmentStart;
  }

  defs.sort((a, b) => a.orderIndex - b.orderIndex);

  // Build set of all known/defined acronyms in this domain so compound tokens like STAR-RIS aren't split into RIS
  const longerAcronyms = new Set<string>([...KNOWN_ACRONYMS, ...defs.map((d) => d.acronym)]);

  // Pass 2: Extract standalone acronym usages in prose
  streamOffsetBase = 0;
  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const subMasked = seg.masked.slice(seg.segmentStart, seg.segmentEnd);
    const spans = defSpansBySeg.get(segIdx) || [];

    // Match acronym tokens including hyphenated ones like STAR-RIS, LP-MMSE, P-MMSE
    const tokRe = /(?<![A-Za-z0-9])([A-Z][A-Za-z0-9]{0,6}(?:-[A-Z][A-Za-z0-9]{1,6})?s?)(?![A-Za-z0-9])/g;
    let tm: RegExpExecArray | null;
    while ((tm = tokRe.exec(subMasked)) !== null) {
      const token = tm[1];
      const absStart = seg.segmentStart + tm.index;
      const absEnd = absStart + token.length;

      // Skip if inside a definition span
      if (spans.some((sp) => absStart >= sp.start && absEnd <= sp.end)) continue;

      // If token is hyphenated like "STAR-RIS" keep whole; if not a known hyphenated acronym like "AP-user" or "RIS-aided",
      // check whether prefix is a valid acronym (note: regex only captures hyphen if followed by Uppercase).
      let candidateToken = token;
      const prevChar = seg.masked[absStart - 1] || '';
      const nextChar = seg.masked[absEnd] || '';

      // If part of a longer hyphenated acronym (e.g., RIS inside STAR-RIS), skip the sub-piece
      if (prevChar === '-') {
        const prefixSlice = seg.masked.slice(Math.max(0, absStart - 12), absEnd);
        const compoundMatch = /([A-Z][A-Za-z0-9-]+)$/.exec(prefixSlice);
        if (compoundMatch && longerAcronyms.has(normalizeBaseAcronym(compoundMatch[1]).acronym)) {
          continue;
        }
      }

      if (!isValidAcronymToken(candidateToken)) continue;
      const {acronym, isPlural} = normalizeBaseAcronym(candidateToken);

      // Only track acronyms that are either defined somewhere or in KNOWN_ACRONYMS or clearly ALL-CAPS >=2 letters
      const allCapsLike = /^[A-Z][A-Z0-9-]{1,10}$/.test(acronym) && (acronym.match(/[A-Z]/g) || []).length >= 2;
      if (!KNOWN_ACRONYMS.has(acronym) && !defs.some((d) => d.acronym === acronym) && !allCapsLike) {
        continue;
      }

      // Skip if immediately preceded by `(` and followed by `)` (parenthesized acronym without matched full name)
      if (prevChar === '(' && nextChar === ')') continue;

      const {line, col} = lineAndColAt(seg.rawTex, absStart);
      uses.push({
        acronym,
        isPlural,
        file: seg.file,
        line,
        col,
        startOffset: absStart,
        endOffset: absEnd,
        orderIndex: streamOffsetBase + (absStart - seg.segmentStart),
        token: candidateToken,
      });
    }
    streamOffsetBase += seg.segmentEnd - seg.segmentStart;
  }

  // Pass 3: Detect repeated full-name write-outs AFTER first definition in the SAME domain (even without `(ACR)`)
  const firstDefByAcr = new Map<string, DomainDef>();
  for (const d of defs) {
    if (!firstDefByAcr.has(d.acronym)) firstDefByAcr.set(d.acronym, d);
  }

  const repeatedFullNameHits: Array<{
    acronym: string;
    firstDef: DomainDef;
    file: string;
    line: number;
    col: number;
    startOffset: number;
    endOffset: number;
    matchedText: string;
    isPlural: boolean;
    snippet: string;
  }> = [];

  for (const [acr, firstDef] of firstDefByAcr.entries()) {
    // Only check multi-word full names (>= 2 words or hyphenated >= 10 chars) to avoid noisy short phrases
    const phraseWords = firstDef.normalizedFullName.split(/\s+/).filter(Boolean);
    if (phraseWords.length < 2) continue;
    if (firstDef.normalizedFullName.length < 10) continue;

    // Build flexible regex matching spaces/hyphens and optional plural on the last word
    const escapedParts = phraseWords.map((w, idx) => {
      const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (idx === phraseWords.length - 1) {
        if (w.endsWith('y')) {
          return `(?:${esc}|${w.slice(0, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}ies)`;
        }
        return `${esc}s?`;
      }
      return esc;
    });
    const fullRe = new RegExp(`(?<![A-Za-z0-9-])(${escapedParts.join('[\\s-]+')})(?![A-Za-z0-9-])`, 'gi');

    let base = 0;
    for (let segIdx = 0; segIdx < segments.length; segIdx++) {
      const seg = segments[segIdx];
      const subMasked = seg.masked.slice(seg.segmentStart, seg.segmentEnd);
      const spans = defSpansBySeg.get(segIdx) || [];
      let fm: RegExpExecArray | null;
      while ((fm = fullRe.exec(subMasked)) !== null) {
        const absStart = seg.segmentStart + fm.index;
        const absEnd = absStart + fm[0].length;
        const orderIndex = base + (absStart - seg.segmentStart);

        // Must be strictly AFTER first definition
        if (orderIndex <= firstDef.orderIndex) continue;
        // Skip if already part of a `Full Name (ACR)` definition (already caught as repeated definition)
        if (spans.some((sp) => absStart >= sp.start && absEnd <= sp.end)) continue;

        // Skip if inside a section/subsection heading or caption line where full names are standard
        const {line, col} = lineAndColAt(seg.rawTex, absStart);
        const rawLine = seg.rawLines[line - 1] || '';
        if (/\\(?:section|subsection|subsubsection|paragraph|caption|title)\*?\{/.test(rawLine)) {
          continue;
        }
        // Skip legend/glossary entries of the form "ACR: Full Name"
        const beforeSpan = seg.masked.slice(Math.max(0, absStart - 24), absStart);
        const escapedAcr = acr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escapedAcr}\\s*:\\s*$`).test(beforeSpan)) {
          continue;
        }
        // Skip if followed directly by `(ACR)` (would have been caught in Pass 1)
        const after = seg.masked.slice(absEnd, absEnd + 16);
        if (/^\s*\([A-Z]/.test(after)) continue;

        const rawMatched = seg.rawTex.slice(absStart, absEnd);
        // Ensure rawMatched contains no LaTeX commands inside the span
        if (/[\\{}$%]/.test(rawMatched)) continue;

        const isPlural = rawMatched.toLowerCase().endsWith('s') && !firstDef.normalizedFullName.endsWith('s');
        repeatedFullNameHits.push({
          acronym: acr,
          firstDef,
          file: seg.file,
          line,
          col,
          startOffset: absStart,
          endOffset: absEnd,
          matchedText: rawMatched,
          isPlural,
          snippet: getLineSnippet(seg.rawLines, line),
        });
      }
      base += seg.segmentEnd - seg.segmentStart;
    }
  }

  return {defs, uses, repeatedFullNameHits};
}

/**
 * Pure single-string / multi-file TeX acronym scanner for unit tests and project scanning.
 */
export function scanAcronymsInFiles(
  projectRoot: string,
  mainTexRel: string,
  options?: {includeOtherTexFiles?: boolean},
): AcronymScanReport {
  const fileCache = new Map<string, {raw: string; lines: string[]; masked: string; version: string}>();
  loadFileIntoCache(projectRoot, mainTexRel, fileCache);

  const mainEntry = fileCache.get(mainTexRel)!;
  const mainCleaned = stripCommentsExact(mainEntry.raw);
  const scannedFiles = new Set<string>([mainTexRel]);

  // Identify abstract and body ranges in mainTex
  const absStartMatch = /\\begin\{abstract\}/.exec(mainCleaned);
  const absEndMatch = /\\end\{abstract\}/.exec(mainCleaned);
  const hasAbstract = Boolean(absStartMatch && absEndMatch && absEndMatch.index > absStartMatch.index);

  const abstractSegments: DomainSegment[] = [];
  const bodySegments: DomainSegment[] = [];

  if (hasAbstract && absStartMatch && absEndMatch) {
    const absInnerStart = absStartMatch.index + absStartMatch[0].length;
    const absInnerEnd = absEndMatch.index;
    abstractSegments.push(
      ...expandSegmentsWithIncludes(
        projectRoot,
        mainTexRel,
        'abstract',
        absInnerStart,
        absInnerEnd,
        fileCache,
        new Set([mainTexRel]),
        scannedFiles,
      ),
    );
  }

  // Body starts after \end{abstract}, or after \maketitle, or after \begin{document}, or at 0
  const docStartMatch = /\\begin\{document\}/.exec(mainCleaned);
  const makeTitleMatch = /\\maketitle\b/.exec(mainCleaned);
  let bodyStart = 0;
  if (hasAbstract && absEndMatch) {
    bodyStart = absEndMatch.index + absEndMatch[0].length;
  } else if (makeTitleMatch) {
    bodyStart = makeTitleMatch.index + makeTitleMatch[0].length;
  } else if (docStartMatch) {
    bodyStart = docStartMatch.index + docStartMatch[0].length;
  }

  const bibMatch = /\\bibliographystyle\b|\\bibliography\b|\\begin\{thebibliography\}|\\end\{document\}/.exec(
    mainCleaned.slice(bodyStart),
  );
  const bodyEnd = bibMatch ? bodyStart + bibMatch.index : mainCleaned.length;

  bodySegments.push(
    ...expandSegmentsWithIncludes(
      projectRoot,
      mainTexRel,
      'body',
      bodyStart,
      bodyEnd,
      fileCache,
      new Set([mainTexRel]),
      scannedFiles,
    ),
  );

  // Optionally include other unvisited .tex files in project directory
  if (options?.includeOtherTexFiles !== false) {
    const allTex = discoverTexFilesInProject(projectRoot);
    for (const rel of allTex) {
      if (scannedFiles.has(rel)) continue;
      try {
        loadFileIntoCache(projectRoot, rel, fileCache);
        const entry = fileCache.get(rel)!;
        const cleaned = stripCommentsExact(entry.raw);
        const aStart = /\\begin\{abstract\}/.exec(cleaned);
        const aEnd = /\\end\{abstract\}/.exec(cleaned);
        if (aStart && aEnd && aEnd.index > aStart.index) {
          abstractSegments.push({
            file: rel,
            domain: 'abstract',
            rawTex: entry.raw,
            rawLines: entry.lines,
            masked: entry.masked,
            segmentStart: aStart.index + aStart[0].length,
            segmentEnd: aEnd.index,
          });
          const bStart = aEnd.index + aEnd[0].length;
          const bEndMatch = /\\bibliographystyle\b|\\bibliography\b|\\begin\{thebibliography\}|\\end\{document\}/.exec(
            cleaned.slice(bStart),
          );
          bodySegments.push({
            file: rel,
            domain: 'body',
            rawTex: entry.raw,
            rawLines: entry.lines,
            masked: entry.masked,
            segmentStart: bStart,
            segmentEnd: bEndMatch ? bStart + bEndMatch.index : cleaned.length,
          });
        } else {
          const dStart = /\\begin\{document\}/.exec(cleaned);
          const bStart = dStart ? dStart.index + dStart[0].length : 0;
          const bEndMatch = /\\bibliographystyle\b|\\bibliography\b|\\begin\{thebibliography\}|\\end\{document\}/.exec(
            cleaned.slice(bStart),
          );
          bodySegments.push({
            file: rel,
            domain: 'body',
            rawTex: entry.raw,
            rawLines: entry.lines,
            masked: entry.masked,
            segmentStart: bStart,
            segmentEnd: bEndMatch ? bStart + bEndMatch.index : cleaned.length,
          });
        }
        scannedFiles.add(rel);
      } catch {
        // skip unreadable / symlinked files
      }
    }
  }

  const absResult = analyzeDomainSegments('abstract', abstractSegments);
  const bodyResult = analyzeDomainSegments('body', bodySegments);

  const issues: AcronymIssue[] = [];
  const definitions: AcronymDefinitionRecord[] = [];

  for (const [domain, res] of [
    ['abstract', absResult] as const,
    ['body', bodyResult] as const,
  ]) {
    for (const d of res.defs) {
      definitions.push({
        acronym: d.acronym,
        fullName: d.fullName,
        normalizedFullName: d.normalizedFullName,
        domain,
        file: d.file,
        line: d.line,
        isPlural: d.isPlural,
      });
    }
  }

  // Helper to look up a known full name from the other domain (useful for suggesting fixes)
  const knownFullNameMap = new Map<string, {fullName: string; domain: AcronymDomain; line: number; file: string}>();
  for (const d of [...bodyResult.defs, ...absResult.defs]) {
    if (!knownFullNameMap.has(d.acronym)) {
      knownFullNameMap.set(d.acronym, {
        fullName: d.fullName,
        domain: bodyResult.defs.includes(d) ? 'body' : 'abstract',
        line: d.line,
        file: d.file,
      });
    }
  }

  const allDefinedAcrossDoc = new Set<string>([
    ...absResult.defs.map((d) => d.acronym),
    ...bodyResult.defs.map((d) => d.acronym),
  ]);

  // Build issues for each independent domain
  for (const [domain, res] of [
    ['abstract', absResult] as const,
    ['body', bodyResult] as const,
  ]) {
    const domainLabel = domain === 'abstract' ? '摘要域' : '正文域';
    const otherDomainDefs = domain === 'abstract' ? bodyResult.defs : absResult.defs;

    // 1. Repeated expansions in the same domain (`Full Name (ACR)` defined again)
    const defsByAcr = new Map<string, DomainDef[]>();
    for (const d of res.defs) {
      const list = defsByAcr.get(d.acronym) || [];
      list.push(d);
      defsByAcr.set(d.acronym, list);
    }

    for (const [acr, list] of defsByAcr.entries()) {
      if (list.length <= 1) continue;
      const first = list[0];
      for (let idx = 1; idx < list.length; idx++) {
        const dup = list[idx];
        // Only treat as repeated expansion if same meaning (if different meaning, ambiguity check handles it!)
        if (dup.normalizedFullName !== first.normalizedFullName) continue;
        const replacement = dup.isPlural ? `${acr}s` : acr;
        const entry = fileCache.get(dup.file)!;
        const canFix = !dup.fromDenotes && !/[\\{}$%]/.test(dup.rawMatch);
        issues.push({
          id: `rep-def-${domain}-${acr}-${dup.file}-${dup.line}-${dup.startOffset}`,
          kind: 'repeated_expansion',
          severity: 'warning',
          domain,
          acronym: acr,
          title: `同域重复定义：${acr}`,
          detail: `${acr} 已在${domainLabel}（${first.file} 第 ${first.line} 行）展开为「${first.fullName}」，在第 ${dup.line} 行再次重复展开。`,
          file: dup.file,
          line: dup.line,
          col: dup.col,
          snippet: getLineSnippet(entry.lines, dup.line),
          suggestion: `保留首次展开，此处简化为「${replacement}」。`,
          fixable: canFix,
          fix: canFix
            ? {
                file: dup.file,
                line: dup.line,
                startOffset: dup.startOffset,
                endOffset: dup.endOffset,
                originalText: dup.rawMatch,
                replacementText: replacement,
                description: `将重复展开「${dup.rawMatch}」简化为「${replacement}」`,
              }
            : undefined,
        });
      }
    }

    // 1b. Repeated full-name phrase written out again in the same domain after definition
    for (const hit of res.repeatedFullNameHits) {
      const replacement = hit.isPlural ? `${hit.acronym}s` : hit.acronym;
      issues.push({
        id: `rep-full-${domain}-${hit.acronym}-${hit.file}-${hit.line}-${hit.startOffset}`,
        kind: 'repeated_expansion',
        severity: 'warning',
        domain,
        acronym: hit.acronym,
        title: `同域重复写全称：${hit.acronym}`,
        detail: `${hit.acronym} 已在${domainLabel}（${hit.firstDef.file} 第 ${hit.firstDef.line} 行）定义，但第 ${hit.line} 行再次写出了完整全称「${hit.matchedText}」。`,
        file: hit.file,
        line: hit.line,
        col: hit.col,
        snippet: hit.snippet,
        suggestion: `同域内定义后建议直接使用缩写「${replacement}」。`,
        fixable: true,
        fix: {
          file: hit.file,
          line: hit.line,
          startOffset: hit.startOffset,
          endOffset: hit.endOffset,
          originalText: hit.matchedText,
          replacementText: replacement,
          description: `将重复全称「${hit.matchedText}」简化为「${replacement}」`,
        },
      });
    }

    // 2. Undefined or forward-used acronyms in this domain
    // Group uses by acronym; we only inspect the FIRST use in this domain!
    // Normal repeated uses AFTER definition are NEVER flagged.
    const firstUseByAcr = new Map<string, DomainUse>();
    for (const u of res.uses) {
      if (!firstUseByAcr.has(u.acronym)) {
        firstUseByAcr.set(u.acronym, u);
      }
    }

    for (const [acr, firstUse] of firstUseByAcr.entries()) {
      const firstDef = defsByAcr.get(acr)?.[0];
      const entry = fileCache.get(firstUse.file)!;

      if (firstDef) {
        // Used BEFORE its first definition in the SAME domain -> forward use!
        if (firstUse.orderIndex < firstDef.orderIndex) {
          const replacement = firstUse.isPlural
            ? `${firstDef.fullName} (${acr}s)`
            : `${firstDef.fullName} (${acr})`;
          const canFix = !/[\\{}$%]/.test(firstUse.token);
          issues.push({
            id: `fwd-${domain}-${acr}-${firstUse.file}-${firstUse.line}-${firstUse.startOffset}`,
            kind: 'undefined_or_forward',
            severity: 'warning',
            domain,
            acronym: acr,
            title: `先用后定义：${acr}`,
            detail: `${acr} 在${domainLabel}（${firstUse.file} 第 ${firstUse.line} 行）首次使用，但直到 ${firstDef.file} 第 ${firstDef.line} 行才展开为「${firstDef.fullName}」。`,
            file: firstUse.file,
            line: firstUse.line,
            col: firstUse.col,
            snippet: getLineSnippet(entry.lines, firstUse.line),
            suggestion: `建议在首次出现处展开为「${replacement}」，并检查后续第 ${firstDef.line} 行的重复展开。`,
            fixable: canFix,
            fix: canFix
              ? {
                  file: firstUse.file,
                  line: firstUse.line,
                  startOffset: firstUse.startOffset,
                  endOffset: firstUse.endOffset,
                  originalText: firstUse.token,
                  replacementText: replacement,
                  description: `在首次出现处展开为「${replacement}」`,
                }
              : undefined,
          });
        }
        // Otherwise firstDef came before firstUse -> 100% valid, normal repeated usage MUST NOT error!
      } else {
        // Never defined in this domain!
        // Flag if known domain acronym OR defined in the other domain
        if (!KNOWN_ACRONYMS.has(acr) && !allDefinedAcrossDoc.has(acr)) continue;

        const otherDef = otherDomainDefs.find((d) => d.acronym === acr);
        const otherDomainLabel = domain === 'abstract' ? '正文域' : '摘要域';
        const replacement = otherDef
          ? firstUse.isPlural
            ? `${otherDef.fullName} (${acr}s)`
            : `${otherDef.fullName} (${acr})`
          : undefined;
        const canFix = Boolean(otherDef && replacement && !/[\\{}$%]/.test(firstUse.token));

        issues.push({
          id: `undef-${domain}-${acr}-${firstUse.file}-${firstUse.line}-${firstUse.startOffset}`,
          kind: 'undefined_or_forward',
          severity: otherDef ? 'warning' : 'warning',
          domain,
          acronym: acr,
          title: `未在${domainLabel}定义：${acr}`,
          detail: otherDef
            ? `${acr} 在${domainLabel}第 ${firstUse.line} 行首次使用但未展开（仅在${otherDomainLabel}第 ${otherDef.line} 行展开为「${otherDef.fullName}」，摘要与正文需各自首次展开）。`
            : `${acr} 在${domainLabel}第 ${firstUse.line} 行使用，但在${domainLabel}中未检测到“全称 (${acr})”形式的定义。`,
          file: firstUse.file,
          line: firstUse.line,
          col: firstUse.col,
          snippet: getLineSnippet(entry.lines, firstUse.line),
          suggestion: replacement
            ? `摘要与正文为独立域，建议在${domainLabel}首次出现处展开为「${replacement}」。`
            : `建议在${domainLabel}首次出现处补充英文全称，格式为「Full Name (${acr})」。`,
          fixable: canFix,
          fix:
            canFix && replacement
              ? {
                  file: firstUse.file,
                  line: firstUse.line,
                  startOffset: firstUse.startOffset,
                  endOffset: firstUse.endOffset,
                  originalText: firstUse.token,
                  replacementText: replacement,
                  description: `复用${otherDomainLabel}全称，展开为「${replacement}」`,
                }
              : undefined,
        });
      }
    }
  }

  // 3. Candidate ambiguous expansions (same acronym -> multiple distinct normalized full names across doc)
  const defsByAcrAll = new Map<string, AcronymDefinitionRecord[]>();
  for (const d of definitions) {
    const list = defsByAcrAll.get(d.acronym) || [];
    list.push(d);
    defsByAcrAll.set(d.acronym, list);
  }
  for (const [acr, list] of defsByAcrAll.entries()) {
    const uniqueMeanings = new Map<string, AcronymDefinitionRecord>();
    for (const d of list) {
      if (!uniqueMeanings.has(d.normalizedFullName)) {
        uniqueMeanings.set(d.normalizedFullName, d);
      }
    }
    if (uniqueMeanings.size > 1) {
      const candidates = [...uniqueMeanings.values()].map((c) => ({
        fullName: c.fullName,
        domain: c.domain,
        file: c.file,
        line: c.line,
      }));
      const second = candidates[1];
      const entry = fileCache.get(second.file)!;
      issues.push({
        id: `ambig-${acr}-${second.file}-${second.line}`,
        kind: 'ambiguous_expansion',
        severity: 'error',
        domain: second.domain,
        acronym: acr,
        title: `候选同缩写多义：${acr}`,
        detail: `同一缩写 ${acr} 对应了 ${candidates.length} 个不同全称：${candidates
          .map((c) => `「${c.fullName}」(${c.domain === 'abstract' ? '摘要' : '正文'} ${c.file}:L${c.line})`)
          .join('；')}。请人工核对是否冲突。`,
        file: second.file,
        line: second.line,
        col: 1,
        snippet: getLineSnippet(entry.lines, second.line),
        suggestion: `建议统一 ${acr} 的全称含义，或为不同概念改用区分度更高的缩写，避免审稿人歧义。`,
        fixable: false,
        candidates,
      });
    }
  }

  // Sort issues cleanly: abstract first, then body; then file & line
  const domainOrder: Record<AcronymDomain, number> = {abstract: 0, body: 1};
  issues.sort(
    (a, b) =>
      domainOrder[a.domain] - domainOrder[b.domain] ||
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.col - b.col,
  );

  const fileVersions: Record<string, string> = {};
  for (const rel of scannedFiles) {
    const e = fileCache.get(rel);
    if (e) fileVersions[rel] = e.version;
  }

  const byKind: Record<AcronymIssueKind, number> = {
    repeated_expansion: 0,
    undefined_or_forward: 0,
    ambiguous_expansion: 0,
  };
  const byDomain: Record<AcronymDomain, number> = {abstract: 0, body: 0};
  let fixable = 0;
  for (const i of issues) {
    byKind[i.kind]++;
    byDomain[i.domain]++;
    if (i.fixable) fixable++;
  }

  return {
    projectRoot,
    mainTex: mainTexRel,
    scannedFiles: [...scannedFiles],
    fileVersions,
    hasAbstract,
    definitions,
    issues,
    summary: {
      total: issues.length,
      fixable,
      byKind,
      byDomain,
    },
    scannedAt: new Date().toISOString(),
  };
}

function extractLocalContext(
  raw: string,
  startOffset: number,
  endOffset: number,
  maxSide = 82,
): {contextBefore: string; contextAfter: string} {
  // Look backward within the same paragraph (stop at blank line \n\n)
  const rawBeforeStart = Math.max(0, startOffset - maxSide - 24);
  let beforeSlice = raw.slice(rawBeforeStart, startOffset);
  const lastBlank = beforeSlice.lastIndexOf('\n\n');
  let truncatedBefore = rawBeforeStart > 0;
  if (lastBlank >= 0) {
    beforeSlice = beforeSlice.slice(lastBlank + 2);
    truncatedBefore = false;
  }
  beforeSlice = beforeSlice.replace(/\r?\n/g, ' ').replace(/\s{2,}/g, ' ');
  if (beforeSlice.length > maxSide) {
    beforeSlice = beforeSlice.slice(beforeSlice.length - maxSide);
    truncatedBefore = true;
    const firstSpace = beforeSlice.indexOf(' ');
    if (firstSpace > 0 && firstSpace < 18) {
      beforeSlice = beforeSlice.slice(firstSpace + 1);
    }
  }
  // Prefer starting at sentence boundary if one exists early in the window
  const contextBefore = (truncatedBefore ? '…' : '') + beforeSlice.replace(/^\s+/, '');

  // Look forward within the same paragraph
  const rawAfterEnd = Math.min(raw.length, endOffset + maxSide + 24);
  let afterSlice = raw.slice(endOffset, rawAfterEnd);
  const nextBlank = afterSlice.indexOf('\n\n');
  let truncatedAfter = rawAfterEnd < raw.length;
  if (nextBlank >= 0) {
    afterSlice = afterSlice.slice(0, nextBlank);
    truncatedAfter = false;
  }
  afterSlice = afterSlice.replace(/\r?\n/g, ' ').replace(/\s{2,}/g, ' ');
  if (afterSlice.length > maxSide) {
    afterSlice = afterSlice.slice(0, maxSide);
    truncatedAfter = true;
    const lastSpace = afterSlice.lastIndexOf(' ');
    if (lastSpace > maxSide - 20 && lastSpace > 10) {
      afterSlice = afterSlice.slice(0, lastSpace);
    }
  }
  const contextAfter = afterSlice.replace(/\s+$/, '') + (truncatedAfter ? '…' : '');
  return {contextBefore, contextAfter};
}

export class AcronymService {
  private proposals = new Map<string, StoredFixProposal>();

  constructor(private files: FileWorkspace) {}

  scanProject(projectId: string, mainTex?: string): AcronymScanReport {
    const project = this.files.project(projectId);
    const allTex = discoverTexFilesInProject(project.root);
    const selectedMain = chooseMainTex(project.root, allTex, mainTex);
    return scanAcronymsInFiles(project.root, selectedMain, {includeOtherTexFiles: true});
  }

  previewFix(params: {
    projectId: string;
    fileVersions: Record<string, string>;
    fixes: Array<{
      issueId: string;
      domain?: AcronymDomain;
      kind?: AcronymIssueKind;
      acronym?: string;
      fix: AcronymFix;
    }>;
  }): AcronymFixPreview {
    const {projectId, fileVersions, fixes} = params;
    this.files.project(projectId);
    if (!Array.isArray(fixes) || fixes.length === 0) {
      throw Error('请先勾选至少一条支持一键修复的缩写问题。');
    }

    // Group fixes by file
    const byFile = new Map<
      string,
      Array<{
        issueId: string;
        domain?: AcronymDomain;
        kind?: AcronymIssueKind;
        acronym?: string;
        fix: AcronymFix;
      }>
    >();
    for (const item of fixes) {
      if (!item?.fix?.file) continue;
      const list = byFile.get(item.fix.file) || [];
      list.push(item);
      byFile.set(item.fix.file, list);
    }

    const previewFiles: AcronymFileDiffPreview[] = [];
    const proposalFiles: StoredFixProposal['files'] = [];
    const proposalItems: StoredFixProposal['items'] = [];
    const previewItemsRaw: Omit<AcronymFixPreviewItem, 'index'>[] = [];
    const appliedIssueIds: string[] = [];
    const skippedIssueIds: string[] = [];

    for (const [relFile, fileFixes] of byFile.entries()) {
      const current = this.files.read(projectId, relFile);
      const expectedVersion = fileVersions?.[relFile];
      if (!expectedVersion || current.version !== expectedVersion) {
        const err: any = Error(
          `文件「${relFile}」在扫描后已被外部修改（版本哈希不一致），为防覆盖已拒绝生成差异，请重新扫描。`,
        );
        err.status = 409;
        throw err;
      }

      // Sort edits descending by startOffset and reject overlaps
      const sorted = [...fileFixes].sort((a, b) => b.fix.startOffset - a.fix.startOffset);
      let nextContent = current.content;
      let lastAppliedStart = Number.POSITIVE_INFINITY;
      let editCount = 0;

      for (const item of sorted) {
        const {startOffset, endOffset, originalText, replacementText} = item.fix;
        if (
          startOffset < 0 ||
          endOffset > nextContent.length ||
          startOffset >= endOffset ||
          endOffset > lastAppliedStart
        ) {
          skippedIssueIds.push(item.issueId);
          continue;
        }
        const actualSlice = nextContent.slice(startOffset, endOffset);
        if (actualSlice !== originalText) {
          skippedIssueIds.push(item.issueId);
          continue;
        }
        const {line, col} = lineAndColAt(current.content, startOffset);
        const {contextBefore, contextAfter} = extractLocalContext(
          current.content,
          startOffset,
          endOffset,
        );
        previewItemsRaw.push({
          issueId: item.issueId,
          file: relFile,
          line: item.fix.line || line,
          col,
          domain: item.domain,
          kind: item.kind,
          acronym: item.acronym,
          description:
            item.fix.description || `将「${originalText}」替换为「${replacementText}」`,
          originalText,
          replacementText,
          contextBefore,
          contextAfter,
          startOffset,
          endOffset,
        });
        proposalItems.push({
          issueId: item.issueId,
          file: relFile,
          fix: item.fix,
        });

        nextContent =
          nextContent.slice(0, startOffset) + replacementText + nextContent.slice(endOffset);
        lastAppliedStart = startOffset;
        appliedIssueIds.push(item.issueId);
        editCount++;
      }

      if (editCount === 0 || nextContent === current.content) continue;

      const unifiedDiff = createTwoFilesPatch(
        `a/${relFile}`,
        `b/${relFile}`,
        current.content,
        nextContent,
        '磁盘原版',
        '缩写修复版',
        {context: 3},
      );
      let addedLines = 0;
      let removedLines = 0;
      for (const part of diffLines(current.content, nextContent)) {
        const count = part.count || 0;
        if (part.added) addedLines += count;
        else if (part.removed) removedLines += count;
      }

      previewFiles.push({
        file: relFile,
        beforeVersion: current.version,
        editCount,
        addedLines,
        removedLines,
        before: current.content,
        after: nextContent,
        unifiedDiff,
      });
      proposalFiles.push({
        file: relFile,
        beforeVersion: current.version,
        before: current.content,
        after: nextContent,
      });
    }

    if (previewFiles.length === 0) {
      throw Error('所选修复项未产生有效文本差异或位置已失效，请重新扫描。');
    }

    // Sort per-item preview cards in natural reading order (file -> line -> offset)
    previewItemsRaw.sort(
      (a, b) =>
        a.file.localeCompare(b.file) || a.line - b.line || a.startOffset - b.startOffset,
    );
    const items: AcronymFixPreviewItem[] = previewItemsRaw.map((item, idx) => ({
      index: idx + 1,
      ...item,
    }));

    if (this.proposals.size >= 50) this.proposals.clear();
    const proposalId = randomUUID();
    this.proposals.set(proposalId, {
      id: proposalId,
      projectId,
      created: Date.now(),
      files: proposalFiles,
      items: proposalItems,
    });

    return {
      proposalId,
      projectId,
      items,
      files: previewFiles,
      appliedIssueIds: items.map((i) => i.issueId),
      skippedIssueIds,
      createdAt: new Date().toISOString(),
    };
  }

  applyFix(params: {
    projectId: string;
    proposalId: string;
    confirm: boolean;
    selectedIssueIds?: string[];
  }): {
    ok: true;
    snapshotId: string;
    snapshotDir: string;
    appliedIssueIds: string[];
    updatedFiles: Array<{file: string; version: string}>;
  } {
    if (params.confirm !== true) {
      throw Error('必须由用户显式确认差异后才能写回磁盘文件。');
    }
    const proposal = this.proposals.get(params.proposalId);
    if (!proposal || proposal.projectId !== params.projectId) {
      throw Error('修复预览不存在或已失效，请重新生成差异预览。');
    }
    if (Date.now() - proposal.created > 15 * 60 * 1000) {
      this.proposals.delete(params.proposalId);
      throw Error('修复预览已超过 15 分钟有效期，请重新扫描并预览。');
    }

    const project = this.files.project(params.projectId);

    // Determine effective files & target content (supporting subset selection in preview UI)
    let filesToWrite: Array<{
      file: string;
      beforeVersion: string;
      before: string;
      after: string;
    }> = proposal.files;
    let appliedIssueIds = proposal.items.map((i) => i.issueId);

    if (Array.isArray(params.selectedIssueIds)) {
      const selectedSet = new Set(params.selectedIssueIds.map(String));
      const chosenItems = proposal.items.filter((i) => selectedSet.has(i.issueId));
      if (chosenItems.length === 0) {
        throw Error('请至少保留一项勾选的缩写修复。');
      }
      const fileLookup = new Map(proposal.files.map((f) => [f.file, f]));
      const byFile = new Map<string, Array<{issueId: string; fix: AcronymFix}>>();
      for (const item of chosenItems) {
        const list = byFile.get(item.file) || [];
        list.push({issueId: item.issueId, fix: item.fix});
        byFile.set(item.file, list);
      }

      filesToWrite = [];
      appliedIssueIds = [];
      for (const [relFile, list] of byFile.entries()) {
        const base = fileLookup.get(relFile);
        if (!base) continue;
        const sorted = [...list].sort((a, b) => b.fix.startOffset - a.fix.startOffset);
        let nextContent = base.before;
        let lastStart = Number.POSITIVE_INFINITY;
        for (const entry of sorted) {
          const {startOffset, endOffset, originalText, replacementText} = entry.fix;
          if (
            startOffset < 0 ||
            endOffset > nextContent.length ||
            startOffset >= endOffset ||
            endOffset > lastStart
          ) {
            continue;
          }
          if (nextContent.slice(startOffset, endOffset) !== originalText) continue;
          nextContent =
            nextContent.slice(0, startOffset) + replacementText + nextContent.slice(endOffset);
          lastStart = startOffset;
          appliedIssueIds.push(entry.issueId);
        }
        if (nextContent !== base.before) {
          filesToWrite.push({
            file: relFile,
            beforeVersion: base.beforeVersion,
            before: base.before,
            after: nextContent,
          });
        }
      }
      if (filesToWrite.length === 0) {
        throw Error('所选修复项未产生有效修改，请重新生成差异预览。');
      }
    }

    // Phase 1: Verify ALL files' disk versions match before writing ANY file!
    for (const f of filesToWrite) {
      const current = this.files.read(params.projectId, f.file);
      if (current.version !== f.beforeVersion) {
        const err: any = Error(
          `写盘已中止：文件「${f.file}」在预览后已被外部修改（版本哈希冲突），请重新扫描后再确认写入。`,
        );
        err.status = 409;
        throw err;
      }
    }

    // Phase 2: Save snapshots of all files first
    const snapshotId = `acronym-${proposal.id}`;
    const snapshotDir = join(this.files.data, 'snapshots', snapshotId);
    mkdirSync(snapshotDir, {recursive: true});
    const metadata: Array<{file: string; beforeVersion: string; afterVersion?: string; snapshotFile: string}> = [];

    for (let idx = 0; idx < filesToWrite.length; idx++) {
      const f = filesToWrite[idx];
      const snapName = `${idx}-${f.file.replace(/[\\/]/g, '__')}.before.txt`;
      writeFileSync(join(snapshotDir, snapName), f.before, 'utf8');
      metadata.push({file: f.file, beforeVersion: f.beforeVersion, snapshotFile: snapName});
    }

    // Phase 3: Atomic write each file
    const updatedFiles: Array<{file: string; version: string}> = [];
    for (let idx = 0; idx < filesToWrite.length; idx++) {
      const f = filesToWrite[idx];
      const absTarget = safePath(project.root, f.file);
      const tempPath = join(dirname(absTarget), `.acronym-save-${randomUUID()}`);
      writeFileSync(tempPath, f.after, 'utf8');
      renameSync(tempPath, absTarget);
      const fresh = this.files.read(params.projectId, f.file);
      metadata[idx].afterVersion = fresh.version;
      updatedFiles.push({file: f.file, version: fresh.version});
    }

    writeFileSync(
      join(snapshotDir, 'metadata.json'),
      JSON.stringify(
        {
          kind: 'acronym-batch-fix',
          snapshotId,
          proposalId: proposal.id,
          projectId: params.projectId,
          project: project.root,
          appliedIssueIds,
          at: new Date().toISOString(),
          files: metadata,
        },
        null,
        2,
      ),
      'utf8',
    );

    this.proposals.delete(params.proposalId);
    return {
      ok: true,
      snapshotId,
      snapshotDir,
      appliedIssueIds,
      updatedFiles,
    };
  }

  revertSnapshot(params: {
    projectId: string;
    snapshotId: string;
    confirm: boolean;
  }): {
    ok: true;
    revertedFiles: Array<{file: string; version: string}>;
  } {
    if (params.confirm !== true) {
      throw Error('必须由用户确认后才能从快照撤销修改。');
    }
    const cleanId = String(params.snapshotId || '').trim();
    if (!/^acronym-[a-zA-Z0-9-]+$/.test(cleanId)) {
      throw Error('快照标识无效。');
    }
    const project = this.files.project(params.projectId);
    const snapshotDir = join(this.files.data, 'snapshots', cleanId);
    const metaPath = join(snapshotDir, 'metadata.json');
    if (!existsSync(metaPath)) {
      throw Error('未找到对应的缩写修复快照。');
    }
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    if (meta.project !== project.root) {
      throw Error('该快照不属于当前项目，已拒绝撤销。');
    }
    const filesMeta: Array<{file: string; afterVersion?: string; snapshotFile: string}> =
      Array.isArray(meta.files) ? meta.files : [];
    if (filesMeta.length === 0) {
      throw Error('快照记录为空，无法撤销。');
    }

    // Verify files haven't been externally modified after our acronym apply
    for (const item of filesMeta) {
      if (item.afterVersion) {
        const current = this.files.read(params.projectId, item.file);
        if (current.version !== item.afterVersion) {
          const err: any = Error(
            `撤销已中止：文件「${item.file}」在修复后又被修改过，为防丢失后续改动已停止自动回滚。`,
          );
          err.status = 409;
          throw err;
        }
      }
    }

    const revertedFiles: Array<{file: string; version: string}> = [];
    for (const item of filesMeta) {
      const snapFile = join(snapshotDir, item.snapshotFile);
      if (!existsSync(snapFile)) throw Error(`快照备份文件缺失：${item.snapshotFile}`);
      const originalContent = readFileSync(snapFile, 'utf8');
      const absTarget = safePath(project.root, item.file);
      const tempPath = join(dirname(absTarget), `.acronym-revert-${randomUUID()}`);
      writeFileSync(tempPath, originalContent, 'utf8');
      renameSync(tempPath, absTarget);
      const fresh = this.files.read(params.projectId, item.file);
      revertedFiles.push({file: item.file, version: fresh.version});
    }

    return {ok: true, revertedFiles};
  }
}
