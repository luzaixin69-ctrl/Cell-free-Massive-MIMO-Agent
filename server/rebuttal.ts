import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {groupByReviewer, normalizeReviewerLabel, numberedReviewer} from '../src/reviewer-groups.ts';
import {FileWorkspace} from './files.ts';
import {LocalResearchDb} from './local-db.ts';
import {
  estimateTokenCount,
  type KnowledgeModelRunner,
  type KnowledgeStore,
} from './knowledge.ts';
import type {SkillStore} from './skills.ts';
import {loadProjectTexFiles, type SymbolsService} from './symbols.ts';

export type RebuttalStatus = 'todo' | 'draft' | 'done';

export type RebuttalLinkedLocation = {
  file: string;
  line: number;
  endLine: number;
  section?: string;
  snippet: string;
  score: number;
};

export type RebuttalItem = {
  id: string;
  roundId: string;
  projectId: string;
  reviewerLabel: string;
  commentIndex: string;
  sortOrder: number;
  originalComment: string;
  status: RebuttalStatus;
  manuscriptLocation: string;
  revisionSummary: string;
  responseDraft: string;
  linkedLocations: RebuttalLinkedLocation[];
  createdAt: string;
  updatedAt: string;
};

export type RebuttalRound = {
  id: string;
  projectId: string;
  title: string;
  journalName: string;
  manuscriptId: string;
  rawInput: string;
  createdAt: string;
  updatedAt: string;
  items: RebuttalItem[];
  stats: {
    total: number;
    todo: number;
    draft: number;
    done: number;
  };
};

export type ParsedCommentDraft = {
  reviewerLabel: string;
  commentIndex: string;
  originalComment: string;
};

export type RebuttalDraftEstimate = {
  itemId: string;
  reviewerLabel: string;
  commentIndex: string;
  linkedExcerptCount: number;
  knowledgeHitCount: number;
  hasRebuttalSkill: boolean;
  hasSymbols: boolean;
  inputChars: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedTotalTokens: number;
  modelReady: boolean;
  modelLabel: string;
  modelMessage: string;
  warningText: string;
};

const editor = /Associate\s+Editor(?:\s*\(AE\))?|Editor(?:-in-Chief)?|Handling\s+Editor|AE|副主编|主编|编辑/i;
const label = `${numberedReviewer.source}|${editor.source}`;
const REVIEWER_HEADER_RE = new RegExp(
  String.raw`^(?:[-=#*]{2,}\s*)?(?:Comments?\s+(?:from|to\s+the\s+Author\s+by)\s+)?(${label})\s*[:：\-—=]*\s*(?:Comments?(?:\s+to\s+(?:the\s+)?Authors?)?|Remarks?|Review)?\s*(?:[-=#*]{2,})?\s*[:：]?$`, 'i',
);
const INLINE_REVIEWER_PREFIX_RE = new RegExp(String.raw`^(?<label>${label})\s*[:：]\s*(?<body>.+)$`, 'i');
const AUTHOR_HEADING = /^(?:\*{2})?comments?\s+to\s+(?:the\s+)?authors?\s*[:：]?(?:\*{2})?$/i;
const SEPARATOR = /^[-=_*]{4,}$/;

