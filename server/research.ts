import {execFile} from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {basename, dirname, extname, join, relative, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {scanTex} from './core.ts';
import {inside, safePath, sensitive} from './files.ts';

export type AuditSeverity = 'error' | 'warning' | 'info';
export type AuditCategory = 'acronym' | 'crossref' | 'bibtex' | 'pdf' | 'privacy';

export type AuditIssue = {
  id: string;
  severity: AuditSeverity;
  category: AuditCategory;
  title: string;
  detail: string;
  file?: string;
  line?: number;
  snippet?: string;
};

export type PdfFontInfo = {
  name: string;
  type: string;
  encoding: string;
  embedded: boolean;
  subset: boolean;
};

export type PdfSummary = {
  file: string;
  pages?: number;
  pdfVersion?: string;
  pageSizePts?: {width: number; height: number};
  pageSizeInches?: {width: number; height: number};
  encrypted?: boolean;
  fileSizeBytes: number;
  fonts: PdfFontInfo[];
  unembeddedCount: number;
  type3Count: number;
  error?: string;
};

export type AuditReport = {
  projectRoot: string;
  mainTex: string;
  texFiles: string[];
  bibFiles: string[];
  pdfFiles: PdfSummary[];
  epsFiles: string[];
  summary: {
    total: number;
    error: number;
    warning: number;
    info: number;
    byCategory: Record<AuditCategory, number>;
  };
  issues: AuditIssue[];
  tools: {pdfinfo: boolean; pdffonts: boolean};
  generatedAt: string;
};

export type CompileDiagnostic = {
  severity: 'error' | 'warning' | 'overfull';
  file?: string;
  line?: number;
  message: string;
};

export type CompileResult = {
  buildId: string;
  ok: boolean;
  mainTex: string;
  engine: string;
  durationMs: number;
  isolatedDir: string;
  pdfUrl?: string;
  pdfFileName?: string;
  pdfInfo?: {
    pages?: number;
    pdfVersion?: string;
    fileSizeBytes: number;
  };
  diagnostics: CompileDiagnostic[];
  counts: {errors: number; warnings: number; overfull: number};
  logTail: string;
  fullLog: string;
  completedAt: string;
};

export type FigureCandidate = {
  path: string;
  name: string;
  sizeBytes: number;
  existingPdf?: {
    path: string;
    sizeBytes: number;
    widthIn?: number;
    heightIn?: number;
    pdfVersion?: string;
  };
  existingEps?: string;
};

export type ExportedFigureResult = {
  sourceFig: string;
  outputPdfName: string;
  pdfUrl: string;
  isolatedPath: string;
  ok: boolean;
  error?: string;
  before?: {
    path: string;
    widthIn?: number;
    heightIn?: number;
    fileSizeBytes: number;
  };
  after?: {
    widthIn?: number;
    heightIn?: number;
    pdfVersion?: string;
    fileSizeBytes: number;
    fontCount: number;
    allEmbedded: boolean;
    fonts: string[];
  };
};

export type MatlabExportResult = {
  jobId: string;
  ok: boolean;
  matlabAvailable: boolean;
  matlabPath?: string;
  template: 'ieee-single' | 'ieee-double';
  widthIn: number;
  heightIn: number;
  fontSize: number;
  isolatedDir: string;
  durationMs: number;
  results: ExportedFigureResult[];
  log: string;
  error?: string;
  completedAt: string;
};

export type ToolchainStatus = {
  latexmk: string | null;
  pdflatex: string | null;
  bibtex: string | null;
  pdffonts: string | null;
  pdfinfo: string | null;
  pdfcrop: string | null;
  matlab: string | null;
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
  'MMSE', 'ZF', 'MRT', 'RIS', 'STAR-RIS', 'SWIPT', 'MA', 'FPA', 'BS',
  'QoS', 'RF', 'EH', 'ID', 'PS', 'TS', 'WMMSE', 'BCD', 'SCA', 'SDR',
  'SOCP', 'KKT', 'AO', 'WSR', 'LoS', 'NLoS', 'AoA', 'AoD', 'IoT',
  'AWGN', 'CDF', 'DRL', 'BER', 'MSE', 'SVD', 'EVD', 'SDP', 'OFDM',
  'NOMA', 'IRS', 'UAV', 'IRS', 'ADC', 'DAC', 'ADC', 'ULA', 'UPA',
  'MISO', 'SIMO', 'SISO', 'SIC', 'MRC', 'LMMSE', 'LS', 'CRB', 'ISAC',
]);

function execTool(
  cmd: string,
  args: string[],
  options: {cwd?: string; timeout?: number} = {},
): Promise<{code: number; stdout: string; stderr: string}> {
  return new Promise((resolvePromise) => {
    execFile(
      cmd,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeout ?? 15000,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({code: 0, stdout: stdout || '', stderr: stderr || ''});
          return;
        }
        const errCode = typeof (error as any).code === 'number' ? (error as any).code : 1;
        resolvePromise({
          code: errCode,
          stdout: stdout || '',
          stderr: (stderr || '') + (error.message && !stderr ? '\n' + error.message : ''),
        });
      },
    );
  });
}

function findExecutableOnPath(name: string): Promise<string | null> {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  return execTool(finder, [name], {timeout: 5000}).then((r) => {
    if (r.code !== 0) return null;
    const first = r.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    return first || null;
  });
}

export async function findMatlabExecutable(): Promise<string | null> {
  const envBin = process.env.MATLAB_BIN;
  if (envBin && existsSync(envBin)) return envBin;
  const candidates = [
    'D:\\Program Files\\matlab2023a\\bin\\matlab.exe',
    'D:\\Program Files\\MATLAB\\R2023a\\bin\\matlab.exe',
    'C:\\Program Files\\MATLAB\\R2023a\\bin\\matlab.exe',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  for (const base of ['D:\\Program Files\\MATLAB', 'C:\\Program Files\\MATLAB']) {
    if (!existsSync(base)) continue;
    try {
      const dirs = readdirSync(base, {withFileTypes: true})
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort()
        .reverse();
      for (const dir of dirs) {
        const exe = join(base, dir, 'bin', 'matlab.exe');
        if (existsSync(exe)) return exe;
      }
    } catch {
      // ignore unreadable install dir
    }
  }
  return findExecutableOnPath('matlab');
}

export async function detectToolchain(): Promise<ToolchainStatus> {
  const [latexmk, pdflatex, bibtex, pdffonts, pdfinfo, pdfcrop, matlab] = await Promise.all([
    findExecutableOnPath('latexmk'),
    findExecutableOnPath('pdflatex'),
    findExecutableOnPath('bibtex'),
    findExecutableOnPath('pdffonts'),
    findExecutableOnPath('pdfinfo'),
    findExecutableOnPath('pdfcrop'),
    findMatlabExecutable(),
  ]);
  return {latexmk, pdflatex, bibtex, pdffonts, pdfinfo, pdfcrop, matlab};
}

export function walkProjectFiles(
  projectRoot: string,
  extensions: Set<string>,
  maxDepth = 4,
): string[] {
  const found: string[] = [];
  const visit = (dir: string, depth: number) => {
    if (depth > maxDepth || found.length >= 500) return;
    let entries;
    try {
      entries = readdirSync(dir, {withFileTypes: true});
    } catch {
      return;
    }
    for (const d of entries) {
      if (sensitive(d.name) || SKIP_DIRS.has(d.name)) continue;
      if (d.isSymbolicLink()) continue;
      const full = join(dir, d.name);
      if (d.isDirectory()) {
        // Avoid recursing into nested git repos or npm apps inside a paper directory
        if (depth > 0 && (existsSync(join(full, 'package.json')) || existsSync(join(full, '.git')))) {
          continue;
        }
        visit(full, depth + 1);
      } else if (d.isFile()) {
        const ext = extname(d.name).toLowerCase();
        if (extensions.has(ext)) {
          found.push(relative(projectRoot, full).replaceAll('\\', '/'));
        }
      }
    }
  };
  visit(projectRoot, 0);
  return found.sort((a, b) => a.localeCompare(b));
}

export function selectMainTex(projectRoot: string, texFiles: string[], preferred?: string): string {
  if (preferred && texFiles.includes(preferred)) return preferred;
  const withDocClass = texFiles.filter((rel) => {
    try {
      const content = readFileSync(join(projectRoot, rel), 'utf8');
      return /\\documentclass\b/.test(content);
    } catch {
      return false;
    }
  });
  const pool = withDocClass.length ? withDocClass : texFiles;
  if (!pool.length) return '';
  const rootLevel = pool.filter((f) => !f.includes('/'));
  const candidates = rootLevel.length ? rootLevel : pool;
  return candidates.sort((a, b) => {
    const aMain = /main/i.test(a) ? 0 : 1;
    const bMain = /main/i.test(b) ? 0 : 1;
    if (aMain !== bMain) return aMain - bMain;
    return statSync(join(projectRoot, b)).size - statSync(join(projectRoot, a)).size;
  })[0];
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

function getLineSnippet(lines: string[], lineNumber: number): string {
  const raw = lines[lineNumber - 1] ?? '';
  return raw.trim().slice(0, 140);
}

function stripCommentsPreserveLines(tex: string): string {
  return tex
    .split('\n')
    .map((line) => {
      let out = '';
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '%' && (i === 0 || line[i - 1] !== '\\')) {
          break;
        }
        out += line[i];
      }
      return out;
    })
    .join('\n');
}

