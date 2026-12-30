export type FileTreeEntry = {
  name: string;
  path: string;
  directory: boolean;
  blocked: boolean;
};

export type FileVisualKind =
  | 'tex'
  | 'bib'
  | 'pdf'
  | 'figure'
  | 'script'
  | 'code'
  | 'image'
  | 'doc'
  | 'artifact'
  | 'default';

const LATEX_ARTIFACT_EXACT_SUFFIXES = [
  '.synctex.gz.sum.synctex',
  '.synctex(busy)',
  '.fdb_latexmk',
  '.synctex.gz',
  '.synctex',
  '.run.xml',
  '.aux',
  '.bbl',
  '.blg',
  '.bcf',
  '.fls',
  '.log',
  '.out',
  '.toc',
  '.lof',
  '.lot',
  '.nav',
  '.snm',
  '.vrb',
  '.idx',
  '.ilg',
  '.ind',
  '.glo',
  '.gls',
  '.glg',
  '.acn',
  '.acr',
  '.alg',
  '.xdv',
  '.dvi',
];

const COMPOUND_DISPLAY_EXTENSIONS = [
  '.sum.synctex',
  '.synctex.gz',
  '.tar.gz',
  '.tar.bz2',
  '.tar.xz',
  '.test.tsx',
  '.test.ts',
  '.spec.tsx',
  '.spec.ts',
  '.run.xml',
  '.d.mts',
  '.d.cts',
  '.d.ts',
];

const TEX_EXTS = new Set(['tex', 'ltx', 'cls', 'sty', 'dtx', 'ins']);
const BIB_EXTS = new Set(['bib', 'bst']);
const FIGURE_EXTS = new Set(['fig', 'eps', 'ps']);
const SCRIPT_EXTS = new Set(['m', 'mlx', 'mat', 'slx']);
const IMAGE_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'bmp',
  'tif',
  'tiff',
  'ico',
]);
const CODE_EXTS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'c',
  'cpp',
  'cc',
  'h',
  'hpp',
  'rs',
  'go',
  'java',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'cmd',
  'bat',
  'json',
  'yaml',
  'yml',
  'toml',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'xml',
  'sql',
]);
const DOC_EXTS = new Set(['md', 'markdown', 'txt', 'csv', 'tsv', 'rst']);

/**
 * Determine whether a file name is a LaTeX auxiliary/build artifact or backup file.
 * Pure display classification — never deletes or mutates files on disk.
 */
export function isLatexArtifactFile(name: string): boolean {
  const base = name.trim().toLowerCase();
  if (!base || base.endsWith('/')) return false;

  for (const suffix of LATEX_ARTIFACT_EXACT_SUFFIXES) {
    if (base.endsWith(suffix) && base.length > suffix.length) {
      return true;
    }
  }

  if (/\.synctex(?:\.gz)?(?:\.[^/]+)?$/i.test(base)) {
    return true;
  }

  if (/\.bak(?:$|[0-9._-])/i.test(base)) {
    return true;
  }

  return false;
}

export function classifyFileKind(name: string): FileVisualKind {
  if (isLatexArtifactFile(name)) return 'artifact';
  const lastDot = name.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === name.length - 1) return 'default';
  const ext = name.slice(lastDot + 1).toLowerCase();
  if (TEX_EXTS.has(ext)) return 'tex';
  if (BIB_EXTS.has(ext)) return 'bib';
  if (ext === 'pdf') return 'pdf';
  if (FIGURE_EXTS.has(ext)) return 'figure';
  if (SCRIPT_EXTS.has(ext)) return 'script';
  if (CODE_EXTS.has(ext)) return 'code';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (DOC_EXTS.has(ext)) return 'doc';
  return 'default';
}

/**
 * Split a filename into {stem, ext} so CSS can truncate the stem with ellipsis
 * while keeping the extension visible in tight horizontal space.
 */