const COMMENT_START_RE =
  /^\s*((?:Major|Minor|General|Specific|Technical|Editorial)?\s*Comment\s*#?\s*\d+(?:\.\d+)?|Q\s*\d+(?:\.\d+)?|R\d+\s*[-.#]\s*\d+|Point\s*#?\s*\d+|Issue\s*#?\s*\d+|Question\s*#?\s*\d+|意见\s*\d+|问题\s*\d+|\(\d+\)|\[\d+\]|\d+[.)、])\s*[:：\-—]?\s*(.*)$/i;

function normalizeCommentIndex(rawMarker: string, fallbackNum: number): string {
  const m = rawMarker.trim();
  const majorMinor = /^(Major|Minor|General|Specific|Technical|Editorial)\s*Comment\s*#?\s*(\d+(?:\.\d+)?)$/i.exec(m);
  if (majorMinor) {
    const prefix = majorMinor[1].charAt(0).toUpperCase() + majorMinor[1].slice(1).toLowerCase();
    return `${prefix} Comment ${majorMinor[2]}`;
  }
  const commentM = /^Comment\s*#?\s*(\d+(?:\.\d+)?)$/i.exec(m);
  if (commentM) return `Comment ${commentM[1]}`;
  const qM = /^(?:Q|Question)\s*#?\s*(\d+(?:\.\d+)?)$/i.exec(m);
  if (qM) return `Q${qM[1]}`;
  const rM = /^(R\d+)\s*[-.#]\s*(\d+)$/i.exec(m);
  if (rM) return `${rM[1].toUpperCase()}-${rM[2]}`;
  const pM = /^(?:Point|Issue|意见|问题)\s*#?\s*(\d+)$/i.exec(m);
  if (pM) return `Comment ${pM[1]}`;
  const numM = /^(?:\((\d+)\)|\[(\d+)\]|(\d+)[.)、])$/.exec(m);
  if (numM) {
    const n = numM[1] || numM[2] || numM[3];
    return `Comment ${n}`;
  }
  return `Comment ${fallbackNum}`;
}

/**
 * Pure local 0-Token deterministic reviewer comment splitter.
 * Supports Reviewer 1 / #2 / Associate Editor sections and numbered Comment/Q/1./(1)/Major Comment items,
 * with graceful single-item fallback when unnumbered.
 */
export function parseReviewerComments(rawText: string): ParsedCommentDraft[] {
  return splitReviewerComments(rawText, 'Reviewer 1');
}

function splitReviewerComments(rawText: string, fallbackLabel: string): ParsedCommentDraft[] {
  const normalized = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');

  // Step 1: Partition into reviewer blocks
  type ReviewerBlock = {reviewerLabel: string; lines: string[]};
  const blocks: ReviewerBlock[] = [];
  let currentBlock: ReviewerBlock | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (SEPARATOR.test(trimmed) || AUTHOR_HEADING.test(trimmed)) continue;
    const headerMatch = REVIEWER_HEADER_RE.exec(trimmed);
    if (headerMatch) {
      currentBlock = {
        reviewerLabel: normalizeReviewerLabel(headerMatch[1]),
        lines: [],
      };
      blocks.push(currentBlock);
      continue;
    }

    const inlineMatch = INLINE_REVIEWER_PREFIX_RE.exec(trimmed)?.groups;
    if (inlineMatch) {
      currentBlock = {
        reviewerLabel: normalizeReviewerLabel(inlineMatch.label),
        lines: [inlineMatch.body],
      };
      blocks.push(currentBlock);
      continue;
    }

    if (!currentBlock) {
      currentBlock = {reviewerLabel: fallbackLabel, lines: []};
      blocks.push(currentBlock);
    }
    currentBlock.lines.push(rawLine);
  }

  // Step 2: Within each reviewer block, split into numbered items
  const results: ParsedCommentDraft[] = [];

  for (const block of blocks) {
    const blockText = block.lines.join('\n').trim();
    if (!blockText) continue;

    const subItems: Array<{index: string; bodyLines: string[]}> = [];
    const preambleLines: string[] = [];
    let active: {index: string; bodyLines: string[]} | null = null;
    let counter = 0;

    for (const line of block.lines) {
      const m = COMMENT_START_RE.exec(line);
      if (m) {
        // Avoid false split on years like "2024." or very large numbers
        const numCheck = /^\s*\(?\[?(\d+)/.exec(m[1]);
        if (numCheck && Number(numCheck[1]) > 50 && !/^(?:Comment|Q|Major|Minor|Point|R\d)/i.test(m[1].trim())) {
          if (active) active.bodyLines.push(line);
          else preambleLines.push(line);
          continue;
        }
        counter++;
        const commentIndex = normalizeCommentIndex(m[1], counter);
        const firstLineRest = (m[2] || '').trim();
        active = {
          index: commentIndex,
          bodyLines: firstLineRest ? [firstLineRest] : [],
        };
        subItems.push(active);
      } else if (active) {
        active.bodyLines.push(line);
      } else {
        preambleLines.push(line);
      }
    }

    if (subItems.length > 0) {
      // Short feedback can be substantive, especially in Chinese.
      const preamble = preambleLines.join('\n').trim();
      if (preamble && !/^(?:review|summary)\s*[:：]?$/i.test(preamble)) {
        results.push({
          reviewerLabel: block.reviewerLabel,
          commentIndex: 'General Comment',
          originalComment: preamble,
        });
      }
      for (const item of subItems) {
        const body = item.bodyLines.join('\n').trim();
        if (body) {
          results.push({
            reviewerLabel: block.reviewerLabel,
            commentIndex: item.index,
            originalComment: body,
          });
        }
      }
    } else {
      // Fallback: no numbered markers inside this reviewer block -> graceful single item
      results.push({
        reviewerLabel: block.reviewerLabel,
        commentIndex: 'Comment 1',
        originalComment: blockText,
      });
    }
  }

  return results;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were', 'have', 'has',
  'should', 'would', 'could', 'please', 'author', 'authors', 'paper', 'manuscript', 'work',
  'reviewer', 'comment', 'section', 'more', 'also', 'into', 'about', 'their', 'they', 'them',
  'there', 'these', 'those', 'which', 'what', 'when', 'where', 'how', 'why', 'very', 'some',
  'such', 'than', 'then', 'only', 'just', 'make', 'made', 'using', 'used', 'based', 'between',
  'under', 'over', 'does', 'not', 'can', 'will', 'been', 'being', 'your', 'our', 'its', 'but',
]);

function extractSearchSignals(comment: string): {
  keywords: string[];
  explicitRefs: {sections: string[]; equations: string[]; figures: string[]; tables: string[]; algorithms: string[]};
} {
  const lower = comment.toLowerCase();
  const tokens = lower.match(/[a-z0-9][a-z0-9-]{2,}/g) || [];
  const keywords = [...new Set(tokens.filter((t) => !STOP_WORDS.has(t)))].slice(0, 24);

  const zhSegs = comment.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const z of zhSegs) {
    keywords.push(z);
    if (z.length > 3) {
      for (let i = 0; i < z.length - 1 && i < 6; i++) {
        keywords.push(z.slice(i, i + 2));
      }
    }
  }

  const sections = [...comment.matchAll(/(?:Sec(?:tion)?\.?)\s*([IVX]+(?:-[A-Z])?|\d+(?:\.\d+)?)/gi)].map((m) => m[1]);
  const equations = [
    ...[...comment.matchAll(/(?:Eq(?:uation)?\.?)\s*\(?(\d+[a-z]?)\)?/gi)].map((m) => m[1]),
    ...[...comment.matchAll(/\((\d+[a-z]?)\)/g)].map((m) => m[1]),
  ];
  const figures = [...comment.matchAll(/(?:Fig(?:ure)?\.?)\s*(\d+)/gi)].map((m) => m[1]);
  const tables = [...comment.matchAll(/(?:Tab(?:le)?\.?)\s*([IVX]+|\d+)/gi)].map((m) => m[1]);
  const algorithms = [...comment.matchAll(/(?:Alg(?:orithm)?\.?)\s*(\d+)/gi)].map((m) => m[1]);

  return {
    keywords: [...new Set(keywords)],
    explicitRefs: {
      sections: [...new Set(sections)],
      equations: [...new Set(equations)],
      figures: [...new Set(figures)],
      tables: [...new Set(tables)],
      algorithms: [...new Set(algorithms)],
    },
  };
}

/**
 * Pure local 0-Token manuscript paragraph locator across project `.tex` files.
 */