export function parseBibEntries(bibContent: string): {
  key: string;
  type: string;
  line: number;
  fields: Record<string, string>;
}[] {
  const entries: {key: string; type: string; line: number; fields: Record<string, string>}[] = [];
  const headerRe = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,/g;
  let match: RegExpExecArray | null;
  while ((match = headerRe.exec(bibContent)) !== null) {
    const type = match[1].toLowerCase();
    if (['comment', 'preamble', 'string'].includes(type)) continue;
    const key = match[2].trim();
    const startLine = lineNumberAt(bibContent, match.index);
    // Find balanced closing brace for this entry
    let depth = 1;
    let i = match.index + match[0].length;
    while (i < bibContent.length && depth > 0) {
      if (bibContent[i] === '{') depth++;
      else if (bibContent[i] === '}') depth--;
      i++;
    }
    const body = bibContent.slice(match.index + match[0].length, Math.max(match.index + match[0].length, i - 1));
    const fields: Record<string, string> = {};
    // Parse top-level field = {val} or "val" or bareword
    let pos = 0;
    while (pos < body.length) {
      while (pos < body.length && /[\s,]/.test(body[pos])) pos++;
      const nameMatch = /^([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*/.exec(body.slice(pos));
      if (!nameMatch) {
        pos++;
        continue;
      }
      const fieldName = nameMatch[1].toLowerCase();
      pos += nameMatch[0].length;
      let val = '';
      if (body[pos] === '{') {
        let d = 0;
        const start = pos + 1;
        while (pos < body.length) {
          if (body[pos] === '{') d++;
          else if (body[pos] === '}') {
            d--;
            if (d === 0) {
              val = body.slice(start, pos);
              pos++;
              break;
            }
          }
          pos++;
        }
      } else if (body[pos] === '"') {
        pos++;
        const start = pos;
        while (pos < body.length && !(body[pos] === '"' && body[pos - 1] !== '\\')) pos++;
        val = body.slice(start, pos);
        pos++;
      } else {
        const start = pos;
        while (pos < body.length && body[pos] !== ',' && body[pos] !== '\n') pos++;
        val = body.slice(start, pos).trim();
      }
      fields[fieldName] = val.trim();
    }
    entries.push({key, type, line: startLine, fields});
    headerRe.lastIndex = i;
  }
  return entries;
}

export function auditAcronymsInTex(tex: string, file: string): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const cleaned = stripCommentsPreserveLines(tex);
  const rawLines = tex.split('\n');

  // Determine main body start (after \end{abstract}, or \begin{document})
  const docStart = cleaned.search(/\\begin\{document\}/);
  const absEndMatch = /\\end\{abstract\}/.exec(cleaned);
  const bodyStartOffset = absEndMatch
    ? absEndMatch.index + absEndMatch[0].length
    : docStart >= 0
      ? docStart
      : 0;

  // Exclude bibliography & keywords block from acronym scan while preserving exact line offsets
  const bibStart = cleaned.search(/\\bibliographystyle\b|\\bibliography\b|\\begin\{thebibliography\}/);
  const scanEnd = bibStart > bodyStartOffset ? bibStart : cleaned.length;
  const mainBodySlice = cleaned
    .slice(bodyStartOffset, scanEnd)
    .replace(/\\begin\{IEEEkeywords\}[\s\S]*?\\end\{IEEEkeywords\}/g, (m) => m.replace(/[^\n]/g, ' '));

  // Build body-only masked string (same character length as mainBodySlice so offsets stay exact!)
  const pieces = scanTex(mainBodySlice);
  let bodyChars = '';
  for (const p of pieces) {
    if (p.kind === 'body') {
      bodyChars += p.text;
    } else {
      bodyChars += p.text.replace(/[^\n]/g, ' ');
    }
  }

  // 1. Find all expansions of the form: "Some Full Term (ACR)" or "(ACRs)"
  const expansions = new Map<string, {line: number; offset: number; matchText: string}[]>();
  const defRe = /([A-Za-z][A-Za-z0-9\-\s]{3,80}?)\s*\(([A-Z][A-Za-z0-9\-]{1,10}?)s?\)/g;
  let dm: RegExpExecArray | null;
  while ((dm = defRe.exec(bodyChars)) !== null) {
    const phrase = dm[1].trim();
    const rawAcr = dm[2].trim();
    // Ignore roman numerals / single-letter / obvious non-acronyms like (I), (II), (a), (b)
    if (/^[IVXLCDM]+$/.test(rawAcr) || rawAcr.length < 2) continue;
    // Require at least 2 uppercase letters (e.g., MA, AP, STAR-RIS, QoS, LoS)
    const upperCount = (rawAcr.match(/[A-Z]/g) || []).length;
    if (upperCount < 2 && !KNOWN_ACRONYMS.has(rawAcr)) continue;
    // Require phrase to have at least 2 words or hyphenated words
    if (!/[\s\-]/.test(phrase)) continue;

    const absOffset = bodyStartOffset + dm.index;
    const line = lineNumberAt(cleaned, absOffset);
    const list = expansions.get(rawAcr) || [];
    list.push({line, offset: dm.index, matchText: `${phrase.split(/\s+/).slice(-5).join(' ')} (${rawAcr})`});
    expansions.set(rawAcr, list);
  }

  // Also detect definitions in abstract so we know whether it was defined in abstract
  const abstractExpansions = new Set<string>();
  if (absEndMatch) {
    const absStart = cleaned.search(/\\begin\{abstract\}/);
    const absText = absStart >= 0 ? cleaned.slice(absStart, absEndMatch.index) : '';
    let am: RegExpExecArray | null;
    const absRe = /\(([A-Z][A-Za-z0-9\-]{1,10}?)s?\)/g;
    while ((am = absRe.exec(absText)) !== null) {
      abstractExpansions.add(am[1]);
    }
  }

  // Check repeated expansions in main body
  for (const [acr, list] of expansions.entries()) {
    if (list.length > 1) {
      for (let i = 1; i < list.length; i++) {
        issues.push({
          id: `acr-repeat-${acr}-${list[i].line}`,
          severity: 'warning',
          category: 'acronym',
          title: `缩写重复展开：${acr}`,
          detail: `${acr} 已在正文第 ${list[0].line} 行展开，在第 ${list[i].line} 行再次展开全称。`,
          file,
          line: list[i].line,
          snippet: getLineSnippet(rawLines, list[i].line),
        });
      }
    }
  }

  // 2. Check forward use (used before first expansion in main body) & undefined known acronyms
  const candidateAcronyms = new Set<string>([...expansions.keys(), ...KNOWN_ACRONYMS]);
  for (const acr of candidateAcronyms) {
    const escaped = acr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Match standalone acronym (optionally plural 's') not immediately preceded by '('
    const useRe = new RegExp(`(?<![A-Za-z0-9\\-(])${escaped}s?(?![A-Za-z0-9\\-])`, 'g');
    const firstDef = expansions.get(acr)?.[0];
    let firstUse: {offset: number; line: number} | null = null;
    let um: RegExpExecArray | null;
    while ((um = useRe.exec(bodyChars)) !== null) {
      // Skip if this occurrence IS inside the parenthesized definition "(ACR)"
      const prevChar = bodyChars[um.index - 1];
      const nextChar = bodyChars[um.index + um[0].length];
      if (prevChar === '(' && nextChar === ')') continue;
      // Skip if inside a table header or caption definition like "FPA Denotes a Fixed-Position Antenna"
      const lineNum = lineNumberAt(cleaned, bodyStartOffset + um.index);
      const rawLine = rawLines[lineNum - 1] || '';
      if (new RegExp(`\\b${escaped}\\s+denotes\\b`, 'i').test(rawLine)) {
        // Treat explicit "X denotes ..." as a definition
        if (!expansions.has(acr)) {
          expansions.set(acr, [{line: lineNum, offset: um.index, matchText: rawLine.trim()}]);
        }
        continue;
      }
      // Skip hyphenated compound when the shorter acronym is part of a longer defined acronym (e.g., RIS inside STAR-RIS)
      if (
        (prevChar === '-' || nextChar === '-') &&
        [...candidateAcronyms].some((other) => other.length > acr.length && other.includes(acr))
      ) {
        continue;
      }
      firstUse = {offset: um.index, line: lineNum};
      break;
    }

    if (!firstUse) continue;
    const resolvedFirstDef = expansions.get(acr)?.[0];
    if (resolvedFirstDef) {
      if (firstUse.offset < resolvedFirstDef.offset && firstUse.line < resolvedFirstDef.line) {
        issues.push({
          id: `acr-forward-${acr}-${firstUse.line}`,
          severity: 'warning',
          category: 'acronym',
          title: `缩写前向引用：${acr}`,
          detail: `${acr} 在正文第 ${firstUse.line} 行首次使用，但直到第 ${resolvedFirstDef.line} 行才给出全称定义。`,
          file,
          line: firstUse.line,
          snippet: getLineSnippet(rawLines, firstUse.line),
        });
      }
    } else if (KNOWN_ACRONYMS.has(acr)) {
      const inAbsNote = abstractExpansions.has(acr)
        ? '（仅在摘要中展开，IEEE 规范通常要求正文首次出现时再次展开）'
        : '（正文与摘要均未检测到全称定义）';
      issues.push({
        id: `acr-undef-${acr}-${firstUse.line}`,
        severity: abstractExpansions.has(acr) ? 'info' : 'warning',
        category: 'acronym',
        title: `缩写未在正文定义：${acr}`,
        detail: `${acr} 在第 ${firstUse.line} 行使用，但未检测到“全称 (${acr})”形式的定义${inAbsNote}。`,
        file,
        line: firstUse.line,
        snippet: getLineSnippet(rawLines, firstUse.line),
      });
    }
  }

  return issues;
}

export function auditCrossRefsInTex(
  tex: string,
  file: string,
  bibKeys: Set<string>,
): {issues: AuditIssue[]; citedKeys: Set<string>} {
  const issues: AuditIssue[] = [];
  const cleaned = stripCommentsPreserveLines(tex);
  const rawLines = tex.split('\n');

  const envStack: {env: string; startLine: number; hasLabel: boolean; counter: number}[] = [];
  const envCounters: Record<string, number> = {};
  const labelEnvMap = new Map<string, {line: number; env: string; display: string}>();
  const labels = new Map<string, {line: number; env: string; display: string}>();
  const citedKeys = new Set<string>();
  const referencedLabels = new Set<string>();

  const TRACKED_ENVS: Record<string, string> = {
    table: 'Table',
    'table*': 'Table',
    figure: 'Figure',
    'figure*': 'Figure',
    proposition: 'Proposition',
    theorem: 'Theorem',
    lemma: 'Lemma',
    corollary: 'Corollary',
    remark: 'Remark',
    algorithm: 'Algorithm',
    equation: 'Equation',
    align: 'Equation',
    subequations: 'Equation',
  };

  // Walk tokens in order to track enclosing environment for each \label
  const tokenRe =
    /\\(begin|end)\{([^}]+)\}|\\label\{([^}]+)\}|\\(section|subsection|subsubsection)\*?\{([^}]*)\}/g;
  let tm: RegExpExecArray | null;
  let currentSection = 'Document';
  while ((tm = tokenRe.exec(cleaned)) !== null) {
    const line = lineNumberAt(cleaned, tm.index);
    if (tm[1] === 'begin') {
      const env = tm[2];
      const baseEnv = env.replace(/\*$/, '');
      if (TRACKED_ENVS[env]) {
        envCounters[baseEnv] = (envCounters[baseEnv] || 0) + 1;
      }
      envStack.push({env, startLine: line, hasLabel: false, counter: envCounters[baseEnv] || 0});
    } else if (tm[1] === 'end') {
      const env = tm[2];
      for (let i = envStack.length - 1; i >= 0; i--) {
        if (envStack[i].env === env) {
          const popped = envStack.splice(i, 1)[0];
          const labelType = TRACKED_ENVS[popped.env];
          if (
            labelType &&
            ['Table', 'Figure', 'Proposition', 'Theorem', 'Lemma', 'Corollary', 'Algorithm'].includes(labelType) &&
            !popped.hasLabel
          ) {
            issues.push({
              id: `unlabeled-${popped.env}-${popped.startLine}`,
              severity: 'warning',
              category: 'crossref',
              title: `${labelType} ${popped.counter} 缺少 \\label 标签`,
              detail: `第 ${popped.startLine} 行的 ${labelType} ${popped.counter}（\\begin{${popped.env}}）未定义 \\label{...}，无法通过交叉引用自动编号。`,
              file,
              line: popped.startLine,
              snippet: getLineSnippet(rawLines, popped.startLine),
            });
          }
          break;
        }
      }
    } else if (tm[3]) {
      const key = tm[3].trim();
      const enclosing = [...envStack].reverse().find((e) => TRACKED_ENVS[e.env]);
      if (enclosing) enclosing.hasLabel = true;
      const envKind = enclosing ? TRACKED_ENVS[enclosing.env] : currentSection;
      const display = enclosing
        ? `${TRACKED_ENVS[enclosing.env]} ${enclosing.counter}`
        : key.startsWith('sec:')
          ? 'Section'
          : key.startsWith('tab:')
            ? 'Table'
            : key.startsWith('fig:')
              ? 'Figure'
              : key.startsWith('prop:')
                ? 'Proposition'
                : key.startsWith('thm:')
                  ? 'Theorem'
                  : key.startsWith('alg:')
                    ? 'Algorithm'
                    : 'Label';

      if (labels.has(key)) {
        issues.push({
          id: `dup-label-${key}-${line}`,
          severity: 'error',
          category: 'crossref',
          title: `重复标签：\\label{${key}}`,
          detail: `标签 "${key}" 已在第 ${labels.get(key)!.line} 行定义，第 ${line} 行重复定义会导致交叉引用错乱。`,
          file,
          line,
          snippet: getLineSnippet(rawLines, line),
        });
      } else {
        const info = {line, env: envKind, display};
        labels.set(key, info);
        labelEnvMap.set(key, info);
      }
    } else if (tm[4]) {
      currentSection = 'Section';
    }
  }

  // Scan all \cite* and \ref* commands
  const refRe =
    /\\(cite[a-zA-Z]*|ref|eqref|pageref|autoref|cref|Cref|nameref)\*?(?:\[[^\]]*\])*\{([^}]+)\}/g;
  let rm: RegExpExecArray | null;
  while ((rm = refRe.exec(cleaned)) !== null) {
    const cmd = rm[1];
    const line = lineNumberAt(cleaned, rm.index);
    const keys = rm[2]
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    if (cmd.startsWith('cite')) {
      for (const k of keys) {
        citedKeys.add(k);
        if (bibKeys.size > 0 && !bibKeys.has(k)) {
          issues.push({
            id: `missing-cite-${k}-${line}`,
            severity: 'error',
            category: 'bibtex',
            title: `缺失参考文献条目：${k}`,
            detail: `第 ${line} 行引用了 \\${cmd}{${k}}，但在项目 .bib 文件中未找到该条目。`,
            file,
            line,
            snippet: getLineSnippet(rawLines, line),
          });
        }
      }
    } else {
      for (const k of keys) {
        referencedLabels.add(k);
        if (!labels.has(k)) {
          issues.push({
            id: `undef-ref-${k}-${line}`,
            severity: 'error',
            category: 'crossref',
            title: `未定义交叉引用：\\${cmd}{${k}}`,
            detail: `第 ${line} 行引用了 "${k}"，但文档中未找到对应的 \\label{${k}}。`,
            file,
            line,
            snippet: getLineSnippet(rawLines, line),
          });
        }
      }
    }
  }

  // Detect unreferenced labels (especially Table / Figure / Proposition / Theorem / Lemma / Algorithm)
  for (const [key, info] of labels.entries()) {
    if (referencedLabels.has(key)) continue;
    const important = ['Table', 'Figure', 'Proposition', 'Theorem', 'Lemma', 'Corollary', 'Algorithm', 'Remark'].includes(
      info.env,
    );
    issues.push({
      id: `unused-label-${key}-${info.line}`,
      severity: important ? 'warning' : 'info',
      category: 'crossref',
      title: `未引用${important ? ` ${info.display}` : '标签'}：${key}`,
      detail: `第 ${info.line} 行定义了 \\label{${key}}（${info.display}），但正文从未通过 \\ref / \\eqref 引用。`,
      file,
      line: info.line,
      snippet: getLineSnippet(rawLines, info.line),
    });
  }

  return {issues, citedKeys};
}

