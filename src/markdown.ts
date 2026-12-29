export type InlineNode =
  | {type: 'text'; value: string}
  | {type: 'code'; value: string}
  | {type: 'math'; content: string; display: boolean}
  | {type: 'strong'; children: InlineNode[]}
  | {type: 'em'; children: InlineNode[]}
  | {type: 'strike'; children: InlineNode[]}
  | {type: 'link'; text: string; href: string}
  | {type: 'break'};

export type TableAlign = 'left' | 'center' | 'right' | null;

export type ListItemNode = {
  inlines: InlineNode[];
  children: MarkdownBlock[];
};

export type MarkdownBlock =
  | {type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: InlineNode[]}
  | {type: 'paragraph'; inlines: InlineNode[]}
  | {type: 'code'; lang: string; content: string; closed: boolean}
  | {type: 'math'; content: string; closed: boolean}
  | {type: 'list'; ordered: boolean; start: number; items: ListItemNode[]}
  | {type: 'table'; headers: InlineNode[][]; alignments: TableAlign[]; rows: InlineNode[][][]}
  | {type: 'blockquote'; blocks: MarkdownBlock[]}
  | {type: 'hr'};

const MAX_BLOCK_DEPTH = 8;
const MAX_INLINE_DEPTH = 6;

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;
const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const HR_RE = /^ {0,3}(?:(-[ \t]*){3,}|(\*[ \t]*){3,}|(_[ \t]*){3,})$/;
const BLOCKQUOTE_RE = /^ {0,3}> ?(.*)$/;
const UL_ITEM_RE = /^( *)([-*+])[ \t]+(.*)$/;
const OL_ITEM_RE = /^( *)(\d{1,9})[.)][ \t]+(.*)$/;
const TABLE_SEP_CELL_RE = /^:?-{1,}:?$/;
const ESCAPABLE_RE = /^[\\`*_{}[\]()#+\-.!~|<>$]/;

function findMathCloseDelim(text: string, from: number, delim: '$$' | '\\)' | '\\]'): number {
  let j = from;
  if (delim === '$$') {
    while (j < text.length) {
      if (text[j] === '\\') {
        j += 2;
        continue;
      }
      if (text[j] === '$' && text[j + 1] === '$') {
        return j;
      }
      j++;
    }
    return -1;
  }
  const closeChar = delim[1];
  while (j < text.length) {
    if (text[j] === '\\') {
      if (text[j + 1] === closeChar) return j;
      j += 2;
      continue;
    }
    j++;
  }
  return -1;
}

function findInlineDollarMathEnd(text: string, openIdx: number): number {
  if (text[openIdx] !== '$' || text[openIdx + 1] === '$') return -1;
  if (openIdx + 1 >= text.length || /\s/.test(text[openIdx + 1])) return -1;

  let j = openIdx + 1;
  while (j < text.length) {
    const ch = text[j];
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === '\n') return -1;
    if (ch === '$') {
      if (text[j + 1] === '$') return -1;
      const prev = text[j - 1];
      const next = text[j + 1];
      if (j > openIdx + 1 && !/\s/.test(prev) && (!next || !/[0-9]/.test(next))) {
        return j;
      }
      return -1;
    }
    j++;
  }
  return -1;
}

function matchBlockMath(
  lines: string[],
  startIndex: number,
): {content: string; closed: boolean; nextIndex: number} | null {
  const trimmed = lines[startIndex].trim();
  const isDollar = trimmed.startsWith('$$');
  const isBracket = !isDollar && trimmed.startsWith('\\[');
  if (!isDollar && !isBracket) return null;

  const closeDelim: '$$' | '\\]' = isDollar ? '$$' : '\\]';
  const rest = trimmed.slice(2);

  if (rest.length > 0) {
    const sameLineClose = findMathCloseDelim(rest, 0, closeDelim);
    if (sameLineClose !== -1) {
      const trailing = rest.slice(sameLineClose + 2).trim();
      if (trailing.length > 0) {
        // Inline math followed by text on the same line (e.g. "$$a$$ and $$b$$")
        return null;
      }
      return {
        content: rest.slice(0, sameLineClose).trim(),
        closed: true,
        nextIndex: startIndex + 1,
      };
    }
  }

  const mathLines: string[] = [];
  if (rest.trim().length > 0) mathLines.push(rest);

  let j = startIndex + 1;
  while (j < lines.length) {
    const line = lines[j];
    const closeIdx = findMathCloseDelim(line, 0, closeDelim);
    if (closeIdx !== -1 && line.slice(closeIdx + 2).trim() === '') {
      const before = line.slice(0, closeIdx);
      if (before.trim().length > 0) mathLines.push(before);
      return {
        content: mathLines.join('\n').trim(),
        closed: true,
        nextIndex: j + 1,
      };
    }
    mathLines.push(line);
    j++;
  }

  return {
    content: mathLines.join('\n').trim(),
    closed: false,
    nextIndex: j,
  };
}

export function isSafeUrl(raw: string): boolean {
  const cleaned = raw.replace(/[\u0000-\u001F\u007F\s]+/g, '').trim();
  if (!cleaned) return false;
  return /^(https?:|mailto:)/i.test(cleaned);
}

function matchFenceOpen(line: string): {char: '`' | '~'; length: number; lang: string} | null {
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  const fence = m[1];
  const info = m[2] ?? '';
  const char = fence[0] as '`' | '~';
  // CommonMark: backtick fence info strings cannot contain backticks (prevents matching ```inline```).
  if (char === '`' && info.includes('`')) return null;
  const lang = info.trim().split(/\s+/)[0] || '';
  return {char, length: fence.length, lang};
}

