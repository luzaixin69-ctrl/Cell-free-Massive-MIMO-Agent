import {spawn, execFile} from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import {isUtf8} from 'node:buffer';
import {randomUUID} from 'node:crypto';
import {dirname, extname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {createTwoFilesPatch} from 'diff';
import {inside, safePath, sensitive, version} from './files.ts';
import type {ToolDefinition} from './llm-settings.ts';

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '__pycache__',
  '.venv',
  'venv',
  '.next',
  '.nuxt',
  '.cache',
]);

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.tif', '.tiff',
  '.pdf', '.eps', '.fig', '.mat', '.zip', '.gz', '.tar', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.pyc', '.o', '.obj', '.class',
  '.mp3', '.mp4', '.wav', '.avi', '.mov', '.mkv', '.flac',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.dvi', '.synctex',
]);

const MAX_READ_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SEARCH_FILE_BYTES = 1 * 1024 * 1024;
const MAX_READ_LINES = 400;
const MAX_READ_CHARS = 24_000;
const MAX_LIST_ENTRIES = 300;
const MAX_SEARCH_HITS = 60;
const MAX_SEARCH_FILES = 1200;
const MAX_COMMAND_STDOUT = 12_000;
const MAX_COMMAND_STDERR = 6_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 30_000;

export const LOCAL_AGENT_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description:
        '列出当前本地项目根目录或指定子目录的文件树与文件大小（自动跳过 node_modules、.git、隐藏凭据文件及符号链接）。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对于项目根目录的子目录路径，留空或 "." 表示项目根目录。',
          },
          maxDepth: {
            type: 'integer',
            description: '最大递归深度（1~5，默认 2）。',
            minimum: 1,
            maximum: 5,
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        '按行号范围读取当前本地项目内的 UTF-8 文本文件内容，返回带行号的文本。大文件可分多次指定 startLine 和 endLine 读取。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对于项目根目录的文件路径，例如 "Main_Document.tex" 或 "src/app.ts"。',
          },
          startLine: {
            type: 'integer',
            description: '起始行号（从 1 开始，默认 1）。',
            minimum: 1,
          },
          endLine: {
            type: 'integer',
            description: '结束行号（包含该行，单次最多读取 400 行）。',
            minimum: 1,
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description:
        '在当前项目（或指定子目录/文件）的文本文件中搜索关键词或代码符号，返回匹配的文件路径、行号和命中行内容。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '要搜索的文本关键词或符号名称（不区分大小写）。',
          },
          path: {
            type: 'string',
            description: '可选，限定搜索的子目录或文件路径（相对于项目根目录）。',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description:
        '精确替换项目内已有文本文件中的指定片段（oldText 必须在文件中唯一匹配）。修改前请先用 read_file 查看内容。仅在 workspace-write 权限下可用，且需用户审批通过后才会写入磁盘。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对于项目根目录的文件路径。',
          },
          oldText: {
            type: 'string',
            description: '原文件中要被替换的精确文本片段。',
          },
          newText: {
            type: 'string',
            description: '替换后的新文本内容。',
          },
        },
        required: ['path', 'oldText', 'newText'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description:
        '在当前项目目录内新建或完整覆盖一个 UTF-8 文本文件。仅在 workspace-write 权限下可用，且需用户审批通过后才会写入磁盘。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '相对于项目根目录的目标文件路径。',
          },
          content: {
            type: 'string',
            description: '要写入的完整文本内容。',
          },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        '在当前项目根目录执行一条 PowerShell 命令并返回标准输出、错误输出和退出码。仅在 workspace-write 权限下可用，且需用户审批通过后才会执行。',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: '要在项目根目录执行的 PowerShell 命令。',
          },
        },
        required: ['command'],
      },
    },
  },
];

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Normalizes a user/model-provided path to a safe relative POSIX-style path inside `root`.
 * Rejects path traversal (`..`), hidden/sensitive segments, NUL bytes, and absolute paths outside `root`.
 */