export function auditBibContent(
  bibContent: string,
  file: string,
  citedKeys: Set<string>,
): {issues: AuditIssue[]; keys: Set<string>} {
  const issues: AuditIssue[] = [];
  const entries = parseBibEntries(bibContent);
  const rawLines = bibContent.split('\n');
  const seen = new Map<string, number>();

  const requiredMap: Record<string, string[]> = {
    article: ['author', 'title', 'journal', 'year'],
    inproceedings: ['author', 'title', 'booktitle', 'year'],
    conference: ['author', 'title', 'booktitle', 'year'],
    book: ['title', 'publisher', 'year'],
    phdthesis: ['author', 'title', 'school', 'year'],
    mastersthesis: ['author', 'title', 'school', 'year'],
    techreport: ['author', 'title', 'institution', 'year'],
  };

  for (const entry of entries) {
    if (seen.has(entry.key)) {
      issues.push({
        id: `bib-dup-${entry.key}-${entry.line}`,
        severity: 'error',
        category: 'bibtex',
        title: `重复 BibTeX 键：${entry.key}`,
        detail: `条目 "${entry.key}" 已在第 ${seen.get(entry.key)} 行定义，第 ${entry.line} 行重复。`,
        file,
        line: entry.line,
        snippet: getLineSnippet(rawLines, entry.line),
      });
    } else {
      seen.set(entry.key, entry.line);
    }

    const req = requiredMap[entry.type] || ['author', 'title', 'year'];
    const missing = req.filter((f) => !entry.fields[f]);
    if (entry.type === 'book' && !entry.fields.author && !entry.fields.editor) {
      missing.push('author/editor');
    }
    if (missing.length) {
      issues.push({
        id: `bib-missing-${entry.key}-${entry.line}`,
        severity: 'warning',
        category: 'bibtex',
        title: `BibTeX 缺必填字段：${entry.key}`,
        detail: `@${entry.type}{${entry.key}} 缺少字段：${missing.join(', ')}。`,
        file,
        line: entry.line,
        snippet: getLineSnippet(rawLines, entry.line),
      });
    }

    // Check article missing volume/pages unless early access / arxiv / doi-only note
    if (entry.type === 'article') {
      const note = (entry.fields.note || '').toLowerCase();
      const isEarly = /early access|arxiv|to appear|submitted|preprint/.test(note);
      if (!isEarly && (!entry.fields.pages || !entry.fields.volume)) {
        const lack = [
          !entry.fields.volume ? 'volume' : '',
          !entry.fields.pages ? 'pages' : '',
        ].filter(Boolean);
        issues.push({
          id: `bib-incomplete-${entry.key}-${entry.line}`,
          severity: 'info',
          category: 'bibtex',
          title: `期刊条目信息不完整：${entry.key}`,
          detail: `@article{${entry.key}} 未填写 ${lack.join(' / ')}（若为 Early Access 请确认 note 字段）。`,
          file,
          line: entry.line,
          snippet: getLineSnippet(rawLines, entry.line),
        });
      }
    }

    if (citedKeys.size > 0 && !citedKeys.has(entry.key)) {
      issues.push({
        id: `bib-orphan-${entry.key}-${entry.line}`,
        severity: 'warning',
        category: 'bibtex',
        title: `孤立 BibTeX 条目（未被引用）：${entry.key}`,
        detail: `参考文献 "${entry.key}" 定义在 ${file} 第 ${entry.line} 行，但论文正文从未 \\cite 引用。`,
        file,
        line: entry.line,
        snippet: getLineSnippet(rawLines, entry.line),
      });
    }
  }

  return {issues, keys: new Set(seen.keys())};
}