function isFenceClose(line: string, char: '`' | '~', minLength: number): boolean {
  const trimmed = line.replace(/^ {0,3}/, '');
  let count = 0;
  while (count < trimmed.length && trimmed[count] === char) count++;
  if (count < minLength) return false;
  return /^[ \t]*$/.test(trimmed.slice(count));
}

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !/(?:^|[^\\])(?:\\\\)*\\\|$/.test(s)) {
    s = s.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let codeTickLen = 0;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (!inCode && ch === '\\' && i + 1 < s.length) {
      if (s[i + 1] === '(' || s[i + 1] === '[') {
        const delim = s[i + 1] === '(' ? '\\)' : '\\]';
        const closeIdx = findMathCloseDelim(s, i + 2, delim);
        if (closeIdx !== -1) {
          current += s.slice(i, closeIdx + 2);
          i = closeIdx + 1;
          continue;
        }
      }
      if (s[i + 1] === '|') {
        current += '|';
        i++;
        continue;
      }
    }
    if (!inCode && ch === '$') {
      if (s[i + 1] === '$') {
        const closeIdx = findMathCloseDelim(s, i + 2, '$$');
        if (closeIdx !== -1) {
          current += s.slice(i, closeIdx + 2);
          i = closeIdx + 1;
          continue;
        }
      } else {
        const closeIdx = findInlineDollarMathEnd(s, i);
        if (closeIdx !== -1) {
          current += s.slice(i, closeIdx + 1);
          i = closeIdx;
          continue;
        }
      }
    }
    if (ch === '`') {
      let len = 1;
      while (i + len < s.length && s[i + len] === '`') len++;
      if (!inCode) {
        inCode = true;
        codeTickLen = len;
      } else if (len === codeTickLen) {
        inCode = false;
        codeTickLen = 0;
      }
      current += s.slice(i, i + len);
      i += len - 1;
      continue;
    }
    if (!inCode && ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes('-')) return null;
  if (!line.includes('|') && !/^\s*:?-{3,}:?\s*$/.test(line)) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!TABLE_SEP_CELL_RE.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) alignments.push('center');
    else if (right) alignments.push('right');
    else if (left) alignments.push('left');
    else alignments.push(null);
  }
  return alignments;
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const headerLine = lines[index];
  const sepLine = lines[index + 1];
  if (!headerLine.includes('|')) return false;
  const alignments = parseTableSeparator(sepLine);
  if (!alignments) return false;
  const headerCells = splitTableRow(headerLine);
  return headerCells.length === alignments.length && headerCells.length > 0;
}

function matchListLine(
  line: string,
): {indent: number; ordered: boolean; start: number; content: string} | null {
  if (HR_RE.test(line)) return null;
  const ul = UL_ITEM_RE.exec(line);
  if (ul) {
    return {indent: ul[1].length, ordered: false, start: 1, content: ul[3]};
  }
  const ol = OL_ITEM_RE.exec(line);
  if (ol) {
    return {indent: ol[1].length, ordered: true, start: Number.parseInt(ol[2], 10) || 1, content: ol[3]};
  }
  return null;
}

function isBlockStarter(lines: string[], index: number): boolean {
  const line = lines[index];
  if (!line.trim()) return true;
  if (matchFenceOpen(line)) return true;
  if (matchBlockMath(lines, index)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (matchListLine(line)) return true;
  if (isTableStart(lines, index)) return true;
  return false;
}

function pushText(nodes: InlineNode[], value: string) {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text') {
    last.value += value;
  } else {
    nodes.push({type: 'text', value});
  }
}