export function normalizeProjectRelPath(root: string, rawInput?: string): string {
  if (rawInput === undefined || rawInput === null) return '';
  if (typeof rawInput !== 'string' || rawInput.includes('\0')) {
    throw Error('路径格式无效。');
  }
  let raw = rawInput.trim();
  if (!raw || raw === '.' || raw === './' || raw === '.\\') return '';

  if (isAbsolute(raw)) {
    const abs = resolve(raw);
    if (!inside(root, abs)) {
      throw Error('路径越界：不允许访问项目根目录之外的路径。');
    }
    raw = relative(root, abs);
  }

  // Strip benign leading "./" or ".\" prefixes while never allowing ".." or hidden files like ".env"
  while (raw.startsWith('./') || raw.startsWith('.\\')) {
    raw = raw.slice(2);
  }
  raw = raw.replace(/[\\/]+$/, '');
  if (!raw || raw === '.') return '';

  const parts = raw.split(/[\\/]+/).filter(Boolean);
  for (const part of parts) {
    if (part === '..' || part === '.' || sensitive(part)) {
      throw Error('路径越界或属于默认受保护文件。');
    }
  }
  return parts.join('/');
}

/**
 * Resolves a target path for writing (allows creating missing parent folders inside project root)
 * while strictly checking symlinks, sensitive names, and project boundary on every existing ancestor.
 */
export function resolveWritablePath(root: string, rawInput: string): {rel: string; fullPath: string} {
  const rel = normalizeProjectRelPath(root, rawInput);
  if (!rel) throw Error('请指定有效的文件路径，不能直接写入项目根目录本身。');
  const target = resolve(root, rel);
  if (!inside(root, target)) throw Error('路径越界。');

  let current = root;
  const parts = relative(root, target).split(sep).filter(Boolean);
  for (const part of parts) {
    if (part === '..' || sensitive(part)) {
      throw Error('路径越界或属于默认受保护文件。');
    }
    current = join(current, part);
    if (!existsSync(current)) {
      break;
    }
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) {
      throw Error('不允许跟随符号链接或目录联接。');
    }
    if (!inside(root, realpathSync(current))) {
      throw Error('实际路径超出项目根目录。');
    }
  }

  if (existsSync(target) && lstatSync(target).isDirectory()) {
    throw Error(`目标路径「${rel}」是一个目录，不能作为文件写入。`);
  }
  return {rel, fullPath: target};
}

export function executeListDirectory(
  root: string,
  args: {path?: string; maxDepth?: number},
): {
  relPath: string;
  entriesCount: number;
  truncated: boolean;
  output: string;
  summary: string;
} {
  const relPath = normalizeProjectRelPath(root, args.path);
  const baseDir = safePath(root, relPath);
  if (!lstatSync(baseDir).isDirectory()) {
    throw Error(`「${relPath || '.'}」不是目录。`);
  }
  const maxDepth = Math.max(1, Math.min(5, Math.floor(Number(args.maxDepth) || 2)));
  const lines: string[] = [];
  let count = 0;
  let truncated = false;

  const walk = (dir: string, depth: number) => {
    if (truncated) return;
    let items;
    try {
      items = readdirSync(dir, {withFileTypes: true});
    } catch {
      return;
    }
    const visible = items
      .filter((d) => !sensitive(d.name) && !SKIP_DIRS.has(d.name))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

    for (const item of visible) {
      if (count >= MAX_LIST_ENTRIES) {
        truncated = true;
        return;
      }
      const full = join(dir, item.name);
      const indent = '  '.repeat(depth - 1);
      if (item.isSymbolicLink()) {
        lines.push(`${indent}- ${item.name} [符号链接，已跳过]`);
        count++;
        continue;
      }
      if (item.isDirectory()) {
        lines.push(`${indent}- ${item.name}/`);
        count++;
        if (depth < maxDepth) {
          walk(full, depth + 1);
        }
      } else if (item.isFile()) {
        let sizeStr = '';
        try {
          sizeStr = ` (${formatBytes(lstatSync(full).size)})`;
        } catch {
          // ignore stat error
        }
        lines.push(`${indent}- ${item.name}${sizeStr}`);
        count++;
      }
    }
  };

  walk(baseDir, 1);
  const header = `目录：${relPath || '.'}（深度 <= ${maxDepth}，共 ${count} 项${truncated ? '，已截断' : ''}）`;
  const output =
    lines.length > 0
      ? `${header}\n${lines.join('\n')}${truncated ? '\n...（目录项过多，可指定子目录 path 查看详情）' : ''}`
      : `${header}\n（空目录）`;

  return {
    relPath: relPath || '.',
    entriesCount: count,
    truncated,
    output,
    summary: `列出 ${relPath || '.'}（${count} 项${truncated ? '，已截断' : ''}）`,
  };
}