function redactSensitiveSnippet(line: string): string {
  return line
    .replace(/wxid_[A-Za-z0-9_-]+/gi, 'wxid_***')
    .replace(/([A-Za-z]:[\\/]Users[\\/])([^\\/]+)/gi, '$1<user>');
}

export function auditEpsPrivacy(epsContent: string, file: string): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const headLines = epsContent.split(/\r?\n/).slice(0, 40);
  const pathRe = /(?:[A-Za-z]:[\\/]|\/Users\/|\/home\/|\\\\|xwechat_files|wxid_)/i;
  for (let i = 0; i < headLines.length; i++) {
    const line = headLines[i];
    if (/^%%(Title|For|Author|Creator|CreationDate):/i.test(line) && pathRe.test(line)) {
      const hasWechat = /xwechat_files|wxid_/i.test(line);
      issues.push({
        id: `eps-privacy-${file}-${i + 1}`,
        severity: hasWechat ? 'error' : 'warning',
        category: 'privacy',
        title: `EPS 盲审隐私路径泄露：${basename(file)}`,
        detail: hasWechat
          ? `${file} 第 ${i + 1} 行头部元数据包含本机用户目录与微信路径（%%Title），双盲审稿前必须清理或重新导出 PDF。`
          : `${file} 第 ${i + 1} 行头部元数据包含本机绝对路径，双盲审稿前建议清理。`,
        file,
        line: i + 1,
        snippet: redactSensitiveSnippet(line.trim()).slice(0, 140),
      });
    }
  }
  return issues;
}

export function parsePdfInfoOutput(stdout: string): {
  pages?: number;
  pdfVersion?: string;
  pageSizePts?: {width: number; height: number};
  pageSizeInches?: {width: number; height: number};
  encrypted?: boolean;
} {
  const pagesMatch = /^Pages:\s+(\d+)/m.exec(stdout);
  const versionMatch = /^PDF version:\s+([\d.]+)/m.exec(stdout);
  const encryptedMatch = /^Encrypted:\s+(yes|no)/im.exec(stdout);
  const sizeMatch = /^Page size:\s+([\d.]+)\s*x\s*([\d.]+)\s*pts/m.exec(stdout);
  const pageSizePts = sizeMatch
    ? {width: Number(sizeMatch[1]), height: Number(sizeMatch[2])}
    : undefined;
  const pageSizeInches = pageSizePts
    ? {
        width: Number((pageSizePts.width / 72).toFixed(2)),
        height: Number((pageSizePts.height / 72).toFixed(2)),
      }
    : undefined;
  return {
    pages: pagesMatch ? Number(pagesMatch[1]) : undefined,
    pdfVersion: versionMatch ? versionMatch[1] : undefined,
    pageSizePts,
    pageSizeInches,
    encrypted: encryptedMatch ? encryptedMatch[1].toLowerCase() === 'yes' : undefined,
  };
}