export function splitFileNameForDisplay(
  name: string,
  isDirectory = false,
): {stem: string; ext: string} {
  if (isDirectory || !name) return {stem: name, ext: ''};

  const lower = name.toLowerCase();
  for (const suffix of COMPOUND_DISPLAY_EXTENSIONS) {
    if (lower.endsWith(suffix) && name.length > suffix.length) {
      const splitAt = name.length - suffix.length;
      if (splitAt > 0) {
        return {
          stem: name.slice(0, splitAt),
          ext: name.slice(splitAt),
        };
      }
    }
  }

  const lastDot = name.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === name.length - 1) {
    return {stem: name, ext: ''};
  }

  return {
    stem: name.slice(0, lastDot),
    ext: name.slice(lastDot),
  };
}

/**
 * Partition entries within a single directory into primary items (directories + core files)
 * and LaTeX build artifacts/backups (files only), preserving original ordering within each group.
 */
export function partitionDirectoryEntries<T extends FileTreeEntry>(
  entries: readonly T[],
): {primary: T[]; artifacts: T[]} {
  const primary: T[] = [];
  const artifacts: T[] = [];
  for (const entry of entries) {
    if (!entry.directory && isLatexArtifactFile(entry.name)) {
      artifacts.push(entry);
    } else {
      primary.push(entry);
    }
  }
  return {primary, artifacts};
}

export type FilteredFileTree = {
  active: boolean;
  query: string;
  entriesByDir: Record<string, FileTreeEntry[]>;
  autoExpandedDirs: Set<string>;
  autoExpandedArtifactDirs: Set<string>;
  matchCount: number;
};

/**
 * Filter loaded directory entries recursively by filename or relative path.
 * Automatically marks ancestor directories and matching artifact groups for expansion.
 */
export function filterFileTree(
  trees: Record<string, FileTreeEntry[]>,
  rawQuery: string,
): FilteredFileTree {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return {
      active: false,
      query: '',
      entriesByDir: trees,
      autoExpandedDirs: new Set(),
      autoExpandedArtifactDirs: new Set(),
      matchCount: 0,
    };
  }

  const entriesByDir: Record<string, FileTreeEntry[]> = {};
  const autoExpandedDirs = new Set<string>();
  const autoExpandedArtifactDirs = new Set<string>();
  let matchCount = 0;

  const matches = (entry: FileTreeEntry) =>
    entry.name.toLowerCase().includes(query) || entry.path.toLowerCase().includes(query);

  const visit = (dirPath: string): {entries: FileTreeEntry[]; hasMatch: boolean} => {
    const list = trees[dirPath] || [];
    const kept: FileTreeEntry[] = [];
    let hasMatch = false;
    let hasArtifactMatch = false;

    for (const entry of list) {
      const selfMatches = matches(entry);
      if (entry.directory) {
        const childLoaded = Object.prototype.hasOwnProperty.call(trees, entry.path);
        const childResult = childLoaded ? visit(entry.path) : {entries: [], hasMatch: false};
        if (childResult.hasMatch) {
          kept.push(entry);
          entriesByDir[entry.path] = childResult.entries;
          autoExpandedDirs.add(entry.path);
          hasMatch = true;
          if (selfMatches) matchCount += 1;
        } else if (selfMatches) {
          kept.push(entry);
          if (childLoaded) entriesByDir[entry.path] = trees[entry.path] || [];
          matchCount += 1;
          hasMatch = true;
        }
      } else if (selfMatches) {
        kept.push(entry);
        matchCount += 1;
        hasMatch = true;
        if (isLatexArtifactFile(entry.name)) {
          hasArtifactMatch = true;
        }
      }
    }

    if (hasArtifactMatch) {
      autoExpandedArtifactDirs.add(dirPath);
    }

    return {entries: kept, hasMatch};
  };

  const rootResult = visit('');
  entriesByDir[''] = rootResult.entries;

  return {
    active: true,
    query,
    entriesByDir,
    autoExpandedDirs,
    autoExpandedArtifactDirs,
    matchCount,
  };
}