export function executeReadFile(
  root: string,
  args: {path: string; startLine?: number; endLine?: number},
): {
  relPath: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  truncated: boolean;
  output: string;
  summary: string;
} {
  const relPath = normalizeProjectRelPath(root, args.path);
  if (!relPath) throw Error('请指定要读取的文件路径。');
  const fullPath = safePath(root, relPath);
  const stat = lstatSync(fullPath);
  if (!stat.isFile()) throw Error(`「${relPath}」不是普通文件。`);
  if (stat.size > MAX_READ_FILE_BYTES) {
    throw Error(`文件「${relPath}」超过 2 MB（${formatBytes(stat.size)}），为保护上下文暂不直接整文件读取。`);
  }
  const bytes = readFileSync(fullPath);
  if (bytes.includes(0) || !isUtf8(bytes)) {
    throw Error(`文件「${relPath}」为二进制或非 UTF-8 编码，无法按文本读取。`);
  }

  const text = bytes.toString('utf8');
  const allLines = text.split(/\r?\n/);
  const totalLines = allLines.length;
  const start = Math.max(1, Math.min(totalLines, Math.floor(Number(args.startLine) || 1)));
  const requestedEnd = args.endLine ? Math.floor(Number(args.endLine)) : start + 199;
  const clampedEnd = Math.max(start, Math.min(totalLines, requestedEnd, start + MAX_READ_LINES - 1));

  const rendered: string[] = [];
  let chars = 0;
  let actualEnd = start - 1;
  let charTruncated = false;

  for (let ln = start; ln <= clampedEnd; ln++) {
    const lineStr = `${String(ln).padStart(4, ' ')} | ${allLines[ln - 1]}`;
    if (chars + lineStr.length + 1 > MAX_READ_CHARS && rendered.length > 0) {
      charTruncated = true;
      break;
    }
    rendered.push(lineStr);
    chars += lineStr.length + 1;
    actualEnd = ln;
  }

  const truncated = actualEnd < totalLines || charTruncated;
  const header = `文件：${relPath}（第 ${start}-${actualEnd} 行 / 共 ${totalLines} 行）`;
  const footer =
    actualEnd < totalLines
      ? `\n...（后续还有第 ${actualEnd + 1}-${totalLines} 行，可调用 read_file 指定 startLine=${actualEnd + 1} 继续读取）`
      : '';

  return {
    relPath,
    startLine: start,
    endLine: actualEnd,
    totalLines,
    truncated,
    output: `${header}\n${rendered.join('\n')}${footer}`,
    summary: `读取 ${relPath}（L${start}-${actualEnd}/${totalLines}）`,
  };
}