export function parsePdfFontsOutput(stdout: string): PdfFontInfo[] {
  const lines = stdout.split(/\r?\n/);
  const sepIndex = lines.findIndex((l) => /^-{4,}/.test(l.trim()));
  if (sepIndex < 0) return [];
  const fonts: PdfFontInfo[] = [];
  for (let i = sepIndex + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // Columns end with: emb(yes/no) sub(yes/no) uni(yes/no) objectId gen
    const m = /^(.+?)\s+(Type\s+\d[A-Za-z0-9]*|CID\s+Type\s+\d[A-Za-z0-9]*|TrueType|CID\s+TrueType|Type\s+1C|OpenType)\s+(\S+)\s+(yes|no)\s+(yes|no)\s+(yes|no)\s+/i.exec(
      line,
    );
    if (m) {
      fonts.push({
        name: m[1].trim(),
        type: m[2].trim(),
        encoding: m[3].trim(),
        embedded: m[4].toLowerCase() === 'yes',
        subset: m[5].toLowerCase() === 'yes',
      });
    }
  }
  return fonts;
}

export async function inspectPdfFile(
  absPath: string,
  relPath: string,
  hasPdfInfo: boolean,
  hasPdfFonts: boolean,
): Promise<PdfSummary> {
  const fileSizeBytes = existsSync(absPath) ? statSync(absPath).size : 0;
  const summary: PdfSummary = {
    file: relPath,
    fileSizeBytes,
    fonts: [],
    unembeddedCount: 0,
    type3Count: 0,
  };
  if (hasPdfInfo) {
    const infoRes = await execTool('pdfinfo', [absPath], {timeout: 10000});
    if (infoRes.code === 0) {
      Object.assign(summary, parsePdfInfoOutput(infoRes.stdout));
    } else {
      summary.error = 'pdfinfo 读取失败';
    }
  }
  if (hasPdfFonts) {
    const fontRes = await execTool('pdffonts', [absPath], {timeout: 10000});
    if (fontRes.code === 0) {
      summary.fonts = parsePdfFontsOutput(fontRes.stdout);
      summary.unembeddedCount = summary.fonts.filter((f) => !f.embedded).length;
      summary.type3Count = summary.fonts.filter((f) => /Type\s*3/i.test(f.type)).length;
    }
  }
  return summary;
}

export async function auditPaperProject(
  projectRoot: string,
  preferredMainTex?: string,
): Promise<AuditReport> {
  const texFiles = walkProjectFiles(projectRoot, new Set(['.tex']));
  const bibFiles = walkProjectFiles(projectRoot, new Set(['.bib']));
  const epsFiles = walkProjectFiles(projectRoot, new Set(['.eps']));
  const pdfRelFiles = walkProjectFiles(projectRoot, new Set(['.pdf'])).slice(0, 30);

  const mainTex = selectMainTex(projectRoot, texFiles, preferredMainTex);
  const issues: AuditIssue[] = [];

  // Pre-collect all BibTeX keys
  const allBibKeys = new Set<string>();
  const bibContents = new Map<string, string>();
  for (const rel of bibFiles) {
    try {
      const content = readFileSync(join(projectRoot, rel), 'utf8');
      bibContents.set(rel, content);
      for (const e of parseBibEntries(content)) allBibKeys.add(e.key);
    } catch {
      // ignore unreadable bib
    }
  }

  // Audit TeX files (prioritize mainTex; also audit other root/chapter .tex files)
  const allCitedKeys = new Set<string>();
  const texToAudit = mainTex ? [mainTex, ...texFiles.filter((f) => f !== mainTex).slice(0, 10)] : [];
  for (const rel of texToAudit) {
    try {
      const content = readFileSync(join(projectRoot, rel), 'utf8');
      issues.push(...auditAcronymsInTex(content, rel));
      const {issues: refIssues, citedKeys} = auditCrossRefsInTex(content, rel, allBibKeys);
      issues.push(...refIssues);
      for (const k of citedKeys) allCitedKeys.add(k);
    } catch {
      // skip unreadable tex
    }
  }

  // Audit BibTeX files
  for (const [rel, content] of bibContents.entries()) {
    const {issues: bibIssues} = auditBibContent(content, rel, allCitedKeys);
    issues.push(...bibIssues);
  }

  // Audit EPS privacy
  for (const rel of epsFiles) {
    try {
      const abs = join(projectRoot, rel);
      const buf = readFileSync(abs);
      const head = buf.subarray(0, 8192).toString('latin1');
      issues.push(...auditEpsPrivacy(head, rel));
    } catch {
      // ignore
    }
  }

  // Audit PDFs via pdfinfo & pdffonts
  const [pdfinfoPath, pdffontsPath] = await Promise.all([
    findExecutableOnPath('pdfinfo'),
    findExecutableOnPath('pdffonts'),
  ]);
  const hasPdfInfo = !!pdfinfoPath;
  const hasPdfFonts = !!pdffontsPath;
  const pdfFiles: PdfSummary[] = [];

  for (const rel of pdfRelFiles) {
    const summary = await inspectPdfFile(join(projectRoot, rel), rel, hasPdfInfo, hasPdfFonts);
    pdfFiles.push(summary);
    if (summary.encrypted) {
      issues.push({
        id: `pdf-encrypted-${rel}`,
        severity: 'error',
        category: 'pdf',
        title: `PDF 已加密：${basename(rel)}`,
        detail: `${rel} 开启了加密保护，IEEE PDF eXpress / 期刊系统将拒收加密 PDF。`,
        file: rel,
      });
    }
    if (summary.unembeddedCount > 0) {
      const names = summary.fonts
        .filter((f) => !f.embedded)
        .map((f) => f.name)
        .slice(0, 5)
        .join(', ');
      issues.push({
        id: `pdf-unembedded-${rel}`,
        severity: 'error',
        category: 'pdf',
        title: `PDF 存在未嵌入字体：${basename(rel)}`,
        detail: `${rel} 有 ${summary.unembeddedCount} 个字体未嵌入（${names}），可能导致审稿端缺字或乱码。`,
        file: rel,
      });
    }
    if (summary.type3Count > 0) {
      issues.push({
        id: `pdf-type3-${rel}`,
        severity: 'warning',
        category: 'pdf',
        title: `PDF 包含 Type 3 位图字体：${basename(rel)}`,
        detail: `${rel} 检测到 ${summary.type3Count} 个 Type 3 字体，IEEE 投稿规范通常不建议使用位图字体。`,
        file: rel,
      });
    }
    if (summary.pdfVersion) {
      const ver = Number(summary.pdfVersion);
      if (Number.isFinite(ver) && (ver < 1.4 || ver > 1.7)) {
        issues.push({
          id: `pdf-ver-${rel}`,
          severity: 'warning',
          category: 'pdf',
          title: `PDF 版本注意：${basename(rel)} (v${summary.pdfVersion})`,
          detail: `${rel} 的 PDF 版本为 ${summary.pdfVersion}，IEEE PDF eXpress 推荐使用 PDF 1.4–1.7。`,
          file: rel,
        });
      }
    }
  }

  if (!hasPdfInfo || !hasPdfFonts) {
    issues.push({
      id: 'pdf-tools-missing',
      severity: 'info',
      category: 'pdf',
      title: '本机 PDF 检查工具不完整',
      detail: `pdfinfo: ${hasPdfInfo ? '可用' : '未找到'}，pdffonts: ${hasPdfFonts ? '可用' : '未找到'}；字体嵌入深度校验已部分跳过。`,
    });
  }

  // Sort: error > warning > info, then file, then line
  const sevRank: Record<AuditSeverity, number> = {error: 0, warning: 1, info: 2};
  issues.sort(
    (a, b) =>
      sevRank[a.severity] - sevRank[b.severity] ||
      (a.file || '').localeCompare(b.file || '') ||
      (a.line || 0) - (b.line || 0),
  );

  const byCategory: Record<AuditCategory, number> = {
    acronym: 0,
    crossref: 0,
    bibtex: 0,
    pdf: 0,
    privacy: 0,
  };
  let error = 0;
  let warning = 0;
  let info = 0;
  for (const issue of issues) {
    byCategory[issue.category]++;
    if (issue.severity === 'error') error++;
    else if (issue.severity === 'warning') warning++;
    else info++;
  }

  return {
    projectRoot,
    mainTex,
    texFiles,
    bibFiles,
    pdfFiles,
    epsFiles,
    summary: {total: issues.length, error, warning, info, byCategory},
    issues,
    tools: {pdfinfo: hasPdfInfo, pdffonts: hasPdfFonts},
    generatedAt: new Date().toISOString(),
  };
}