function findMatchingMarker(text: string, from: number, marker: string): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === '\\') {
      if (text[i + 1] === '(' || text[i + 1] === '[') {
        const delim = text[i + 1] === '(' ? '\\)' : '\\]';
        const closeMath = findMathCloseDelim(text, i + 2, delim);
        if (closeMath !== -1) {
          i = closeMath + 2;
          continue;
        }
      }
      i += 2;
      continue;
    }
    if (text[i] === '$') {
      if (text[i + 1] === '$') {
        const closeMath = findMathCloseDelim(text, i + 2, '$$');
        if (closeMath !== -1) {
          i = closeMath + 2;
          continue;
        }
      } else {
        const closeMath = findInlineDollarMathEnd(text, i);
        if (closeMath !== -1) {
          i = closeMath + 1;
          continue;
        }
      }
    }
    if (text[i] === '`') {
      let tickLen = 1;
      while (i + tickLen < text.length && text[i + tickLen] === '`') tickLen++;
      const closeTick = findClosingBackticks(text, i + tickLen, tickLen);
      if (closeTick !== -1) {
        i = closeTick + tickLen;
        continue;
      }
      i += tickLen;
      continue;
    }
    if (text.startsWith(marker, i)) {
      if (marker === '*' && text.startsWith('**', i)) {
        i += 2;
        continue;
      }
      const prev = i > from ? text[i - 1] : '';
      if (prev && !/\s/.test(prev)) {
        return i;
      }
    }
    i++;
  }
  return -1;
}

function findClosingBackticks(text: string, from: number, count: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === '`') {
      let len = 1;
      while (i + len < text.length && text[i + len] === '`') len++;
      if (len === count) return i;
      i += len;
      continue;
    }
    i++;
  }
  return -1;
}

function parseLinkAt(text: string, start: number): {text: string; href: string; end: number} | null {
  if (text[start] !== '[') return null;
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] === '\n' || text[i] === '[') return null;
    if (text[i] === ']') break;
    i++;
  }
  if (i >= text.length || text[i] !== ']' || text[i + 1] !== '(') return null;
  const label = text.slice(start + 1, i);
  if (!label) return null;

  let j = i + 2;
  let parenDepth = 0;
  while (j < text.length) {
    const ch = text[j];
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === '\n') return null;
    if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      if (parenDepth === 0) {
        const href = text.slice(i + 2, j).trim();
        return {text: label, href, end: j + 1};
      }
      parenDepth--;
    }
    j++;
  }
  return null;
}