export function executeSearchFiles(
  root: string,
  args: {query: string; path?: string},
): {
  query: string;
  relPath: string;
  matchCount: number;
  filesScanned: number;
  truncated: boolean;
  output: string;
  summary: string;
} {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) throw Error('请提供非空的搜索关键词 query。');
  const needle = query.toLowerCase();
  const relPath = normalizeProjectRelPath(root, args.path);
  const startTarget = safePath(root, relPath);

  const hits: string[] = [];
  let filesScanned = 0;
  let truncated = false;

  const scanFile = (filePath: string) => {
    if (truncated || filesScanned >= MAX_SEARCH_FILES) {
      truncated = true;
      return;
    }
    const ext = extname(filePath).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) return;
    let stat;
    try {
      stat = lstatSync(filePath);
    } catch {
      return;
    }
    if (!stat.isFile() || stat.size > MAX_SEARCH_FILE_BYTES) return;
    let bytes: Buffer;
    try {
      bytes = readFileSync(filePath);
    } catch {
      return;
    }
    if (bytes.includes(0) || !isUtf8(bytes)) return;
    filesScanned++;

    const rel = relative(root, filePath).replaceAll('\\', '/');
    const lines = bytes.toString('utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(needle)) {
        const preview = lines[i].trim().slice(0, 200);
        hits.push(`${rel}:${i + 1}: ${preview}`);
        if (hits.length >= MAX_SEARCH_HITS) {
          truncated = true;
          return;
        }
      }
    }
  };

  const walk = (dir: string) => {
    if (truncated) return;
    let entries;
    try {
      entries = readdirSync(dir, {withFileTypes: true});
    } catch {
      return;
    }
    for (const d of entries) {
      if (truncated) return;
      if (sensitive(d.name) || SKIP_DIRS.has(d.name) || d.isSymbolicLink()) continue;
      const full = join(dir, d.name);
      if (d.isDirectory()) walk(full);
      else if (d.isFile()) scanFile(full);
    }
  };

  if (lstatSync(startTarget).isFile()) {
    scanFile(startTarget);
  } else {
    walk(startTarget);
  }

  const header = `搜索 "${query}"（范围：${relPath || '.'}，扫描 ${filesScanned} 个文件，命中 ${hits.length} 处${truncated ? '，已截断' : ''}）`;
  const output = hits.length > 0 ? `${header}\n${hits.join('\n')}` : `${header}\n未找到匹配项。`;

  return {
    query,
    relPath: relPath || '.',
    matchCount: hits.length,
    filesScanned,
    truncated,
    output,
    summary: `搜索 "${query}"（命中 ${hits.length} 处）`,
  };
}

export type PreparedFileEdit = {
  relPath: string;
  fullPath: string;
  isNewFile: boolean;
  beforeContent: string;
  beforeVersion: string | null;
  nextContent: string;
  unifiedDiff: string;
  addedLines: number;
  removedLines: number;
  noChange: boolean;
};

function countDiffStats(unifiedDiff: string): {addedLines: number; removedLines: number} {
  let addedLines = 0;
  let removedLines = 0;
  for (const line of unifiedDiff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) addedLines++;
    else if (line.startsWith('-')) removedLines++;
  }
  return {addedLines, removedLines};
}