const LATEX_COPY_ALLOW_EXT = new Set([
  '.tex', '.bib', '.cls', '.sty', '.bst', '.def', '.cfg', '.clo', '.fd', '.bbx', '.cbx',
  '.pdf', '.eps', '.png', '.jpg', '.jpeg', '.svg', '.tikz', '.pgf', '.csv', '.dat', '.txt',
]);

function copyProjectForLatexBuild(projectRoot: string, destDir: string) {
  mkdirSync(destDir, {recursive: true});
  const copyDir = (src: string, dst: string, depth: number) => {
    if (depth > 4) return;
    for (const d of readdirSync(src, {withFileTypes: true})) {
      if (sensitive(d.name) || SKIP_DIRS.has(d.name)) continue;
      if (d.isSymbolicLink()) continue;
      const srcPath = join(src, d.name);
      const dstPath = join(dst, d.name);
      if (d.isDirectory()) {
        if (depth > 0 && (existsSync(join(srcPath, 'package.json')) || existsSync(join(srcPath, '.git')))) {
          continue;
        }
        mkdirSync(dstPath, {recursive: true});
        copyDir(srcPath, dstPath, depth + 1);
      } else if (d.isFile()) {
        const ext = extname(d.name).toLowerCase();
        // Skip the top-level compiled Main_Document.pdf so we verify fresh compilation output,
        // while keeping figure PDFs in subdirectories!
        if (depth === 0 && ext === '.pdf') continue;
        if (LATEX_COPY_ALLOW_EXT.has(ext)) {
          cpSync(srcPath, dstPath, {preserveTimestamps: true});
        }
      }
    }
  };
  copyDir(projectRoot, destDir, 0);
}

export function parseLatexLog(logText: string, mainTex: string): CompileDiagnostic[] {
  const diagnostics: CompileDiagnostic[] = [];
  const lines = logText.split(/\r?\n/);
  const seen = new Set<string>();
  const add = (d: CompileDiagnostic) => {
    const key = `${d.severity}|${d.file || ''}|${d.line || ''}|${d.message}`;
    if (seen.has(key) || diagnostics.length >= 200) return;
    seen.add(key);
    diagnostics.push(d);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // file-line-error format: ./Main_Document.tex:123: Undefined control sequence.
    const fle = /^\.?\/?([^:\s]+\.tex):(\d+):\s*(.+)$/.exec(line);
    if (fle) {
      add({severity: 'error', file: fle[1], line: Number(fle[2]), message: fle[3].trim()});
      continue;
    }
    if (line.startsWith('! ')) {
      let lineNum: number | undefined;
      for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
        const lm = /^l\.(\d+)\b/.exec(lines[j]);
        if (lm) {
          lineNum = Number(lm[1]);
          break;
        }
      }
      add({severity: 'error', file: mainTex, line: lineNum, message: line.slice(2).trim()});
      continue;
    }
    // Overfull / Underfull hbox or vbox
    const box = /^(Overfull|Underfull)\s+\\(hbox|vbox)\s+(.+?)\s+at lines?\s+(\d+)/.exec(line);
    if (box) {
      add({
        severity: 'overfull',
        file: mainTex,
        line: Number(box[4]),
        message: `${box[1]} \\${box[2]} ${box[3]} (line ${box[4]})`,
      });
      continue;
    }
    // LaTeX / Package / Class warnings
    const warn = /^(LaTeX|Package\s+\S+|Class\s+\S+|natbib)\s+Warning:\s*(.+)$/.exec(line);
    if (warn) {
      let msg = warn[2].trim();
      const next = lines[i + 1] || '';
      if (/^\(\S+\)\s+/.test(next) || /on input line \d+/.test(next)) {
        msg += ' ' + next.trim();
      }
      const lineM = /on input line (\d+)/.exec(msg);
      add({
        severity: 'warning',
        file: mainTex,
        line: lineM ? Number(lineM[1]) : undefined,
        message: `${warn[1]}: ${msg}`,
      });
    }
  }
  return diagnostics;
}

function pruneOldDirs(parent: string, keep = 10) {
  if (!existsSync(parent)) return;
  const dirs = readdirSync(parent, {withFileTypes: true})
    .filter((d) => d.isDirectory())
    .map((d) => ({name: d.name, mtime: statSync(join(parent, d.name)).mtimeMs}))
    .sort((a, b) => b.mtime - a.mtime);
  for (const old of dirs.slice(keep)) {
    try {
      rmSync(join(parent, old.name), {recursive: true, force: true});
    } catch {
      // ignore cleanup error
    }
  }
}