export function parseInline(text: string, depth = 0): InlineNode[] {
  if (!text) return [];
  if (depth >= MAX_INLINE_DEPTH) return [{type: 'text', value: text}];

  const nodes: InlineNode[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // LaTeX inline math \(...\) and display-inline \[...\] (checked BEFORE escaped punctuation)
    if (ch === '\\' && (text[i + 1] === '(' || text[i + 1] === '[')) {
      const display = text[i + 1] === '[';
      const closeIdx = findMathCloseDelim(text, i + 2, display ? '\\]' : '\\)');
      if (closeIdx !== -1) {
        const content = text.slice(i + 2, closeIdx).trim();
        if (content.length > 0) {
          nodes.push({type: 'math', content, display});
          i = closeIdx + 2;
          continue;
        }
      }
    }

    // Escaped punctuation (including \$)
    if (ch === '\\' && i + 1 < text.length && ESCAPABLE_RE.test(text[i + 1])) {
      pushText(nodes, text[i + 1]);
      i += 2;
      continue;
    }

    // Inline code span (`...` or ``...``) — takes priority over math and emphasis
    if (ch === '`') {
      let tickLen = 1;
      while (i + tickLen < text.length && text[i + tickLen] === '`') tickLen++;
      const closeIdx = findClosingBackticks(text, i + tickLen, tickLen);
      if (closeIdx !== -1) {
        let code = text.slice(i + tickLen, closeIdx);
        if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code)) {
          code = code.slice(1, -1);
        }
        nodes.push({type: 'code', value: code});
        i = closeIdx + tickLen;
        continue;
      }
      // Unclosed backtick (e.g. during streaming): emit literally.
      pushText(nodes, text.slice(i, i + tickLen));
      i += tickLen;
      continue;
    }

    // Inline math $...$ and inline display math $$...$$ (higher priority than * and _)
    if (ch === '$') {
      if (text[i + 1] === '$') {
        const closeIdx = findMathCloseDelim(text, i + 2, '$$');
        if (closeIdx !== -1) {
          const content = text.slice(i + 2, closeIdx).trim();
          if (content.length > 0) {
            nodes.push({type: 'math', content, display: true});
            i = closeIdx + 2;
            continue;
          }
        }
      } else {
        const closeIdx = findInlineDollarMathEnd(text, i);
        if (closeIdx !== -1) {
          const content = text.slice(i + 1, closeIdx).trim();
          if (content.length > 0) {
            nodes.push({type: 'math', content, display: false});
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }

    // Safe link [label](url)
    if (ch === '[') {
      const link = parseLinkAt(text, i);
      if (link) {
        if (isSafeUrl(link.href)) {
          nodes.push({type: 'link', text: link.text, href: link.href});
        } else {
          // Disallow unsafe schemes such as javascript:, data:, vbscript:
          pushText(nodes, link.text);
        }
        i = link.end;
        continue;
      }
    }

    // Strong **...**
    if (ch === '*' && text[i + 1] === '*' && i + 2 < text.length && !/\s/.test(text[i + 2])) {
      const closeIdx = findMatchingMarker(text, i + 2, '**');
      if (closeIdx !== -1) {
        nodes.push({type: 'strong', children: parseInline(text.slice(i + 2, closeIdx), depth + 1)});
        i = closeIdx + 2;
        continue;
      }
    }

    // Strong __...__ only at non-word boundaries so snake_case identifiers stay intact
    if (
      ch === '_' &&
      text[i + 1] === '_' &&
      (i === 0 || !/[A-Za-z0-9_]/.test(text[i - 1])) &&
      i + 2 < text.length &&
      !/\s/.test(text[i + 2])
    ) {
      const closeIdx = findMatchingMarker(text, i + 2, '__');
      if (closeIdx !== -1) {
        const afterChar = text[closeIdx + 2];
        if (!afterChar || !/[A-Za-z0-9_]/.test(afterChar)) {
          nodes.push({type: 'strong', children: parseInline(text.slice(i + 2, closeIdx), depth + 1)});
          i = closeIdx + 2;
          continue;
        }
      }
    }

    // Strikethrough ~~...~~
    if (ch === '~' && text[i + 1] === '~' && i + 2 < text.length && !/\s/.test(text[i + 2])) {
      const closeIdx = findMatchingMarker(text, i + 2, '~~');
      if (closeIdx !== -1) {
        nodes.push({type: 'strike', children: parseInline(text.slice(i + 2, closeIdx), depth + 1)});
        i = closeIdx + 2;
        continue;
      }
    }

    // Emphasis *...* (not ** and not surrounded by spaces)
    if (ch === '*' && text[i + 1] !== '*' && i + 1 < text.length && !/\s/.test(text[i + 1])) {
      const closeIdx = findMatchingMarker(text, i + 1, '*');
      if (closeIdx !== -1) {
        nodes.push({type: 'em', children: parseInline(text.slice(i + 1, closeIdx), depth + 1)});
        i = closeIdx + 1;
        continue;
      }
    }

    pushText(nodes, ch);
    i++;
  }

  return nodes;
}

function parseParagraphLines(lines: string[]): InlineNode[] {
  const result: InlineNode[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    if (idx > 0) result.push({type: 'break'});
    const parsed = parseInline(lines[idx]);
    for (const node of parsed) result.push(node);
  }
  return result;
}

export function parseMarkdown(source: string, depth = 0): MarkdownBlock[] {
  if (!source) return [];
  const normalized = source.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // 1. Fenced code block (supports streaming unclosed fences)
    const fence = matchFenceOpen(line);
    if (fence) {
      i++;
      const codeLines: string[] = [];
      let closed = false;
      while (i < lines.length) {
        if (isFenceClose(lines[i], fence.char, fence.length)) {
          closed = true;
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({
        type: 'code',
        lang: fence.lang,
        content: codeLines.join('\n'),
        closed,
      });
      continue;
    }

    // 1b. Block math ($$...$$ or \[...\], single-line or multi-line)
    const blockMath = matchBlockMath(lines, i);
    if (blockMath) {
      blocks.push({
        type: 'math',
        content: blockMath.content,
        closed: blockMath.closed,
      });
      i = blockMath.nextIndex;
      continue;
    }

    // 2. Heading
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      const content = (headingMatch[2] || '').replace(/[ \t]+#+[ \t]*$/, '').trim();
      blocks.push({
        type: 'heading',
        level,
        inlines: parseInline(content),
      });
      i++;
      continue;
    }

    // 3. Table
    if (isTableStart(lines, i)) {
      const headerCells = splitTableRow(lines[i]);
      const alignments = parseTableSeparator(lines[i + 1])!;
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length) {
        const rowLine = lines[i];
        if (!rowLine.trim() || !rowLine.includes('|')) break;
        if (matchFenceOpen(rowLine) || HEADING_RE.test(rowLine) || HR_RE.test(rowLine)) break;
        const rawCells = splitTableRow(rowLine);
        const row: InlineNode[][] = [];
        for (let c = 0; c < headerCells.length; c++) {
          row.push(parseInline(rawCells[c] ?? ''));
        }
        rows.push(row);
        i++;
      }
      blocks.push({
        type: 'table',
        headers: headerCells.map((cell) => parseInline(cell)),
        alignments,
        rows,
      });
      continue;
    }

    // 4. Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({type: 'hr'});
      i++;
      continue;
    }

    // 5. Blockquote
    if (BLOCKQUOTE_RE.test(line) && depth < MAX_BLOCK_DEPTH) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i]);
        if (!qm) break;
        quoteLines.push(qm[1]);
        i++;
      }
      blocks.push({
        type: 'blockquote',
        blocks: parseMarkdown(quoteLines.join('\n'), depth + 1),
      });
      continue;
    }

    // 6. Ordered or unordered list (supports nested sub-lists and indented blocks)
    const firstList = matchListLine(line);
    if (firstList && depth < MAX_BLOCK_DEPTH) {
      const baseIndent = firstList.indent;
      const ordered = firstList.ordered;
      const start = firstList.start;
      const items: ListItemNode[] = [];

      while (i < lines.length) {
        const currentMatch = matchListLine(lines[i]);
        if (
          !currentMatch ||
          currentMatch.indent !== baseIndent ||
          currentMatch.ordered !== ordered
        ) {
          break;
        }

        const itemHeadLines: string[] = [currentMatch.content];
        const nestedLines: string[] = [];
        let collectingNested = false;
        i++;

        while (i < lines.length) {
          const nextLine = lines[i];

          // Handle blank lines inside a list item only if followed by deeper indented content
          if (!nextLine.trim()) {
            let lookahead = i + 1;
            while (lookahead < lines.length && !lines[lookahead].trim()) lookahead++;
            if (lookahead < lines.length) {
              const afterBlank = lines[lookahead];
              const afterIndent = afterBlank.length - afterBlank.trimStart().length;
              if (afterIndent > baseIndent) {
                collectingNested = true;
                nestedLines.push('');
                i++;
                continue;
              }
            }
            break;
          }

          const nextIndent = nextLine.length - nextLine.trimStart().length;
          if (nextIndent <= baseIndent) {
            break;
          }

          const nextList = matchListLine(nextLine);
          const nextStartsBlock =
            Boolean(nextList) ||
            Boolean(matchFenceOpen(nextLine.trimStart())) ||
            Boolean(matchBlockMath(lines, i)) ||
            BLOCKQUOTE_RE.test(nextLine.trimStart());

          if (collectingNested || nextStartsBlock) {
            collectingNested = true;
            nestedLines.push(nextLine);
          } else {
            itemHeadLines.push(nextLine.trim());
          }
          i++;
        }

        let children: MarkdownBlock[] = [];
        if (nestedLines.length > 0) {
          const nonEmptyIndents = nestedLines
            .filter((l) => l.trim().length > 0)
            .map((l) => l.length - l.trimStart().length);
          const dedent = nonEmptyIndents.length > 0 ? Math.min(...nonEmptyIndents) : baseIndent + 2;
          const dedented = nestedLines
            .map((l) => (l.length >= dedent ? l.slice(dedent) : l.trimStart()))
            .join('\n');
          children = parseMarkdown(dedented, depth + 1);
        }

        items.push({
          inlines: parseParagraphLines(itemHeadLines),
          children,
        });

        // Allow a single blank line between loose items of the same list
        if (i < lines.length && !lines[i].trim()) {
          let lookahead = i + 1;
          while (lookahead < lines.length && !lines[lookahead].trim()) lookahead++;
          if (lookahead < lines.length) {
            const aheadMatch = matchListLine(lines[lookahead]);
            if (
              aheadMatch &&
              aheadMatch.indent === baseIndent &&
              aheadMatch.ordered === ordered
            ) {
              i = lookahead;
            }
          }
        }
      }

      blocks.push({type: 'list', ordered, start, items});
      continue;
    }

    // 7. Paragraph
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length && !isBlockStarter(lines, i)) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({
      type: 'paragraph',
      inlines: parseParagraphLines(paraLines),
    });
  }

  return blocks;
}