export function prepareEditFile(
  root: string,
  args: {path: string; oldText: string; newText: string},
): PreparedFileEdit {
  const relPath = normalizeProjectRelPath(root, args.path);
  if (!relPath) throw Error('请指定要修改的文件路径。');
  if (typeof args.oldText !== 'string' || !args.oldText) {
    throw Error('edit_file 需要非空的 oldText 参数。');
  }
  if (typeof args.newText !== 'string') {
    throw Error('edit_file 需要字符串类型的 newText 参数。');
  }

  const fullPath = safePath(root, relPath);
  const stat = lstatSync(fullPath);
  if (!stat.isFile()) throw Error(`「${relPath}」不是普通文件。`);
  if (stat.size > MAX_READ_FILE_BYTES) {
    throw Error(`文件「${relPath}」超过 2 MB，不支持自动编辑。`);
  }
  const bytes = readFileSync(fullPath);
  if (bytes.includes(0) || !isUtf8(bytes)) {
    throw Error(`文件「${relPath}」为二进制或非 UTF-8 文件，不能编辑。`);
  }

  const beforeContent = bytes.toString('utf8');
  const beforeVersion = version(bytes);
  let nextContent: string;

  const exactParts = beforeContent.split(args.oldText);
  if (exactParts.length === 2) {
    nextContent = exactParts[0] + args.newText + exactParts[1];
  } else if (exactParts.length > 2) {
    throw Error(
      `oldText 在「${relPath}」中匹配到 ${exactParts.length - 1} 处，请补充更多上下文行使其唯一匹配。`,
    );
  } else {
    // Fallback: normalize CRLF -> LF for matching while preserving original EOL style
    const hasCrlf = beforeContent.includes('\r\n');
    const normBefore = beforeContent.replaceAll('\r\n', '\n');
    const normOld = args.oldText.replaceAll('\r\n', '\n');
    const normNew = args.newText.replaceAll('\r\n', '\n');
    const normParts = normBefore.split(normOld);
    if (normParts.length === 1) {
      throw Error(`未在「${relPath}」中找到匹配的 oldText，请先调用 read_file 核对精确文本。`);
    }
    if (normParts.length > 2) {
      throw Error(
        `oldText 在「${relPath}」中匹配到 ${normParts.length - 1} 处，请补充更多上下文行使其唯一匹配。`,
      );
    }
    const replacedNorm = normParts[0] + normNew + normParts[1];
    nextContent = hasCrlf ? replacedNorm.replaceAll('\n', '\r\n') : replacedNorm;
  }

  if (Buffer.byteLength(nextContent, 'utf8') > MAX_READ_FILE_BYTES) {
    throw Error('修改后的文件内容超过 2 MB 限制。');
  }

  const unifiedDiff = createTwoFilesPatch(relPath, relPath, beforeContent, nextContent, '原文件', '修改后');
  const {addedLines, removedLines} = countDiffStats(unifiedDiff);

  return {
    relPath,
    fullPath,
    isNewFile: false,
    beforeContent,
    beforeVersion,
    nextContent,
    unifiedDiff,
    addedLines,
    removedLines,
    noChange: beforeContent === nextContent,
  };
}

export function prepareWriteFile(
  root: string,
  args: {path: string; content: string},
): PreparedFileEdit {
  if (typeof args.content !== 'string') {
    throw Error('write_file 需要字符串类型的 content 参数。');
  }
  if (Buffer.byteLength(args.content, 'utf8') > MAX_READ_FILE_BYTES) {
    throw Error('写入内容超过 2 MB 限制。');
  }
  const {rel, fullPath} = resolveWritablePath(root, args.path);
  let beforeContent = '';
  let beforeVersion: string | null = null;
  let isNewFile = true;

  if (existsSync(fullPath)) {
    const stat = lstatSync(fullPath);
    if (!stat.isFile()) throw Error(`「${rel}」不是普通文件。`);
    if (stat.size > MAX_READ_FILE_BYTES) throw Error(`目标文件「${rel}」超过 2 MB。`);
    const bytes = readFileSync(fullPath);
    if (bytes.includes(0) || !isUtf8(bytes)) {
      throw Error(`目标文件「${rel}」为二进制文件，禁止覆盖。`);
    }
    beforeContent = bytes.toString('utf8');
    beforeVersion = version(bytes);
    isNewFile = false;
  }

  const unifiedDiff = createTwoFilesPatch(
    isNewFile ? '/dev/null' : rel,
    rel,
    beforeContent,
    args.content,
    isNewFile ? '新建文件' : '原文件',
    '写入后',
  );
  const {addedLines, removedLines} = countDiffStats(unifiedDiff);

  return {
    relPath: rel,
    fullPath,
    isNewFile,
    beforeContent,
    beforeVersion,
    nextContent: args.content,
    unifiedDiff,
    addedLines,
    removedLines,
    noChange: !isNewFile && beforeContent === args.content,
  };
}