export async function compileLatexIsolated(
  projectRoot: string,
  buildsRoot: string,
  preferredMainTex?: string,
): Promise<CompileResult> {
  const started = Date.now();
  const texFiles = walkProjectFiles(projectRoot, new Set(['.tex']));
  const mainTex = selectMainTex(projectRoot, texFiles, preferredMainTex);
  if (!mainTex) {
    throw Error('当前项目中未找到可编译的 .tex 文件。');
  }
  // Validate mainTex is safely inside projectRoot
  safePath(projectRoot, mainTex);

  const [latexmkPath, pdflatexPath, bibtexPath, pdfinfoPath] = await Promise.all([
    findExecutableOnPath('latexmk'),
    findExecutableOnPath('pdflatex'),
    findExecutableOnPath('bibtex'),
    findExecutableOnPath('pdfinfo'),
  ]);
  if (!latexmkPath && !pdflatexPath) {
    throw Error('本机未检测到 latexmk 或 pdflatex，请先安装 TeX Live 并加入 PATH。');
  }

  mkdirSync(buildsRoot, {recursive: true});
  pruneOldDirs(buildsRoot, 8);

  const buildId = randomUUID().slice(0, 12);
  const isolatedDir = join(buildsRoot, buildId);
  copyProjectForLatexBuild(projectRoot, isolatedDir);

  const mainDir = dirname(join(isolatedDir, mainTex));
  const mainBase = basename(mainTex);
  const stem = mainBase.replace(/\.tex$/i, '');

  let engine = '';
  let combinedLog = '';
  let exitCode = 0;

  // Prefer latexmk if available; fall back to pdflatex + bibtex + pdflatex x2
  if (latexmkPath) {
    engine = 'latexmk -pdf';
    const r = await execTool(
      latexmkPath,
      ['-pdf', '-interaction=nonstopmode', '-file-line-error', mainBase],
      {cwd: mainDir, timeout: 120000},
    );
    exitCode = r.code;
    combinedLog = [r.stdout, r.stderr].filter(Boolean).join('\n');
  } else if (pdflatexPath) {
    engine = 'pdflatex + bibtex';
    const pass1 = await execTool(
      pdflatexPath,
      ['-interaction=nonstopmode', '-file-line-error', mainBase],
      {cwd: mainDir, timeout: 90000},
    );
    combinedLog += pass1.stdout + '\n' + pass1.stderr;
    if (bibtexPath && existsSync(join(mainDir, `${stem}.aux`))) {
      const bib = await execTool(bibtexPath, [stem], {cwd: mainDir, timeout: 45000});
      combinedLog += '\n--- BIBTEX ---\n' + bib.stdout + '\n' + bib.stderr;
    }
    const pass2 = await execTool(
      pdflatexPath,
      ['-interaction=nonstopmode', '-file-line-error', mainBase],
      {cwd: mainDir, timeout: 90000},
    );
    combinedLog += '\n--- PASS 2 ---\n' + pass2.stdout + '\n' + pass2.stderr;
    const pass3 = await execTool(
      pdflatexPath,
      ['-interaction=nonstopmode', '-file-line-error', mainBase],
      {cwd: mainDir, timeout: 90000},
    );
    exitCode = pass3.code;
    combinedLog += '\n--- PASS 3 ---\n' + pass3.stdout + '\n' + pass3.stderr;
  }

  const pdfPath = join(mainDir, `${stem}.pdf`);
  const logPath = join(mainDir, `${stem}.log`);
  const texLogContent = existsSync(logPath) ? readFileSync(logPath, 'latin1') : combinedLog;
  const diagnostics = parseLatexLog(texLogContent + '\n' + combinedLog, mainTex);

  const hasPdf = existsSync(pdfPath) && statSync(pdfPath).size > 0;
  let pdfInfo: CompileResult['pdfInfo'];
  if (hasPdf) {
    const fileSizeBytes = statSync(pdfPath).size;
    if (pdfinfoPath) {
      const infoRes = await execTool(pdfinfoPath, [pdfPath], {timeout: 10000});
      if (infoRes.code === 0) {
        const parsed = parsePdfInfoOutput(infoRes.stdout);
        pdfInfo = {pages: parsed.pages, pdfVersion: parsed.pdfVersion, fileSizeBytes};
      } else {
        pdfInfo = {fileSizeBytes};
      }
    } else {
      pdfInfo = {fileSizeBytes};
    }
  }

  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
  const overfull = diagnostics.filter((d) => d.severity === 'overfull').length;
  const logLines = combinedLog.split(/\r?\n/);
  const logTail = logLines.slice(-80).join('\n');

  const meta = {
    buildId,
    mainTex,
    pdfPath: hasPdf ? pdfPath : undefined,
    pdfFileName: hasPdf ? `${stem}.pdf` : undefined,
    completedAt: new Date().toISOString(),
  };
  writeFileSync(join(isolatedDir, '_build_meta.json'), JSON.stringify(meta, null, 2));

  return {
    buildId,
    ok: hasPdf && exitCode === 0,
    mainTex,
    engine,
    durationMs: Date.now() - started,
    isolatedDir,
    pdfUrl: hasPdf ? `/api/ide/research/builds/${buildId}/pdf` : undefined,
    pdfFileName: hasPdf ? `${stem}.pdf` : undefined,
    pdfInfo,
    diagnostics,
    counts: {errors, warnings, overfull},
    logTail,
    fullLog: combinedLog.slice(-40000),
    completedAt: meta.completedAt,
  };
}

export function resolveBuildPdf(buildsRoot: string, buildId: string): {pdfPath: string; fileName: string} {
  if (!/^[a-zA-Z0-9_-]{6,40}$/.test(buildId)) throw Error('构建 ID 无效。');
  const metaPath = join(buildsRoot, buildId, '_build_meta.json');
  if (!existsSync(metaPath)) throw Error('构建记录不存在或已清理。');
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
  if (!meta.pdfPath || !existsSync(meta.pdfPath)) throw Error('该构建未生成 PDF 文件。');
  const resolved = resolve(meta.pdfPath);
  if (!inside(resolve(buildsRoot, buildId), resolved)) throw Error('PDF 路径越界。');
  return {pdfPath: resolved, fileName: meta.pdfFileName || 'output.pdf'};
}

export async function listProjectFigures(projectRoot: string): Promise<{
  matlabAvailable: boolean;
  matlabPath: string | null;
  figures: FigureCandidate[];
}> {
  const [matlabPath, pdfinfoPath] = await Promise.all([
    findMatlabExecutable(),
    findExecutableOnPath('pdfinfo'),
  ]);
  const figRels = walkProjectFiles(projectRoot, new Set(['.fig']));
  const figures: FigureCandidate[] = [];

  for (const rel of figRels) {
    const abs = join(projectRoot, rel);
    const sizeBytes = statSync(abs).size;
    const stemRel = rel.replace(/\.fig$/i, '');
    const pdfRel = `${stemRel}.pdf`;
    const epsRel = `${stemRel}.eps`;
    let existingPdf: FigureCandidate['existingPdf'];
    const absPdf = join(projectRoot, pdfRel);
    if (existsSync(absPdf) && lstatSync(absPdf).isFile()) {
      const pdfSize = statSync(absPdf).size;
      existingPdf = {path: pdfRel, sizeBytes: pdfSize};
      if (pdfinfoPath) {
        const r = await execTool(pdfinfoPath, [absPdf], {timeout: 8000});
        if (r.code === 0) {
          const parsed = parsePdfInfoOutput(r.stdout);
          existingPdf.widthIn = parsed.pageSizeInches?.width;
          existingPdf.heightIn = parsed.pageSizeInches?.height;
          existingPdf.pdfVersion = parsed.pdfVersion;
        }
      }
    }
    const existingEps = existsSync(join(projectRoot, epsRel)) ? epsRel : undefined;
    figures.push({
      path: rel,
      name: basename(rel),
      sizeBytes,
      existingPdf,
      existingEps,
    });
  }

  return {matlabAvailable: !!matlabPath, matlabPath, figures};
}