export function locateCommentInTexFiles(
  files: Array<{rel: string; raw: string; cleaned: string; lines: string[]}>,
  comment: string,
  limit = 5,
): RebuttalLinkedLocation[] {
  const {keywords, explicitRefs} = extractSearchSignals(comment);
  if (keywords.length === 0 && files.length === 0) return [];

  type Block = {
    file: string;
    line: number;
    endLine: number;
    section: string;
    text: string;
    lower: string;
    hasEq: boolean;
    hasFig: boolean;
    hasTable: boolean;
    hasAlg: boolean;
  };

  const blocks: Block[] = [];

  for (const f of files) {
    let curSection = 'Document';
    let secNum = 0;
    let subSecLetter = 0;
    const roman = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
    let curStart = 1;
    let curLines: string[] = [];

    const flush = (endLine: number) => {
      const joined = curLines.join('\n').trim();
      if (joined.length >= 25) {
        blocks.push({
          file: f.rel,
          line: curStart,
          endLine,
          section: curSection,
          text: joined,
          lower: joined.toLowerCase(),
          hasEq: /\\begin\{(?:equation|align|IEEEeqnarray|subequations)\*?\}|\\label\{eq:/i.test(joined),
          hasFig: /\\begin\{figure\*?\}|\\label\{fig:/i.test(joined),
          hasTable: /\\begin\{table\*?\}|\\label\{tab:/i.test(joined),
          hasAlg: /\\begin\{algorithm\*?\}|\\label\{alg:/i.test(joined),
        });
      }
      curLines = [];
    };

    for (let i = 0; i < f.lines.length; i++) {
      const lineNo = i + 1;
      const rawLine = f.lines[i];
      const secM = /\\section\*?\{([^}]+)\}/.exec(rawLine);
      if (secM) {
        flush(lineNo - 1);
        secNum++;
        subSecLetter = 0;
        curSection = `Section ${roman[secNum] || secNum}: ${secM[1].trim()}`;
        curStart = lineNo;
        curLines = [rawLine];
        continue;
      }
      const subM = /\\subsection\*?\{([^}]+)\}/.exec(rawLine);
      if (subM) {
        flush(lineNo - 1);
        subSecLetter++;
        const letter = String.fromCharCode(64 + Math.min(26, subSecLetter));
        curSection = `Section ${roman[secNum] || secNum}-${letter}: ${subM[1].trim()}`;
        curStart = lineNo;
        curLines = [rawLine];
        continue;
      }
      if (/\\begin\{abstract\}/.test(rawLine)) {
        flush(lineNo - 1);
        curSection = 'Abstract';
        curStart = lineNo;
        curLines = [rawLine];
        continue;
      }

      if (!rawLine.trim()) {
        if (curLines.length >= 2) {
          flush(lineNo - 1);
          curStart = lineNo + 1;
        }
        continue;
      }

      if (curLines.length === 0) curStart = lineNo;
      curLines.push(rawLine);
      if (curLines.length >= 24) {
        flush(lineNo);
        curStart = lineNo + 1;
      }
    }
    flush(f.lines.length);
  }

  const scored: RebuttalLinkedLocation[] = [];
  for (const b of blocks) {
    let score = 0;
    let matchedTerms = 0;
    for (const kw of keywords) {
      if (b.lower.includes(kw)) {
        matchedTerms++;
        score += kw.length >= 6 ? 2.4 : 1.5;
      }
    }

    // Explicit structural reference boosts
    for (const secRef of explicitRefs.sections) {
      const secUpper = secRef.toUpperCase();
      if (b.section.toUpperCase().includes(`SECTION ${secUpper}`) || b.section.toUpperCase().includes(secUpper)) {
        score += 6;
      }
    }
    if (explicitRefs.equations.length > 0 && b.hasEq) {
      score += 2.2;
    }
    if (explicitRefs.figures.length > 0 && b.hasFig) {
      score += 4.5;
    }
    if (explicitRefs.tables.length > 0 && b.hasTable) {
      score += 4.5;
    }
    if (explicitRefs.algorithms.length > 0 && b.hasAlg) {
      score += 4.5;
    }

    if (score > 0 && (matchedTerms >= 2 || score >= 4.5)) {
      const cleanSnippet = b.text
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240);
      scored.push({
        file: b.file,
        line: b.line,
        endLine: b.endLine,
        section: b.section,
        snippet: cleanSnippet,
        score: Math.round(score * 100) / 100,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.line - b.line);
  return scored.slice(0, limit);
}

/**
 * Escapes plain text for LaTeX while keeping inline `$...$` math intact.
 */
function escapeLatexPreservingMath(text: string): string {
  const parts = String(text || '').split(/(\$[^$\n]+\$)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1 && part.startsWith('$') && part.endsWith('$')) {
        return part;
      }
      return part
        .replace(/\\/g, '\\textbackslash{}')
        .replace(/([&%$#_{}])/g, '\\$1')
        .replace(/~/g, '\\textasciitilde{}')
        .replace(/\^/g, '\\textasciicircum{}');
    })
    .join('');
}

export function renderRebuttalTex(round: RebuttalRound): string {
  const byReviewer = groupByReviewer(round.items);

  const lines: string[] = [
    '\\documentclass[11pt,onecolumn]{article}',
    '\\usepackage[margin=1in]{geometry}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage{xcolor}',
    '\\usepackage[colorlinks=true,linkcolor=blue,citecolor=blue,urlcolor=blue]{hyperref}',
    '\\setlength{\\parskip}{0.55em}',
    '\\setlength{\\parindent}{0pt}',
    '',
    '\\definecolor{commentgray}{RGB}{65,75,90}',
    '\\definecolor{revblue}{RGB}{0,70,160}',
    '\\definecolor{resphead}{RGB}{15,23,42}',
    '',
    '\\newcommand{\\reviewercomment}[2]{%',
    '  \\vspace{0.8em}\\noindent\\textbf{\\textcolor{commentgray}{#1:}} \\textit{\\textcolor{commentgray}{#2}}\\par%',
    '}',
    '\\newcommand{\\revisedtext}[1]{%',
    '  \\begin{quote}\\textcolor{revblue}{#1}\\end{quote}%',
    '}',
    '',
    '\\begin{document}',
    '',
    '\\begin{center}',
    `  {\\Large \\textbf{Response to Reviewers --- ${escapeLatexPreservingMath(round.title)}}}\\\\[0.4em]`,
  ];

  if (round.journalName || round.manuscriptId) {
    const meta = [
      round.journalName ? escapeLatexPreservingMath(round.journalName) : '',
      round.manuscriptId ? `Manuscript ID: ${escapeLatexPreservingMath(round.manuscriptId)}` : '',
    ]
      .filter(Boolean)
      .join(' \\quad | \\quad ');
    lines.push(`  {\\normalsize ${meta}}\\\\[0.3em]`);
  }
  lines.push(`  {\\small \\today}`);
  lines.push('\\end{center}');
  lines.push('');
  lines.push(
    'We sincerely thank the Associate Editor and all reviewers for their constructive and insightful comments. We have carefully revised the manuscript accordingly. All major modifications in the revised manuscript are highlighted in \\textcolor{revblue}{blue}. Below, we provide a point-by-point response to each comment.',
  );
  lines.push('');

  for (const [reviewer, items] of byReviewer.entries()) {
    lines.push(`\\section*{Response to ${escapeLatexPreservingMath(reviewer)}}`);
    lines.push('');
    for (const item of items) {
      lines.push(
        `\\reviewercomment{${escapeLatexPreservingMath(item.commentIndex)}}{${escapeLatexPreservingMath(item.originalComment)}}`,
      );
      lines.push('');
      const resp = item.responseDraft.trim()
        ? escapeLatexPreservingMath(item.responseDraft.trim())
        : '\\textit{[Response draft pending.]}';
      lines.push(`\\noindent\\textbf{\\textcolor{resphead}{Response:}} ${resp}`);
      lines.push('');

      if (item.manuscriptLocation.trim()) {
        lines.push(
          `\\noindent\\textbf{Revision Location:} ${escapeLatexPreservingMath(item.manuscriptLocation.trim())}`,
        );
        lines.push('');
      }

      if (item.revisionSummary.trim()) {
        lines.push(`\\noindent\\textbf{Revised Text / Summary (highlighted in blue in manuscript):}`);
        lines.push(`\\revisedtext{${escapeLatexPreservingMath(item.revisionSummary.trim())}}`);
        lines.push('');
      }
      lines.push('\\hrulefill');
      lines.push('');
    }
  }

  lines.push('\\end{document}');
  lines.push('');
  return lines.join('\n');
}

export function renderRebuttalMarkdown(round: RebuttalRound): string {
  const byReviewer = groupByReviewer(round.items);

  const lines: string[] = [
    `# Response to Reviewers — ${round.title}`,
    '',
  ];
  if (round.journalName || round.manuscriptId) {
    lines.push(
      [
        round.journalName ? `**Journal:** ${round.journalName}` : '',
        round.manuscriptId ? `**Manuscript ID:** ${round.manuscriptId}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
    );
    lines.push('');
  }
  lines.push(
    `> Progress: ${round.stats.done} / ${round.stats.total} completed (${round.stats.draft} draft, ${round.stats.todo} todo)`,
  );
  lines.push('');

  for (const [reviewer, items] of byReviewer.entries()) {
    lines.push(`## Response to ${reviewer}`);
    lines.push('');
    for (const item of items) {
      lines.push(`### ${item.commentIndex} (${item.status})`);
      lines.push('');
      lines.push(`> **Reviewer Comment:** ${item.originalComment.replace(/\n/g, '\n> ')}`);
      lines.push('');
      lines.push(`**Response:**`);
      lines.push('');
      lines.push(item.responseDraft.trim() || '_[Response draft pending]_');
      lines.push('');
      if (item.manuscriptLocation.trim()) {
        lines.push(`**Revision Location:** ${item.manuscriptLocation.trim()}`);
        lines.push('');
      }
      if (item.revisionSummary.trim()) {
        lines.push(`**Revision Summary (Blue in Manuscript):**`);
        lines.push('');
        lines.push(item.revisionSummary.trim());
        lines.push('');
      }
      lines.push('---');
      lines.push('');
    }
  }

  return lines.join('\n');
}

type FallbackProjectData = {
  rounds: Array<Omit<RebuttalRound, 'items' | 'stats'>>;
  items: RebuttalItem[];
};

type RegroupEdit = Pick<RebuttalItem, 'id' | 'reviewerLabel' | 'originalComment'> & {remove?: boolean};

// Legacy imports sometimes put the next reviewer's heading at the end of
// the preceding comment. Never use it as evidence of that comment's owner.
function withoutBoundaryHeadings(text: string) {
  const lines = text.split(/\r?\n/);
  const metadata = (line: string) => !line || REVIEWER_HEADER_RE.test(line) ||
    AUTHOR_HEADING.test(line) || SEPARATOR.test(line);
  let start = 0;
  let end = lines.length;
  while (start < end && metadata(lines[start].trim())) start++;
  while (end > start && metadata(lines[end - 1].trim())) end--;
  return lines.slice(start, end).join('\n').trim();
}

function removableHeading(item: RebuttalItem) {
  return !withoutBoundaryHeadings(item.originalComment) && item.status === 'todo' &&
    !item.responseDraft && !item.revisionSummary && !item.manuscriptLocation && !item.linkedLocations.length;
}

function roundVersion(round: RebuttalRound) {
  return createHash('sha256').update(JSON.stringify(round)).digest('hex');
}

function uniqueBodies<T>(items: T[], body: (item: T) => string) {
  const index = new Map<string, T | null>();
  for (const item of items) {
    const key = body(item);
    index.set(key, index.has(key) ? null : item);
  }
  return index;
}

export class RebuttalService {
  private fallbackDir: string;
  private activeDraftAborts = new Map<string, AbortController>();

  constructor(
    private files: FileWorkspace,
    private db: LocalResearchDb,
    dataRoot: string,
    private modelRunner?: KnowledgeModelRunner,
    private knowledge?: KnowledgeStore,
    private skills?: SkillStore,
    private symbols?: SymbolsService,
  ) {
    this.fallbackDir = join(dataRoot, 'rebuttal');
    mkdirSync(this.fallbackDir, {recursive: true});
  }

  close() {
    for (const ac of this.activeDraftAborts.values()) ac.abort();
    this.activeDraftAborts.clear();
  }

  private fallbackPath(projectId: string): string {
    return join(this.fallbackDir, `${projectId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
  }

  private loadFallback(projectId: string): FallbackProjectData {
    const fp = this.fallbackPath(projectId);
    if (!existsSync(fp)) return {rounds: [], items: []};
    try {
      return JSON.parse(readFileSync(fp, 'utf8')) as FallbackProjectData;
    } catch {
      return {rounds: [], items: []};
    }
  }

  private saveFallback(projectId: string, data: FallbackProjectData) {
    writeFileSync(this.fallbackPath(projectId), JSON.stringify(data, null, 2), 'utf8');
  }

  private computeStats(items: RebuttalItem[]) {
    let todo = 0;
    let draft = 0;
    let done = 0;
    for (const it of items) {
      if (it.status === 'done') done++;
      else if (it.status === 'draft') draft++;
      else todo++;
    }
    return {total: items.length, todo, draft, done};
  }

  private rowToItem(r: any): RebuttalItem {
    let linkedLocations: RebuttalLinkedLocation[] = [];
    try {
      const parsed = JSON.parse(String(r.linked_locations_json || '[]'));
      if (Array.isArray(parsed)) linkedLocations = parsed;
    } catch {
      linkedLocations = [];
    }
    const status =
      r.status === 'done' || r.status === 'draft' ? (r.status as RebuttalStatus) : 'todo';
    return {
      id: String(r.id),
      roundId: String(r.round_id),
      projectId: String(r.project_id),
      reviewerLabel: String(r.reviewer_label),
      commentIndex: String(r.comment_index),
      sortOrder: Number(r.sort_order || 0),
      originalComment: String(r.original_comment),
      status,
      manuscriptLocation: String(r.manuscript_location || ''),
      revisionSummary: String(r.revision_summary || ''),
      responseDraft: String(r.response_draft || ''),
      linkedLocations,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  listRounds(projectId: string): RebuttalRound[] {
    this.files.project(projectId);
    if (this.db.available && this.db.raw) {
      const roundRows = this.db.raw
        .prepare('SELECT * FROM rebuttal_rounds WHERE project_id = ? ORDER BY created_at DESC')
        .all(projectId);
      const itemStmt = this.db.raw.prepare(
        'SELECT * FROM rebuttal_items WHERE round_id = ? ORDER BY sort_order ASC, created_at ASC',
      );
      return roundRows.map((r: any) => {
        const items = itemStmt.all(String(r.id)).map((ir: any) => this.rowToItem(ir));
        return {
          id: String(r.id),
          projectId: String(r.project_id),
          title: String(r.title),
          journalName: String(r.journal_name || ''),
          manuscriptId: String(r.manuscript_id || ''),
          rawInput: String(r.raw_input || ''),
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
          items,
          stats: this.computeStats(items),
        };
      });
    }

    const data = this.loadFallback(projectId);
    return data.rounds
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => {
        const items = data.items
          .filter((it) => it.roundId === r.id)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        return {...r, items, stats: this.computeStats(items)};
      });
  }

  getRound(projectId: string, roundId: string): RebuttalRound {
    const found = this.listRounds(projectId).find((r) => r.id === roundId);
    if (!found) throw Error('未找到对应的审稿返修轮次。');
    return found;
  }

  createRound(params: {
    projectId: string;
    title: string;
    journalName?: string;
    manuscriptId?: string;
    rawInput?: string;
  }): RebuttalRound {
    this.files.project(params.projectId);
    const title = String(params.title || '').trim().slice(0, 120) || 'Major Revision R1';
    const now = new Date().toISOString();
    const id = 'reb-round-' + randomUUID().slice(0, 10);
    const journalName = String(params.journalName || '').trim().slice(0, 120);
    const manuscriptId = String(params.manuscriptId || '').trim().slice(0, 80);
    const rawInput = String(params.rawInput || '');

    if (this.db.available && this.db.raw) {
      this.db.raw
        .prepare(`
          INSERT INTO rebuttal_rounds (
            id, project_id, title, journal_name, manuscript_id, raw_input, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(id, params.projectId, title, journalName, manuscriptId, rawInput, now, now);
    } else {
      const data = this.loadFallback(params.projectId);
      data.rounds.push({
        id,
        projectId: params.projectId,
        title,
        journalName,
        manuscriptId,
        rawInput,
        createdAt: now,
        updatedAt: now,
      });
      this.saveFallback(params.projectId, data);
    }

    return this.getRound(params.projectId, id);
  }

  deleteRound(projectId: string, roundId: string): {ok: true} {
    this.files.project(projectId);
    if (this.db.available) {
      this.db.transaction((db) => {
        db.prepare('DELETE FROM rebuttal_items WHERE round_id = ? AND project_id = ?').run(
          roundId,
          projectId,
        );
        db.prepare('DELETE FROM rebuttal_rounds WHERE id = ? AND project_id = ?').run(
          roundId,
          projectId,
        );
      });
      return {ok: true};
    }
    const data = this.loadFallback(projectId);
    data.rounds = data.rounds.filter((r) => r.id !== roundId);
    data.items = data.items.filter((it) => it.roundId !== roundId);
    this.saveFallback(projectId, data);
    return {ok: true};
  }

  private saveItem(item: RebuttalItem) {
    if (this.db.available && this.db.raw) {
      this.db.raw
        .prepare(`
          INSERT OR REPLACE INTO rebuttal_items (
            id, round_id, project_id, reviewer_label, comment_index, sort_order,
            original_comment, status, manuscript_location, revision_summary,
            response_draft, linked_locations_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          item.id,
          item.roundId,
          item.projectId,
          item.reviewerLabel,
          item.commentIndex,
          item.sortOrder,
          item.originalComment,
          item.status,
          item.manuscriptLocation,
          item.revisionSummary,
          item.responseDraft,
          JSON.stringify(item.linkedLocations),
          item.createdAt,
          item.updatedAt,
        );
      return;
    }
    const data = this.loadFallback(item.projectId);
    const idx = data.items.findIndex((x) => x.id === item.id);
    if (idx >= 0) data.items[idx] = item;
    else data.items.push(item);
    this.saveFallback(item.projectId, data);
  }

  getItem(projectId: string, itemId: string): RebuttalItem {
    this.files.project(projectId);
    if (this.db.available && this.db.raw) {
      const row = this.db.raw
        .prepare('SELECT * FROM rebuttal_items WHERE id = ? AND project_id = ?')
        .get(itemId, projectId);
      if (!row) throw Error('未找到对应的审稿意见条目。');
      return this.rowToItem(row);
    }
    const data = this.loadFallback(projectId);
    const found = data.items.find((x) => x.id === itemId);
    if (!found) throw Error('未找到对应的审稿意见条目。');
    return found;
  }

  parseIntoRound(params: {
    projectId: string;
    roundId?: string;
    roundTitle?: string;
    journalName?: string;
    manuscriptId?: string;
    rawText: string;
    autoLocate?: boolean;
  }): {round: RebuttalRound; createdCount: number} {
    const proj = this.files.project(params.projectId);
    const rawText = String(params.rawText || '').trim();
    if (!rawText) throw Error('请先粘贴审稿人意见原文。');

    const parsed = parseReviewerComments(rawText);
    if (!parsed.length) throw Error('仅检测到标题或空编号，请补充审稿意见正文。');
    const round = params.roundId
      ? this.getRound(params.projectId, params.roundId)
      : this.createRound({
          projectId: params.projectId,
          title: params.roundTitle || 'Major Revision R1',
          journalName: params.journalName,
          manuscriptId: params.manuscriptId,
          rawInput: rawText,
        });

    // Load project .tex files once if autoLocate requested
    let texFiles: Array<{rel: string; raw: string; cleaned: string; lines: string[]}> = [];
    if (params.autoLocate !== false) {
      try {
        texFiles = loadProjectTexFiles(proj.root).files;
      } catch {
        texFiles = [];
      }
    }

    const now = new Date().toISOString();
    let order = round.items.reduce((m, it) => Math.max(m, it.sortOrder), 0);

    for (const p of parsed) {
      order++;
      const linked = texFiles.length > 0 ? locateCommentInTexFiles(texFiles, p.originalComment, 4) : [];
      const autoLoc =
        linked.length > 0
          ? `${linked[0].section || linked[0].file} (${linked[0].file}:L${linked[0].line})`
          : '';
      const item: RebuttalItem = {
        id: 'reb-item-' + randomUUID().slice(0, 10),
        roundId: round.id,
        projectId: params.projectId,
        reviewerLabel: p.reviewerLabel,
        commentIndex: p.commentIndex,
        sortOrder: order,
        originalComment: p.originalComment,
        status: 'todo',
        manuscriptLocation: autoLoc,
        revisionSummary: '',
        responseDraft: '',
        linkedLocations: linked,
        createdAt: now,
        updatedAt: now,
      };
      this.saveItem(item);
    }

    if (params.roundId) {
      const rawInput = [round.rawInput, rawText].filter(Boolean).join('\n\n');
      if (this.db.available && this.db.raw) {
        this.db.raw.prepare('UPDATE rebuttal_rounds SET raw_input = ?, updated_at = ? WHERE id = ?')
          .run(rawInput, now, round.id);
      } else {
        const data = this.loadFallback(params.projectId);
        const stored = data.rounds.find((r) => r.id === round.id)!;
        stored.rawInput = rawInput;
        stored.updatedAt = now;
        this.saveFallback(params.projectId, data);
      }
    }

    return {
      round: this.getRound(params.projectId, round.id),
      createdCount: parsed.length,
    };
  }

  previewRegroup(projectId: string, roundId: string) {
    const round = this.getRound(projectId, roundId);
    // Unlabelled input is not evidence that an existing item belongs to Reviewer 1.
    const parsed = splitReviewerComments(round.rawInput, '');
    const source = uniqueBodies(parsed, (item) => item.originalComment);
    const bodies = round.items.map((item) => withoutBoundaryHeadings(item.originalComment));
    const existing = uniqueBodies(bodies, (body) => body);
    const legacy = round.items.some((item, i) => item.originalComment.trim() !== bodies[i]) ||
      round.items.every((item) => item.reviewerLabel === 'Reviewer 1');
    const rows = round.items.map((item, i) => {
      const body = bodies[i];
      const label = existing.get(body) && source.get(body)?.reviewerLabel;
      // A clean round can contain intentional manual assignments. Flag conflicts
      // for review instead of suggesting that a later preview undo them.
      const match = label && (legacy || label === normalizeReviewerLabel(item.reviewerLabel));
      return {
        id: item.id,
        reviewerLabel: match ? label : item.reviewerLabel,
        originalComment: match ? body : item.originalComment,
        matched: Boolean(match),
        headerOnly: !body,
        canRemove: removableHeading(item),
      };
    });
    return {round, version: roundVersion(round), rows};
  }

  applyRegroup(projectId: string, roundId: string, version: string, edits: RegroupEdit[]) {
    const round = this.getRound(projectId, roundId);
    if (version !== roundVersion(round)) throw Error('轮次已有更改，请关闭后重新预览。');
    if (!Array.isArray(edits) || !edits.length) throw Error('请选择需要更改的条目。');
    const items = new Map(round.items.map((item) => [item.id, item]));
    const changes = new Map<string, RebuttalItem | null>();
    const now = new Date().toISOString();
    for (const edit of edits) {
      const item = items.get(edit?.id);
      if (!item || changes.has(item.id)) throw Error('条目不属于当前轮次或重复提交。');
      if (this.activeDraftAborts.has(item.id)) throw Error('正在起草回复，请稍后重新预览。');
      if (edit.remove === true) {
        if (!removableHeading(item)) throw Error('仅可移除没有回复、进度和定位的纯标题。');
        changes.set(item.id, null);
        continue;
      }
      if (typeof edit.reviewerLabel !== 'string' || typeof edit.originalComment !== 'string') {
        throw Error('请填写审稿人和意见正文。');
      }
      const reviewerLabel = normalizeReviewerLabel(edit.reviewerLabel);
      const originalComment = edit.originalComment.trim();
      if (!reviewerLabel || reviewerLabel.length > 60 || !originalComment) throw Error('请检查审稿人和意见正文。');
      changes.set(item.id, {...item, reviewerLabel, originalComment, updatedAt: now});
    }
    if (this.db.available) {
      this.db.transaction((db) => {
        const update = db.prepare('UPDATE rebuttal_items SET reviewer_label = ?, original_comment = ?, updated_at = ? WHERE id = ? AND round_id = ?');
        const remove = db.prepare('DELETE FROM rebuttal_items WHERE id = ? AND round_id = ?');
        for (const [id, item] of changes) {
          if (item) update.run(item.reviewerLabel, item.originalComment, now, id, roundId);
          else remove.run(id, roundId);
        }
        db.prepare('UPDATE rebuttal_rounds SET updated_at = ? WHERE id = ?').run(now, roundId);
      });
    } else {
      const data = this.loadFallback(projectId);
      data.items = data.items.flatMap((item) => changes.has(item.id) ? changes.get(item.id) ?? [] : item);
      data.rounds.find((r) => r.id === roundId)!.updatedAt = now;
      this.saveFallback(projectId, data);
    }
    return this.getRound(projectId, roundId);
  }

  addItem(params: {
    projectId: string;
    roundId: string;
    reviewerLabel?: string;
    commentIndex?: string;
    originalComment: string;
    manuscriptLocation?: string;
  }): RebuttalItem {
    const round = this.getRound(params.projectId, params.roundId);
    const originalComment = String(params.originalComment || '').trim();
    if (!originalComment) throw Error('请输入审稿意见内容。');
    const reviewerLabel = normalizeReviewerLabel(params.reviewerLabel || '').slice(0, 60) || 'Reviewer 1';
    const existingForReviewer = groupByReviewer(round.items).get(reviewerLabel)?.length || 0;
    const commentIndex =
      String(params.commentIndex || '').trim().slice(0, 40) || `Comment ${existingForReviewer + 1}`;
    const maxOrder = round.items.reduce((m, it) => Math.max(m, it.sortOrder), 0);
    const now = new Date().toISOString();

    const item: RebuttalItem = {
      id: 'reb-item-' + randomUUID().slice(0, 10),
      roundId: round.id,
      projectId: params.projectId,
      reviewerLabel,
      commentIndex,
      sortOrder: maxOrder + 1,
      originalComment,
      status: 'todo',
      manuscriptLocation: String(params.manuscriptLocation || '').trim().slice(0, 200),
      revisionSummary: '',
      responseDraft: '',
      linkedLocations: [],
      createdAt: now,
      updatedAt: now,
    };
    this.saveItem(item);
    return item;
  }

  updateItem(
    projectId: string,
    itemId: string,
    patch: {
      reviewerLabel?: string;
      commentIndex?: string;
      originalComment?: string;
      status?: RebuttalStatus;
      manuscriptLocation?: string;
      revisionSummary?: string;
      responseDraft?: string;
    },
  ): RebuttalItem {
    const item = this.getItem(projectId, itemId);
    const updated: RebuttalItem = {
      ...item,
      reviewerLabel:
        patch.reviewerLabel !== undefined
          ? normalizeReviewerLabel(patch.reviewerLabel).slice(0, 60) || item.reviewerLabel
          : item.reviewerLabel,
      commentIndex:
        patch.commentIndex !== undefined
          ? String(patch.commentIndex).trim().slice(0, 40) || item.commentIndex
          : item.commentIndex,
      originalComment:
        patch.originalComment !== undefined
          ? String(patch.originalComment).trim() || item.originalComment
          : item.originalComment,
      status:
        patch.status && ['todo', 'draft', 'done'].includes(patch.status)
          ? patch.status
          : item.status,
      manuscriptLocation:
        patch.manuscriptLocation !== undefined
          ? String(patch.manuscriptLocation).slice(0, 240)
          : item.manuscriptLocation,
      revisionSummary:
        patch.revisionSummary !== undefined
          ? String(patch.revisionSummary).slice(0, 12000)
          : item.revisionSummary,
      responseDraft:
        patch.responseDraft !== undefined
          ? String(patch.responseDraft).slice(0, 24000)
          : item.responseDraft,
      updatedAt: new Date().toISOString(),
    };
    this.saveItem(updated);
    return updated;
  }

  deleteItem(projectId: string, itemId: string): {ok: true; roundId: string} {
    const item = this.getItem(projectId, itemId);
    if (this.db.available && this.db.raw) {
      this.db.raw
        .prepare('DELETE FROM rebuttal_items WHERE id = ? AND project_id = ?')
        .run(itemId, projectId);
    } else {
      const data = this.loadFallback(projectId);
      data.items = data.items.filter((x) => x.id !== itemId);
      this.saveFallback(projectId, data);
    }
    return {ok: true, roundId: item.roundId};
  }

  locateItemInManuscript(projectId: string, itemId: string): RebuttalItem {
    const proj = this.files.project(projectId);
    const item = this.getItem(projectId, itemId);
    let texFiles: Array<{rel: string; raw: string; cleaned: string; lines: string[]}> = [];
    try {
      texFiles = loadProjectTexFiles(proj.root).files;
    } catch {
      texFiles = [];
    }
    const locations = locateCommentInTexFiles(texFiles, item.originalComment, 5);
    const autoLoc =
      !item.manuscriptLocation.trim() && locations.length > 0
        ? `${locations[0].section || locations[0].file} (${locations[0].file}:L${locations[0].line})`
        : item.manuscriptLocation;

    const updated: RebuttalItem = {
      ...item,
      linkedLocations: locations,
      manuscriptLocation: autoLoc,
      updatedAt: new Date().toISOString(),
    };
    this.saveItem(updated);
    return updated;
  }

  private buildDraftContext(projectId: string, item: RebuttalItem, userGuidance?: string) {
    // 1. Linked manuscript excerpts (auto-locate if empty)
    let linked = item.linkedLocations;
    if (linked.length === 0) {
      try {
        const proj = this.files.project(projectId);
        const texFiles = loadProjectTexFiles(proj.root).files;
        linked = locateCommentInTexFiles(texFiles, item.originalComment, 3);
      } catch {
        linked = [];
      }
    }

    const manuscriptBlock =
      linked.length > 0
        ? linked
            .slice(0, 3)
            .map(
              (loc, idx) =>
                `[原稿相关片段 ${idx + 1}] ${loc.file}:L${loc.line}-${loc.endLine} (${loc.section || '正文'})\n${loc.snippet}`,
            )
            .join('\n\n')
        : '（未自动匹配到原稿段落，请勿编造未给出的公式号或数值。）';

    // 2. Mounted knowledge base hits
    const kbRes = this.knowledge
      ? this.knowledge.buildAgentKnowledgeContext(item.originalComment)
      : {hits: [], promptBlock: ''};

    // 3. Built-in IEEE Rebuttal SKILL guidance
    const rebuttalSkill = this.skills
      ?.list()
      .find((s) => s.id === 'builtin-ieee-rebuttal-response');
    const skillText =
      rebuttalSkill?.translations?.en?.text || rebuttalSkill?.originalContent || '';

    // 4. Project symbols block (if enabled)
    const symCtx = this.symbols?.buildAgentSymbolsPromptBlock(projectId);

    const systemPromptParts = [
      'You are an experienced IEEE Transactions corresponding author drafting a polite, rigorous, evidence-backed English Point-to-Point Response to a reviewer comment.',
      'Strict rules:',
      '1. Follow the four-part IEEE rebuttal structure: (a) brief courteous acknowledgement, (b) direct core answer / clarification, (c) concrete technical justification based ONLY on the provided manuscript excerpts, revision summary, and mounted knowledge references, (d) explicit citation of where the manuscript was revised (highlighted in blue) when applicable.',
      '2. NEVER fabricate simulation numbers, convergence iterations, equations, or references not present in the provided context. If exact new numerical results are not supplied, insert clear placeholders like [XX.X%] or [Fig. X].',
      '3. Output ONLY the clean English response text ready to be placed under "Response:" in Response_to_Reviewers.tex (keep inline LaTeX math like $P_{\\max}$ intact).',
    ];
    if (skillText) {
      systemPromptParts.push(`\n[IEEE Rebuttal Guidelines]\n${skillText.slice(0, 2600)}`);
    }
    if (symCtx?.promptBlock) {
      systemPromptParts.push(`\n${symCtx.promptBlock.slice(0, 1600)}`);
    }

    const userPromptParts = [
      `Reviewer: ${item.reviewerLabel}`,
      `Comment Index: ${item.commentIndex}`,
      `Original Reviewer Comment:\n${item.originalComment}`,
      item.manuscriptLocation
        ? `Target Revision Location in Manuscript: ${item.manuscriptLocation}`
        : '',
      item.revisionSummary
        ? `Author's Actual Revision Summary / Added Text:\n${item.revisionSummary}`
        : '',
      userGuidance && userGuidance.trim()
        ? `Author's Additional Guidance for This Reply:\n${userGuidance.trim()}`
        : '',
      `\nRelevant Manuscript Excerpts:\n${manuscriptBlock}`,
      kbRes.hits.length > 0 ? `\n${kbRes.promptBlock.slice(0, 2200)}` : '',
    ].filter(Boolean);

    const systemPrompt = systemPromptParts.join('\n');
    const userPrompt = userPromptParts.join('\n\n');

    return {
      systemPrompt,
      userPrompt,
      linkedExcerptCount: linked.length,
      knowledgeHitCount: kbRes.hits.length,
      hasRebuttalSkill: Boolean(skillText),
      hasSymbols: Boolean(symCtx?.promptBlock),
    };
  }

  async estimateItemDraft(
    projectId: string,
    itemId: string,
    userGuidance?: string,
  ): Promise<RebuttalDraftEstimate> {
    const item = this.getItem(projectId, itemId);
    const ctx = this.buildDraftContext(projectId, item, userGuidance);
    const totalInput = `${ctx.systemPrompt}\n${ctx.userPrompt}`;
    const estimatedInputTokens = estimateTokenCount(totalInput);
    const estimatedOutputTokens = 450;
    const estimatedTotalTokens = estimatedInputTokens + estimatedOutputTokens;

    const modelState = this.modelRunner
      ? await this.modelRunner.isReady()
      : {ready: false, label: '未配置', message: '未初始化模型服务'};

    return {
      itemId: item.id,
      reviewerLabel: item.reviewerLabel,
      commentIndex: item.commentIndex,
      linkedExcerptCount: ctx.linkedExcerptCount,
      knowledgeHitCount: ctx.knowledgeHitCount,
      hasRebuttalSkill: ctx.hasRebuttalSkill,
      hasSymbols: ctx.hasSymbols,
      inputChars: totalInput.length,
      estimatedInputTokens,
      estimatedOutputTokens,
      estimatedTotalTokens,
      modelReady: modelState.ready,
      modelLabel: modelState.label,
      modelMessage: modelState.message,
      warningText: `将调用当前已配置模型为「${item.reviewerLabel} · ${item.commentIndex}」起草英文 IEEE Point-to-Point 回复（预估输入约 ${estimatedInputTokens.toLocaleString()} Tokens，输出约 ${estimatedOutputTokens.toLocaleString()} Tokens，合计约 ${estimatedTotalTokens.toLocaleString()} Tokens）。`,
    };
  }

  async draftItemResponse(
    projectId: string,
    itemId: string,
    options: {confirm: boolean; userGuidance?: string},
  ): Promise<RebuttalItem> {
    if (options?.confirm !== true) {
      throw Error('AI 起草审稿回复将调用模型并消耗 Token，必须由用户显式确认后才能执行。');
    }
    const item = this.getItem(projectId, itemId);
    if (!this.modelRunner) {
      const err: any = Error('模型服务未初始化，请先前往「设置 -> 模型与 API」完成配置。');
      err.code = 'MODEL_NOT_CONFIGURED';
      throw err;
    }
    const ready = await this.modelRunner.isReady();
    if (!ready.ready) {
      const err: any = Error(
        `当前尚未配置或登录模型，无法起草审稿回复（${ready.message}）。请前往「设置 -> 模型与 API」完成配置。`,
      );
      err.code = 'MODEL_NOT_CONFIGURED';
      throw err;
    }

    // Cancel any existing in-flight draft for this item
    this.activeDraftAborts.get(itemId)?.abort();
    const ac = new AbortController();
    this.activeDraftAborts.set(itemId, ac);

    try {
      const ctx = this.buildDraftContext(projectId, item, options.userGuidance);
      const output = await this.modelRunner.generate({
        systemPrompt: ctx.systemPrompt,
        userPrompt: ctx.userPrompt,
        signal: ac.signal,
      });
      if (ac.signal.aborted) {
        throw Error('已取消 AI 起草。');
      }
      const cleaned = String(output || '').trim();
      if (!cleaned) throw Error('模型未返回有效回复内容。');

      return this.updateItem(projectId, itemId, {
        responseDraft: cleaned,
        status: item.status === 'done' ? 'done' : 'draft',
      });
    } finally {
      if (this.activeDraftAborts.get(itemId) === ac) {
        this.activeDraftAborts.delete(itemId);
      }
    }
  }

  cancelItemDraft(itemId: string): {ok: true; canceled: boolean} {
    const ac = this.activeDraftAborts.get(itemId);
    if (ac) {
      ac.abort();
      this.activeDraftAborts.delete(itemId);
      return {ok: true, canceled: true};
    }
    return {ok: true, canceled: false};
  }

  exportRound(
    projectId: string,
    roundId: string,
    format: 'tex' | 'md' = 'tex',
  ): {fileName: string; mimeType: string; content: string} {
    const round = this.getRound(projectId, roundId);
    if (format === 'md') {
      return {
        fileName: 'Response_to_Reviewers.md',
        mimeType: 'text/markdown; charset=utf-8',
        content: renderRebuttalMarkdown(round),
      };
    }
    return {
      fileName: 'Response_to_Reviewers.tex',
      mimeType: 'application/x-tex; charset=utf-8',
      content: renderRebuttalTex(round),
    };
  }
}