export function commitPreparedFileEdit(
  root: string,
  dataDir: string,
  prepared: PreparedFileEdit,
): {relPath: string; snapshotId?: string} {
  // Re-verify path boundary & symlink safety right before disk write
  const {fullPath} = resolveWritablePath(root, prepared.relPath);
  if (!inside(root, fullPath)) {
    throw Error('写入路径超出项目根目录。');
  }

  let snapshotId: string | undefined;
  if (!prepared.isNewFile) {
    if (!existsSync(fullPath)) {
      throw Error(`磁盘文件「${prepared.relPath}」已不存在，取消写入。`);
    }
    const currentBytes = readFileSync(fullPath);
    if (prepared.beforeVersion && version(currentBytes) !== prepared.beforeVersion) {
      throw Error(`磁盘文件「${prepared.relPath}」在审批期间已被外部修改，已中止写入以防覆盖冲突。`);
    }
    snapshotId = randomUUID();
    const snapshotDir = join(dataDir, 'snapshots', snapshotId);
    mkdirSync(snapshotDir, {recursive: true});
    writeFileSync(join(snapshotDir, 'before.txt'), prepared.beforeContent, 'utf8');
    writeFileSync(
      join(snapshotDir, 'metadata.json'),
      JSON.stringify({
        project: root,
        path: prepared.relPath,
        at: new Date().toISOString(),
        version: prepared.beforeVersion,
        source: 'openai-compatible-agent',
      }),
      'utf8',
    );
  } else {
    mkdirSync(dirname(fullPath), {recursive: true});
  }

  const tempPath = join(dirname(fullPath), '.ide-agent-' + randomUUID());
  writeFileSync(tempPath, prepared.nextContent, 'utf8');
  renameSync(tempPath, fullPath);
  return {relPath: prepared.relPath, snapshotId};
}

export async function executeRunCommand(
  root: string,
  command: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    onOutput?: (chunk: string) => void;
  },
): Promise<{
  exitCode: number | null;
  timedOut: boolean;
  aborted: boolean;
  stdout: string;
  stderr: string;
  combined: string;
}> {
  if (typeof command !== 'string' || !command.trim() || command.length > 12000) {
    throw Error('请输入 12000 字符内的有效 PowerShell 命令。');
  }
  const timeoutMs = Math.max(1000, Math.min(120_000, options?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS));

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding; ${command}`,
      ],
      {cwd: root, windowsHide: true, stdio: 'pipe'},
    );

    child.stdin.end();

    let stdout = '';
    let stderr = '';
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const killTree = () => {
      const pid = child.pid;
      if (pid) {
        execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {windowsHide: true}, () => {});
      } else {
        try {
          child.kill();
        } catch {
          // ignore
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMs);

    const onAbort = () => {
      aborted = true;
      killTree();
    };
    if (options?.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, {once: true});
      }
    }

    child.stdout.on('data', (buf: Buffer) => {
      const text = buf.toString('utf8');
      options?.onOutput?.(text);
      if (stdout.length < MAX_COMMAND_STDOUT) {
        const remain = MAX_COMMAND_STDOUT - stdout.length;
        stdout += text.slice(0, remain);
        if (text.length > remain) stdoutTruncated = true;
      } else {
        stdoutTruncated = true;
      }
    });

    child.stderr.on('data', (buf: Buffer) => {
      const text = buf.toString('utf8');
      options?.onOutput?.(text);
      if (stderr.length < MAX_COMMAND_STDERR) {
        const remain = MAX_COMMAND_STDERR - stderr.length;
        stderr += text.slice(0, remain);
        if (text.length > remain) stderrTruncated = true;
      } else {
        stderrTruncated = true;
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onAbort);
      rejectPromise(Error(`无法启动 PowerShell：${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onAbort);
      const outFinal = stdoutTruncated ? `${stdout}\n...（stdout 已截断）` : stdout;
      const errFinal = stderrTruncated ? `${stderr}\n...（stderr 已截断）` : stderr;
      const parts: string[] = [];
      if (outFinal.trim()) parts.push(outFinal.trimEnd());
      if (errFinal.trim()) parts.push(`[stderr]\n${errFinal.trimEnd()}`);
      if (timedOut) parts.push(`[命令超时：超过 ${Math.round(timeoutMs / 1000)} 秒已中止]`);
      if (aborted) parts.push('[命令已被用户取消]');
      resolvePromise({
        exitCode: code,
        timedOut,
        aborted,
        stdout: outFinal,
        stderr: errFinal,
        combined: parts.join('\n') || '（无输出）',
      });
    });
  });
}