export async function exportMatlabFigures(params: {
  projectRoot: string;
  files: string[];
  template: 'ieee-single' | 'ieee-double';
  heightIn?: number;
  fontSize?: number;
  lineWidth?: number;
  exportsRoot: string;
}): Promise<MatlabExportResult> {
  const started = Date.now();
  const template = params.template === 'ieee-double' ? 'ieee-double' : 'ieee-single';
  const widthIn = template === 'ieee-double' ? 7.16 : 3.5;
  const heightIn =
    typeof params.heightIn === 'number' && params.heightIn >= 1.5 && params.heightIn <= 9.5
      ? Number(params.heightIn.toFixed(2))
      : template === 'ieee-double'
        ? 3.2
        : 2.65;
  const fontSize =
    typeof params.fontSize === 'number' && params.fontSize >= 6 && params.fontSize <= 14
      ? Math.round(params.fontSize)
      : template === 'ieee-double'
        ? 9
        : 8;
  const lineWidth =
    typeof params.lineWidth === 'number' && params.lineWidth >= 0.5 && params.lineWidth <= 3
      ? Number(params.lineWidth.toFixed(2))
      : 1.25;

  const jobId = randomUUID().slice(0, 12);
  const matlabPath = await findMatlabExecutable();
  if (!matlabPath) {
    return {
      jobId,
      ok: false,
      matlabAvailable: false,
      template,
      widthIn,
      heightIn,
      fontSize,
      isolatedDir: '',
      durationMs: Date.now() - started,
      results: [],
      log: '',
      error: '本机未检测到 MATLAB（可通过后端环境变量 MATLAB_BIN 指定 matlab.exe 路径）；已优雅降级，未对任何图片进行修改。',
      completedAt: new Date().toISOString(),
    };
  }

  if (!Array.isArray(params.files) || params.files.length === 0 || params.files.length > 20) {
    throw Error('请选择 1 到 20 个项目内的 .fig 文件。');
  }

  const validatedFiles = params.files.map((rel) => {
    if (!/\.fig$/i.test(rel)) throw Error(`仅支持 .fig 文件：${rel}`);
    const abs = safePath(params.projectRoot, rel);
    if (!lstatSync(abs).isFile()) throw Error(`文件不存在：${rel}`);
    return {rel, abs};
  });

  mkdirSync(params.exportsRoot, {recursive: true});
  pruneOldDirs(params.exportsRoot, 10);

  const isolatedDir = join(params.exportsRoot, jobId);
  const inputDir = join(isolatedDir, 'input');
  const outputDir = join(isolatedDir, 'output');
  mkdirSync(inputDir, {recursive: true});
  mkdirSync(outputDir, {recursive: true});

  const manifest: {sourceFig: string; copiedFig: string; outputPdfName: string; outputPdfPath: string}[] = [];
  for (let i = 0; i < validatedFiles.length; i++) {
    const f = validatedFiles[i];
    const safeStem = basename(f.rel, '.fig').replace(/[^a-zA-Z0-9._-]/g, '_');
    const copiedFig = join(inputDir, `${i + 1}_${safeStem}.fig`);
    const outputPdfName = `${safeStem}_${template === 'ieee-double' ? 'double' : 'single'}.pdf`;
    const outputPdfPath = join(outputDir, outputPdfName);
    // Copy .fig to isolated input directory so MATLAB never touches the original project directory
    cpSync(f.abs, copiedFig, {preserveTimestamps: true});
    manifest.push({sourceFig: f.rel, copiedFig, outputPdfName, outputPdfPath});
  }

  const manifestPath = join(isolatedDir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify({widthIn, heightIn, fontSize, lineWidth, items: manifest}, null, 2));

  // Write MATLAB batch export script
  const scriptPath = join(isolatedDir, 'export_ieee.m');
  const matlabScript = [
    `cfg = jsondecode(fileread('${manifestPath.replaceAll('\\', '/').replaceAll("'", "''")}'));`,
    'items = cfg.items;',
    'if isstruct(items) && numel(items) == 1',
    '  items = {items};',
    'elseif isstruct(items)',
    '  tmp = cell(numel(items), 1);',
    '  for k = 1:numel(items), tmp{k} = items(k); end',
    '  items = tmp;',
    'end',
    'W = cfg.widthIn; H = cfg.heightIn; FS = cfg.fontSize; LW = cfg.lineWidth;',
    'for idx = 1:numel(items)',
    '  it = items{idx};',
    '  try',
    "    fig = openfig(it.copiedFig, 'invisible');",
    "    set(fig, 'Color', 'w', 'Units', 'inches', 'Position', [0.5 0.5 W H]);",
    "    set(fig, 'PaperUnits', 'inches', 'PaperSize', [W H], 'PaperPosition', [0 0 W H], 'PaperPositionMode', 'manual');",
    "    axList = findall(fig, 'Type', 'axes');",
    '    for a = 1:numel(axList)',
    "      set(axList(a), 'FontName', 'Times New Roman', 'FontSize', FS, 'Box', 'on');",
    "      set(axList(a), 'LabelFontSizeMultiplier', 1.0, 'TitleFontSizeMultiplier', 1.05);",
    '    end',
    "    txtList = findall(fig, 'Type', 'text');",
    '    for t = 1:numel(txtList)',
    "      try, set(txtList(t), 'FontName', 'Times New Roman', 'FontSize', FS); catch, end",
    '    end',
    "    legList = findall(fig, 'Type', 'legend');",
    '    for l = 1:numel(legList)',
    "      try, set(legList(l), 'FontName', 'Times New Roman', 'FontSize', max(FS - 0.5, 7)); catch, end",
    '    end',
    "    cbList = findall(fig, 'Type', 'colorbar');",
    '    for c = 1:numel(cbList)',
    "      try, set(cbList(c), 'FontName', 'Times New Roman', 'FontSize', FS); catch, end",
    '    end',
    "    lineList = findall(fig, 'Type', 'line');",
    '    for ln = 1:numel(lineList)',
    "      try, curW = get(lineList(ln), 'LineWidth'); if isnumeric(curW) && curW > 0 && curW < LW, set(lineList(ln), 'LineWidth', LW); end; catch, end",
    '    end',
    '    drawnow;',
    "    if exist('exportgraphics', 'file') == 2",
    "      exportgraphics(fig, it.outputPdfPath, 'ContentType', 'vector', 'BackgroundColor', 'white');",
    '    else',
    "      print(fig, it.outputPdfPath, '-dpdf', '-vector', '-painters');",
    '    end',
    '    close(fig);',
    "    fprintf('EXPORT_OK|%s\\n', it.outputPdfName);",
    '  catch ME',
    "    fprintf('EXPORT_ERR|%s|%s\\n', it.outputPdfName, ME.message);",
    '    try, close all force; catch, end',
    '  end',
    'end',
  ].join('\n');
  writeFileSync(scriptPath, matlabScript, 'utf8');

  const batchCmd = `run('${scriptPath.replaceAll('\\', '/').replaceAll("'", "''")}')`;
  const runRes = await execTool(matlabPath, ['-batch', batchCmd], {
    cwd: isolatedDir,
    timeout: 180000,
  });

  const [pdfinfoPath, pdffontsPath] = await Promise.all([
    findExecutableOnPath('pdfinfo'),
    findExecutableOnPath('pdffonts'),
  ]);
  const hasPdfInfo = !!pdfinfoPath;
  const hasPdfFonts = !!pdffontsPath;

  const results: ExportedFigureResult[] = [];
  for (const item of manifest) {
    // Check existing PDF before export for comparison
    const origPdfRel = item.sourceFig.replace(/\.fig$/i, '.pdf');
    const origPdfAbs = join(params.projectRoot, origPdfRel);
    let before: ExportedFigureResult['before'];
    if (existsSync(origPdfAbs) && lstatSync(origPdfAbs).isFile()) {
      const bSummary = await inspectPdfFile(origPdfAbs, origPdfRel, hasPdfInfo, false);
      before = {
        path: origPdfRel,
        widthIn: bSummary.pageSizeInches?.width,
        heightIn: bSummary.pageSizeInches?.height,
        fileSizeBytes: bSummary.fileSizeBytes,
      };
    }

    const outExists = existsSync(item.outputPdfPath) && statSync(item.outputPdfPath).size > 0;
    let after: ExportedFigureResult['after'];
    if (outExists) {
      const aSummary = await inspectPdfFile(item.outputPdfPath, item.outputPdfName, hasPdfInfo, hasPdfFonts);
      after = {
        widthIn: aSummary.pageSizeInches?.width,
        heightIn: aSummary.pageSizeInches?.height,
        pdfVersion: aSummary.pdfVersion,
        fileSizeBytes: aSummary.fileSizeBytes,
        fontCount: aSummary.fonts.length,
        allEmbedded: aSummary.unembeddedCount === 0,
        fonts: aSummary.fonts.map((f) => f.name.replace(/^[A-Z]{6}\+/, '')).slice(0, 8),
      };
    }

    results.push({
      sourceFig: item.sourceFig,
      outputPdfName: item.outputPdfName,
      pdfUrl: `/api/ide/research/exports/${jobId}/file/${encodeURIComponent(item.outputPdfName)}`,
      isolatedPath: item.outputPdfPath,
      ok: outExists,
      error: outExists ? undefined : 'MATLAB 未生成目标 PDF，请查看运行日志。',
      before,
      after,
    });
  }

  const combinedLog = [runRes.stdout, runRes.stderr].filter(Boolean).join('\n');
  writeFileSync(
    join(isolatedDir, '_export_meta.json'),
    JSON.stringify({jobId, template, widthIn, heightIn, fontSize, results}, null, 2),
  );

  return {
    jobId,
    ok: results.length > 0 && results.every((r) => r.ok),
    matlabAvailable: true,
    matlabPath,
    template,
    widthIn,
    heightIn,
    fontSize,
    isolatedDir,
    durationMs: Date.now() - started,
    results,
    log: combinedLog.slice(-20000),
    completedAt: new Date().toISOString(),
  };
}

export function resolveExportedFigure(exportsRoot: string, jobId: string, fileName: string): string {
  if (!/^[a-zA-Z0-9_-]{6,40}$/.test(jobId)) throw Error('导出任务 ID 无效。');
  if (!/^[a-zA-Z0-9._-]+\.pdf$/i.test(fileName)) throw Error('文件名无效。');
  const target = resolve(exportsRoot, jobId, 'output', fileName);
  if (!inside(resolve(exportsRoot, jobId, 'output'), target) || !existsSync(target)) {
    throw Error('导出的 PDF 文件不存在。');
  }
  return target;
}
