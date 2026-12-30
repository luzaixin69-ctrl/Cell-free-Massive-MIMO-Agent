/**
 * Export conversation / report content to Markdown, HTML, Word (.docx) and PDF.
 *
 * Everything is produced in memory and handed back base64-encoded so the browser performs
 * the actual download. The server never writes an export into the user's filesystem.
 *
 * PDF strategy, in order of preference (see `probePdfEngines`):
 *   1. headless Chromium through puppeteer-core, driving a Chrome/Edge already installed
 *      on this machine. Renders the same KaTeX + HTML the app shows. Preferred.
 *   2. XeLaTeX from a local TeX Live. pdflatex cannot typeset Chinese, so any content with
 *      CJK characters must go through xelatex with a local CJK font.
 *   3. Self-contained HTML plus an explicit "print to PDF from your browser" message.
 */

import {execFile} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import katex from 'katex';
import {parseMarkdown, isSafeUrl, type InlineNode, type MarkdownBlock} from '../src/markdown.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PROJECT_ROOT = join(HERE, '..');
const KATEX_DIST = join(PROJECT_ROOT, 'node_modules', 'katex', 'dist');

export type ExportFormat = 'md' | 'html' | 'docx' | 'pdf';

export type ExportRequest = {
  title: string;
  markdown: string;
  format: ExportFormat;
  /** Optional provenance line printed under the title. */
  subtitle?: string;
  /** docx only: 'image' rasterizes formulas with KaTeX, 'code' keeps monospace source. */
  mathMode?: 'image' | 'code';
};

export type ExportResult = {
  fileName: string;
  mimeType: string;
  /** base64-encoded file bytes. */
  base64: string;
  byteLength: number;
  /** Which engine produced the file. */
  engine: string;
  /** Human-readable note shown in the UI (degradations, caveats). */
  note?: string;
  /** True when PDF was requested but could not be produced. */
  degraded?: boolean;
};

/* ------------------------------------------------------------------ *
 * File naming
 * ------------------------------------------------------------------ */

const EXT: Record<ExportFormat, string> = {md: 'md', html: 'html', docx: 'docx', pdf: 'pdf'};
const MIME: Record<ExportFormat, string> = {
  md: 'text/markdown;charset=utf-8',
  html: 'text/html;charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
};

export function timestampSlug(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(
    d.getMinutes(),
  )}${p(d.getSeconds())}`;
}

/** "标题 + 时间戳"，剔除 Windows 非法字符。 */
export function buildExportFileName(title: string, format: ExportFormat, at = new Date()): string {
  const cleaned = String(title || '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  const base = cleaned || '科研工作台导出';
  return `${base}_${timestampSlug(at)}.${EXT[format]}`;
}

export function hasCjk(text: string): boolean {
  return /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/.test(text);
}

/* ------------------------------------------------------------------ *
 * HTML rendering (shared by the HTML export and the Chromium PDF path)
 * ------------------------------------------------------------------ */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMath(content: string, display: boolean): string {
  try {
    return katex.renderToString(content, {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'html',
    });
  } catch {
    return `<code class="md-math-fallback">${escapeHtml(content)}</code>`;
  }
}

function renderInlineHtml(nodes: InlineNode[]): string {
  let out = '';
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        out += escapeHtml(n.value);
        break;
      case 'code':
        out += `<code>${escapeHtml(n.value)}</code>`;
        break;
      case 'math':
        out += n.display
          ? `<div class="math-block">${renderMath(n.content, true)}</div>`
          : `<span class="math-inline">${renderMath(n.content, false)}</span>`;
        break;
      case 'strong':
        out += `<strong>${renderInlineHtml(n.children)}</strong>`;
        break;
      case 'em':
        out += `<em>${renderInlineHtml(n.children)}</em>`;
        break;
      case 'strike':
        out += `<s>${renderInlineHtml(n.children)}</s>`;
        break;
      case 'link':
        out += isSafeUrl(n.href)
          ? `<a href="${escapeHtml(n.href)}">${escapeHtml(n.text)}</a>`
          : escapeHtml(n.text);
        break;
      case 'break':
        out += '<br/>';
        break;
    }
  }
  return out;
}

function renderBlocksHtml(blocks: MarkdownBlock[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        out.push(`<h${b.level}>${renderInlineHtml(b.inlines)}</h${b.level}>`);
        break;
      case 'paragraph':
        out.push(`<p>${renderInlineHtml(b.inlines)}</p>`);
        break;
      case 'code':
        out.push(
          `<pre class="code-block"${b.lang ? ` data-lang="${escapeHtml(b.lang)}"` : ''}><code>${escapeHtml(
            b.content,
          )}</code></pre>`,
        );
        break;
      case 'math':
        out.push(`<div class="math-block">${renderMath(b.content, true)}</div>`);
        break;
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul';
        const startAttr = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
        const items = b.items
          .map(
            (it) =>
              `<li>${renderInlineHtml(it.inlines)}${
                it.children.length > 0 ? renderBlocksHtml(it.children) : ''
              }</li>`,
          )
          .join('');
        out.push(`<${tag}${startAttr}>${items}</${tag}>`);
        break;
      }
      case 'table': {
        const align = (i: number) => {
          const a = b.alignments[i];
          return a ? ` style="text-align:${a}"` : '';
        };
        const head = b.headers
          .map((cell, i) => `<th${align(i)}>${renderInlineHtml(cell)}</th>`)
          .join('');
        const body = b.rows
          .map(
            (row) =>
              `<tr>${row
                .map((cell, i) => `<td${align(i)}>${renderInlineHtml(cell)}</td>`)
                .join('')}</tr>`,
          )
          .join('');
        out.push(`<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
        break;
      }
      case 'blockquote':
        out.push(`<blockquote>${renderBlocksHtml(b.blocks)}</blockquote>`);
        break;
      case 'hr':
        out.push('<hr/>');
        break;
    }
  }
  return out.join('\n');
}

let katexCssCache: string | null = null;

/** KaTeX CSS with every woff2 face inlined, so the HTML/PDF is self-contained. */
export function inlinedKatexCss(): string {
  if (katexCssCache !== null) return katexCssCache;
  const cssPath = join(KATEX_DIST, 'katex.min.css');
  if (!existsSync(cssPath)) {
    katexCssCache = '';
    return katexCssCache;
  }
  let css = readFileSync(cssPath, 'utf8');
  // Drop woff/ttf alternatives; keep only woff2 and inline it.
  css = css.replace(/url\(fonts\/([A-Za-z0-9_\-.]+)\.woff2\)/g, (match, name: string) => {
    const fontPath = join(KATEX_DIST, 'fonts', `${name}.woff2`);
    if (!existsSync(fontPath)) return match;
    const b64 = readFileSync(fontPath).toString('base64');
    return `url(data:font/woff2;base64,${b64})`;
  });
  css = css.replace(/,\s*url\(fonts\/[A-Za-z0-9_\-.]+\.(woff|ttf)\)\s*format\("(woff|truetype)"\)/g, '');
  katexCssCache = css;
  return css;
}

const DOC_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: "Segoe UI", "Microsoft YaHei", "SimSun", -apple-system, sans-serif;
  font-size: 11pt;
  line-height: 1.65;
  color: #15181d;
  background: #fff;
}
.doc { max-width: 190mm; margin: 0 auto; padding: 0 2mm; }
h1 { font-size: 20pt; margin: 0 0 6pt; line-height: 1.3; }
h2 { font-size: 15pt; margin: 18pt 0 6pt; border-bottom: 1px solid #d8dde5; padding-bottom: 3pt; }
h3 { font-size: 12.5pt; margin: 14pt 0 5pt; }
h4, h5, h6 { font-size: 11pt; margin: 12pt 0 4pt; }
p { margin: 0 0 8pt; }
ul, ol { margin: 0 0 8pt; padding-left: 20pt; }
li { margin: 0 0 3pt; }
code {
  font-family: "Cascadia Mono", Consolas, "Courier New", monospace;
  font-size: 0.92em;
  background: #f1f3f7;
  border-radius: 3px;
  padding: 1px 4px;
}
pre.code-block {
  background: #f6f8fa;
  border: 1px solid #e1e6ee;
  border-radius: 5px;
  padding: 8pt 10pt;
  overflow-x: auto;
  margin: 0 0 10pt;
  page-break-inside: avoid;
}
pre.code-block code { background: none; padding: 0; font-size: 9.5pt; }
blockquote {
  margin: 0 0 10pt;
  padding: 2pt 0 2pt 12pt;
  border-left: 3px solid #c6cedb;
  color: #45505f;
}
table {
  border-collapse: collapse;
  width: 100%;
  margin: 0 0 10pt;
  font-size: 10pt;
  page-break-inside: avoid;
}
th, td { border: 1px solid #d3d9e3; padding: 4pt 6pt; vertical-align: top; }
th { background: #f2f5f9; font-weight: 600; }
hr { border: none; border-top: 1px solid #d8dde5; margin: 14pt 0; }
a { color: #1256a3; text-decoration: none; }
.math-block { margin: 8pt 0; text-align: center; page-break-inside: avoid; }
.doc-header { border-bottom: 2px solid #15181d; padding-bottom: 6pt; margin-bottom: 14pt; }
.doc-subtitle { font-size: 9.5pt; color: #5a6676; margin: 2pt 0 0; }
@page { size: A4; margin: 18mm 16mm; }
`;

export function renderStandaloneHtml(req: {title: string; markdown: string; subtitle?: string}): string {
  const blocks = parseMarkdown(req.markdown || '');
  const body = renderBlocksHtml(blocks);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(req.title)}</title>
<style>${inlinedKatexCss()}</style>
<style>${DOC_CSS}</style>
</head>
<body>
<div class="doc">
  <header class="doc-header">
    <h1>${escapeHtml(req.title)}</h1>
    ${req.subtitle ? `<p class="doc-subtitle">${escapeHtml(req.subtitle)}</p>` : ''}
  </header>
  ${body}
</div>
</body>
</html>`;
}

/* ------------------------------------------------------------------ *
 * docx
 * ------------------------------------------------------------------ */

function inlineToPlain(nodes: InlineNode[]): string {
  let out = '';
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        out += n.value;
        break;
      case 'code':
        out += n.value;
        break;
      case 'math':
        out += n.content;
        break;
      case 'strong':
      case 'em':
      case 'strike':
        out += inlineToPlain(n.children);
        break;
      case 'link':
        out += n.text;
        break;
      case 'break':
        out += ' ';
        break;
    }
  }
  return out;
}

type DocxMods = typeof import('docx');

export type MathImage = {png: Buffer; width: number; height: number};

function collectMath(blocks: MarkdownBlock[], out: Array<{key: string; content: string; display: boolean}>) {
  const walkInline = (nodes: InlineNode[]) => {
    for (const n of nodes) {
      if (n.type === 'math') out.push({key: `${n.display ? 'd' : 'i'}:${n.content}`, content: n.content, display: n.display});
      else if (n.type === 'strong' || n.type === 'em' || n.type === 'strike') walkInline(n.children);
    }
  };
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
      case 'paragraph':
        walkInline(b.inlines);
        break;
      case 'math':
        out.push({key: `d:${b.content}`, content: b.content, display: true});
        break;
      case 'list':
        for (const it of b.items) {
          walkInline(it.inlines);
          collectMath(it.children, out);
        }
        break;
      case 'table':
        for (const cell of b.headers) walkInline(cell);
        for (const row of b.rows) for (const cell of row) walkInline(cell);
        break;
      case 'blockquote':
        collectMath(b.blocks, out);
        break;
      default:
        break;
    }
  }
}

/** How many distinct formulas the document contains. */
export function countMath(markdown: string): number {
  const items: Array<{key: string; content: string; display: boolean}> = [];
  collectMath(parseMarkdown(markdown || ''), items);
  return new Set(items.map((i) => i.key)).size;
}

/**
 * Rasterizes every distinct formula with KaTeX in one headless Chromium session so Word can
 * show real math instead of LaTeX source. Returns an empty map when no browser is available.
 */
export async function renderMathImages(
  markdown: string,
  executablePath?: string,
): Promise<Map<string, MathImage>> {
  const result = new Map<string, MathImage>();
  const exe = executablePath ?? findChromeExecutable();
  if (!exe) return result;
  const items: Array<{key: string; content: string; display: boolean}> = [];
  collectMath(parseMarkdown(markdown || ''), items);
  const unique = new Map<string, {content: string; display: boolean}>();
  for (const it of items) if (!unique.has(it.key)) unique.set(it.key, it);
  if (unique.size === 0) return result;
  // Keep the cost bounded; beyond this the code-style fallback is used for the rest.
  const MAX_FORMULAS = 240;
  const keys = [...unique.keys()].slice(0, MAX_FORMULAS);

  let puppeteer;
  try {
    puppeteer = (await import('puppeteer-core')).default;
  } catch {
    return result;
  }
  const browser = await puppeteer.launch({
    executablePath: exe,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({width: 1400, height: 800, deviceScaleFactor: 3});
    const nodes = keys
      .map((k, i) => {
        const it = unique.get(k)!;
        return `<div class="mw"><span id="m${i}" class="mi">${renderMath(it.content, it.display)}</span></div>`;
      })
      .join('\n');
    const html = `<!doctype html><html><head><meta charset="utf-8"/>
<style>${inlinedKatexCss()}</style>
<style>body{margin:0;background:#fff;font-size:16px}.mw{padding:6px 10px}.mi{display:inline-block;color:#15181d}</style>
</head><body>${nodes}</body></html>`;
    await page.setContent(html, {waitUntil: 'load', timeout: 45_000});
    for (let i = 0; i < keys.length; i++) {
      const el = await page.$(`#m${i}`);
      if (!el) continue;
      const box = await el.boundingBox();
      if (!box || box.width < 1 || box.height < 1) continue;
      const shot = await el.screenshot({omitBackground: true, type: 'png'});
      result.set(keys[i], {
        png: Buffer.from(shot),
        width: Math.max(8, Math.round(box.width)),
        height: Math.max(8, Math.round(box.height)),
      });
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return result;
}

async function buildDocx(
  req: {title: string; markdown: string; subtitle?: string},
  mathImages?: Map<string, MathImage>,
): Promise<Buffer> {
  const d: DocxMods = await import('docx');
  const {
    Document,
    Packer,
    Paragraph,
    TextRun,
    ExternalHyperlink,
    HeadingLevel,
    Table,
    TableRow,
    TableCell,
    WidthType,
    AlignmentType,
    BorderStyle,
    ImageRun,
  } = d;

  const MONO = 'Consolas';

  /** A rasterized formula, scaled from 3x CSS pixels down to a print-sensible size. */
  const mathRun = (content: string, display: boolean) => {
    const img = mathImages?.get(`${display ? 'd' : 'i'}:${content}`);
    if (!img) return undefined;
    const scale = display ? 0.85 : 0.8;
    return new ImageRun({
      type: 'png',
      data: img.png,
      transformation: {
        width: Math.max(6, Math.round(img.width * scale)),
        height: Math.max(6, Math.round(img.height * scale)),
      },
    });
  };
  const headingFor = (level: number) =>
    [
      HeadingLevel.HEADING_1,
      HeadingLevel.HEADING_2,
      HeadingLevel.HEADING_3,
      HeadingLevel.HEADING_4,
      HeadingLevel.HEADING_5,
      HeadingLevel.HEADING_6,
    ][Math.min(5, Math.max(0, level - 1))];

  const runsFor = (
    nodes: InlineNode[],
    style: {bold?: boolean; italics?: boolean; strike?: boolean} = {},
  ): Array<
    InstanceType<typeof TextRun> | InstanceType<typeof ExternalHyperlink> | InstanceType<typeof ImageRun>
  > => {
    const runs: Array<
      InstanceType<typeof TextRun> | InstanceType<typeof ExternalHyperlink> | InstanceType<typeof ImageRun>
    > = [];
    for (const n of nodes) {
      switch (n.type) {
        case 'text':
          runs.push(new TextRun({text: n.value, ...style}));
          break;
        case 'code':
          // Formulas and inline code degrade to a monospace run, per the export spec.
          runs.push(new TextRun({text: n.value, font: MONO, shading: {fill: 'F1F3F7'}, ...style}));
          break;
        case 'math': {
          const img = mathRun(n.content, n.display);
          runs.push(
            img ??
              new TextRun({text: n.content, font: MONO, shading: {fill: 'EEF2FA'}, italics: true}),
          );
          break;
        }
        case 'strong':
          runs.push(...runsFor(n.children, {...style, bold: true}));
          break;
        case 'em':
          runs.push(...runsFor(n.children, {...style, italics: true}));
          break;
        case 'strike':
          runs.push(...runsFor(n.children, {...style, strike: true}));
          break;
        case 'link':
          runs.push(
            isSafeUrl(n.href)
              ? new ExternalHyperlink({
                  link: n.href,
                  children: [new TextRun({text: n.text, style: 'Hyperlink'})],
                })
              : new TextRun({text: n.text, ...style}),
          );
          break;
        case 'break':
          runs.push(new TextRun({text: '', break: 1}));
          break;
      }
    }
    return runs.length > 0 ? runs : [new TextRun({text: ''})];
  };

  const blocksToDocx = (blocks: MarkdownBlock[], depth = 0): any[] => {
    const out: any[] = [];
    for (const b of blocks) {
      switch (b.type) {
        case 'heading':
          out.push(
            new Paragraph({
              heading: headingFor(b.level),
              children: runsFor(b.inlines),
              spacing: {before: 200, after: 100},
            }),
          );
          break;
        case 'paragraph':
          out.push(new Paragraph({children: runsFor(b.inlines), spacing: {after: 120}}));
          break;
        case 'code':
          for (const line of b.content.split('\n')) {
            out.push(
              new Paragraph({
                children: [new TextRun({text: line || ' ', font: MONO, size: 19})],
                shading: {fill: 'F6F8FA'},
                spacing: {after: 0},
              }),
            );
          }
          out.push(new Paragraph({text: '', spacing: {after: 120}}));
          break;
        case 'math': {
          const img = mathRun(b.content, true);
          out.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                img ?? new TextRun({text: b.content, font: MONO, italics: true, size: 20}),
              ],
              shading: img ? undefined : {fill: 'EEF2FA'},
              spacing: {before: 100, after: 140},
            }),
          );
          break;
        }
        case 'list':
          b.items.forEach((item, idx) => {
            const marker = b.ordered ? `${b.start + idx}. ` : '• ';
            out.push(
              new Paragraph({
                children: [new TextRun({text: marker}), ...runsFor(item.inlines)],
                indent: {left: 360 + depth * 360},
                spacing: {after: 60},
              }),
            );
            if (item.children.length > 0) out.push(...blocksToDocx(item.children, depth + 1));
          });
          break;
        case 'table': {
          const border = {style: BorderStyle.SINGLE, size: 2, color: 'D3D9E3'};
          const borders = {top: border, bottom: border, left: border, right: border};
          const headerRow = new TableRow({
            tableHeader: true,
            children: b.headers.map(
              (cell) =>
                new TableCell({
                  borders,
                  shading: {fill: 'F2F5F9'},
                  children: [new Paragraph({children: runsFor(cell, {bold: true})})],
                }),
            ),
          });
          const bodyRows = b.rows.map(
            (row) =>
              new TableRow({
                children: row.map(
                  (cell) =>
                    new TableCell({borders, children: [new Paragraph({children: runsFor(cell)})]}),
                ),
              }),
          );
          out.push(
            new Table({
              width: {size: 100, type: WidthType.PERCENTAGE},
              rows: [headerRow, ...bodyRows],
            }),
          );
          out.push(new Paragraph({text: '', spacing: {after: 120}}));
          break;
        }
        case 'blockquote':
          for (const inner of b.blocks) {
            const text = inner.type === 'paragraph' ? inlineToPlain(inner.inlines) : '';
            out.push(
              new Paragraph({
                children: text ? [new TextRun({text, italics: true, color: '45505F'})] : [new TextRun('')],
                indent: {left: 360},
                spacing: {after: 100},
              }),
            );
          }
          break;
        case 'hr':
          out.push(
            new Paragraph({
              text: '',
              border: {bottom: {style: BorderStyle.SINGLE, size: 6, color: 'D8DDE5'}},
              spacing: {before: 160, after: 160},
            }),
          );
          break;
      }
    }
    return out;
  };

  const header: any[] = [
    new Paragraph({heading: HeadingLevel.TITLE, children: [new TextRun({text: req.title})]}),
  ];
  if (req.subtitle) {
    header.push(
      new Paragraph({
        children: [new TextRun({text: req.subtitle, color: '5A6676', size: 18})],
        spacing: {after: 200},
      }),
    );
  }

  const doc = new Document({
    creator: 'Cell-free 科研工作台',
    title: req.title,
    styles: {
      default: {
        document: {run: {font: '等线', size: 22}},
      },
    },
    sections: [
      {
        properties: {page: {margin: {top: 1134, bottom: 1134, left: 1134, right: 1134}}},
        children: [...header, ...blocksToDocx(parseMarkdown(req.markdown || ''))],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

/* ------------------------------------------------------------------ *
 * PDF
 * ------------------------------------------------------------------ */

const CHROME_CANDIDATES = [
  process.env.RESEARCH_CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean) as string[];

export function findChromeExecutable(): string | undefined {
  return CHROME_CANDIDATES.find((p) => {
    try {
      return existsSync(p);
    } catch {
      return false;
    }
  });
}

function run(cmd: string, args: string[], opts: {cwd?: string; timeoutMs?: number} = {}) {
  return new Promise<{code: number; stdout: string; stderr: string}>((resolve) => {
    execFile(
      cmd,
      args,
      {cwd: opts.cwd, timeout: opts.timeoutMs ?? 60_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true},
      (err, stdout, stderr) => {
        resolve({
          code: err ? ((err as any).code ?? 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
        });
      },
    );
  });
}

async function which(bin: string): Promise<string | undefined> {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const r = await run(probe, [bin], {timeoutMs: 8000});
  if (r.code !== 0) return undefined;
  const first = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
  return first || undefined;
}

export type PdfEngineProbe = {
  chromium: {available: boolean; executable?: string; detail: string};
  xelatex: {available: boolean; executable?: string; detail: string};
  pdflatex: {available: boolean; executable?: string; detail: string};
  preferred: 'chromium' | 'xelatex' | 'html-fallback';
};

export async function probePdfEngines(): Promise<PdfEngineProbe> {
  const chromeExe = findChromeExecutable();
  let puppeteerOk = false;
  try {
    await import('puppeteer-core');
    puppeteerOk = true;
  } catch {
    puppeteerOk = false;
  }
  const xe = await which('xelatex');
  const pdf = await which('pdflatex');
  const chromium = {
    available: Boolean(chromeExe && puppeteerOk),
    executable: chromeExe,
    detail: !puppeteerOk
      ? 'puppeteer-core 未安装'
      : chromeExe
        ? `将使用本机 ${chromeExe}`
        : '未找到本机 Chrome / Edge',
  };
  return {
    chromium,
    xelatex: {
      available: Boolean(xe),
      executable: xe,
      detail: xe ? `已找到 ${xe}（可排中文）` : '未找到 xelatex',
    },
    pdflatex: {
      available: Boolean(pdf),
      executable: pdf,
      detail: pdf ? `已找到 ${pdf}（注意：不能排中文）` : '未找到 pdflatex',
    },
    preferred: chromium.available ? 'chromium' : xe ? 'xelatex' : 'html-fallback',
  };
}

async function pdfViaChromium(html: string, executablePath: string): Promise<Buffer> {
  const puppeteer = (await import('puppeteer-core')).default;
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, {waitUntil: 'load', timeout: 45_000});
    const bytes = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: {top: '18mm', bottom: '18mm', left: '16mm', right: '16mm'},
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;font-size:8pt;color:#8a93a0;text-align:center;">' +
        '<span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
    return Buffer.from(bytes);
  } finally {
    await browser.close().catch(() => {});
  }
}

const LATEX_SPECIALS: Array<[RegExp, string]> = [
  [/\\/g, '\\textbackslash{}'],
  [/([&%$#_{}])/g, '\\$1'],
  [/~/g, '\\textasciitilde{}'],
  [/\^/g, '\\textasciicircum{}'],
];

function latexEscape(s: string): string {
  let out = s;
  for (const [re, rep] of LATEX_SPECIALS) out = out.replace(re, rep);
  return out;
}

function inlineToLatex(nodes: InlineNode[]): string {
  let out = '';
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        out += latexEscape(n.value);
        break;
      case 'code':
        out += `\\texttt{${latexEscape(n.value)}}`;
        break;
      case 'math':
        // Math passes through verbatim — that is the whole point of the LaTeX path.
        out += n.display ? `\\[${n.content}\\]` : `$${n.content}$`;
        break;
      case 'strong':
        out += `\\textbf{${inlineToLatex(n.children)}}`;
        break;
      case 'em':
        out += `\\textit{${inlineToLatex(n.children)}}`;
        break;
      case 'strike':
        out += `\\sout{${inlineToLatex(n.children)}}`;
        break;
      case 'link':
        out += isSafeUrl(n.href)
          ? `\\href{${n.href.replace(/[%#]/g, '\\$&')}}{${latexEscape(n.text)}}`
          : latexEscape(n.text);
        break;
      case 'break':
        out += '\\\\\n';
        break;
    }
  }
  return out;
}

function blocksToLatex(blocks: MarkdownBlock[]): string {
  const out: string[] = [];
  const sectionCmd = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph', 'subparagraph'];
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        out.push(`\\${sectionCmd[Math.min(5, b.level - 1)]}*{${inlineToLatex(b.inlines)}}`);
        break;
      case 'paragraph':
        out.push(inlineToLatex(b.inlines) + '\n');
        break;
      case 'code':
        out.push(`\\begin{lstlisting}\n${b.content}\n\\end{lstlisting}`);
        break;
      case 'math':
        out.push(`\\[\n${b.content}\n\\]`);
        break;
      case 'list': {
        const env = b.ordered ? 'enumerate' : 'itemize';
        const items = b.items
          .map((it) => `  \\item ${inlineToLatex(it.inlines)}${it.children.length ? '\n' + blocksToLatex(it.children) : ''}`)
          .join('\n');
        out.push(`\\begin{${env}}\n${items}\n\\end{${env}}`);
        break;
      }
      case 'table': {
        const cols = Math.max(1, b.headers.length);
        const spec = b.alignments
          .slice(0, cols)
          .map((a) => (a === 'center' ? 'c' : a === 'right' ? 'r' : 'l'))
          .join('');
        const colSpec = spec.length === cols ? spec : 'l'.repeat(cols);
        const head = b.headers.map((c) => `\\textbf{${inlineToLatex(c)}}`).join(' & ');
        const body = b.rows
          .map((r) => r.slice(0, cols).map((c) => inlineToLatex(c)).join(' & ') + ' \\\\')
          .join('\n');
        out.push(
          `\\begin{center}\\small\\begin{tabular}{${colSpec}}\n\\hline\n${head} \\\\\n\\hline\n${body}\n\\hline\n\\end{tabular}\\end{center}`,
        );
        break;
      }
      case 'blockquote':
        out.push(`\\begin{quote}\n${blocksToLatex(b.blocks)}\n\\end{quote}`);
        break;
      case 'hr':
        out.push('\\par\\noindent\\rule{\\linewidth}{0.4pt}\\par');
        break;
    }
  }
  return out.join('\n\n');
}

export function buildLatexSource(req: {title: string; markdown: string; subtitle?: string}): string {
  const cjk = hasCjk(req.title + req.markdown);
  const cjkPreamble = cjk
    ? [
        '\\usepackage{xeCJK}',
        '\\setCJKmainfont{SimSun}',
        '\\setCJKsansfont{Microsoft YaHei}',
        '\\setCJKmonofont{SimSun}',
        '\\XeTeXlinebreaklocale "zh"',
        '\\XeTeXlinebreakskip = 0pt plus 1pt',
      ].join('\n')
    : '';
  return `\\documentclass[11pt,a4paper]{article}
\\usepackage{fontspec}
\\usepackage{amsmath,amssymb}
\\usepackage[margin=2cm]{geometry}
\\usepackage{ulem}
\\usepackage{listings}
\\usepackage[hidelinks]{hyperref}
${cjkPreamble}
\\lstset{basicstyle=\\ttfamily\\small,breaklines=true,frame=single,columns=flexible}
\\setlength{\\parindent}{0pt}
\\setlength{\\parskip}{6pt}
\\title{${latexEscape(req.title)}}
${req.subtitle ? `\\author{${latexEscape(req.subtitle)}}` : '\\author{}'}
\\date{}
\\begin{document}
\\maketitle
${blocksToLatex(parseMarkdown(req.markdown || ''))}
\\end{document}
`;
}

export type LatexPdfOutcome = {
  ok: boolean;
  pdf?: Buffer;
  engine: 'xelatex' | 'pdflatex';
  log: string;
  reason?: string;
};

/**
 * Compiles through a local TeX Live. pdflatex is refused for CJK content — TeX Live 2018's
 * pdflatex cannot typeset Chinese at all, so xelatex plus a local CJK font is mandatory there.
 */
export async function pdfViaLatex(req: {
  title: string;
  markdown: string;
  subtitle?: string;
}): Promise<LatexPdfOutcome> {
  const cjk = hasCjk(req.title + req.markdown);
  const probe = await probePdfEngines();
  const engine: 'xelatex' | 'pdflatex' = probe.xelatex.available ? 'xelatex' : 'pdflatex';
  if (cjk && engine === 'pdflatex') {
    return {
      ok: false,
      engine,
      log: '',
      reason: '内容含中文，pdflatex 无法排版中文，且本机未找到 xelatex。',
    };
  }
  const exe = engine === 'xelatex' ? probe.xelatex.executable : probe.pdflatex.executable;
  if (!exe) return {ok: false, engine, log: '', reason: '本机未找到可用的 LaTeX 引擎。'};

  const dir = mkdtempSync(join(tmpdir(), 'rsw-pdf-'));
  try {
    const texPath = join(dir, 'export.tex');
    writeFileSync(texPath, buildLatexSource(req), 'utf8');
    let log = '';
    for (let pass = 0; pass < 2; pass++) {
      const r = await run(exe, ['-interaction=nonstopmode', '-halt-on-error', 'export.tex'], {
        cwd: dir,
        timeoutMs: 120_000,
      });
      log = r.stdout + r.stderr;
    }
    const pdfPath = join(dir, 'export.pdf');
    if (!existsSync(pdfPath)) {
      const logPath = join(dir, 'export.log');
      const texLog = existsSync(logPath) ? readFileSync(logPath, 'utf8') : log;
      return {ok: false, engine, log: texLog.slice(-4000), reason: 'LaTeX 编译未产出 PDF。'};
    }
    return {ok: true, pdf: readFileSync(pdfPath), engine, log: log.slice(-2000)};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

export async function exportDocument(req: ExportRequest): Promise<ExportResult> {
  const title = String(req.title || '').trim() || '科研工作台导出';
  const markdown = String(req.markdown ?? '');
  if (!markdown.trim()) throw Error('导出内容为空。');
  if (markdown.length > 2_000_000) throw Error('导出内容超过 2,000,000 字符上限。');

  const at = new Date();
  const base = {title, markdown, subtitle: req.subtitle};

  if (req.format === 'md') {
    const head = `# ${title}\n\n${req.subtitle ? `> ${req.subtitle}\n\n` : ''}`;
    const buf = Buffer.from(head + markdown, 'utf8');
    return {
      fileName: buildExportFileName(title, 'md', at),
      mimeType: MIME.md,
      base64: buf.toString('base64'),
      byteLength: buf.byteLength,
      engine: 'markdown',
    };
  }

  if (req.format === 'html') {
    const buf = Buffer.from(renderStandaloneHtml(base), 'utf8');
    return {
      fileName: buildExportFileName(title, 'html', at),
      mimeType: MIME.html,
      base64: buf.toString('base64'),
      byteLength: buf.byteLength,
      engine: 'html+katex',
      note: 'HTML 已内嵌 KaTeX 字体，可离线打开，并可用浏览器「打印 → 另存为 PDF」。',
    };
  }

  if (req.format === 'docx') {
    // Formulas render best as KaTeX images. If no local browser can rasterize them, they
    // degrade to monospace LaTeX source — the document still opens without Word installed.
    const mathCount = countMath(markdown);
    let mathImages: Map<string, MathImage> | undefined;
    let mathNote =
      mathCount === 0 ? '本文档不含公式' : '公式已降级为等宽 LaTeX 源码样式（未找到可用浏览器）';
    if (mathCount > 0 && req.mathMode !== 'code') {
      try {
        mathImages = await renderMathImages(markdown);
        if (mathImages.size > 0) mathNote = `${mathImages.size} 个公式已渲染为 KaTeX 图片`;
      } catch {
        mathImages = undefined;
      }
    } else if (mathCount > 0) {
      mathNote = '公式按要求保留为等宽 LaTeX 源码样式';
    }
    const buf = await buildDocx(base, mathImages);
    return {
      fileName: buildExportFileName(title, 'docx', at),
      mimeType: MIME.docx,
      base64: buf.toString('base64'),
      byteLength: buf.byteLength,
      engine: 'docx (pure JS)',
      note: `${mathNote}；生成过程不依赖本机安装的 Word。`,
    };
  }

  // PDF
  const probe = await probePdfEngines();
  const cjk = hasCjk(title + markdown);
  if (probe.chromium.available && probe.chromium.executable) {
    try {
      const buf = await pdfViaChromium(renderStandaloneHtml(base), probe.chromium.executable);
      return {
        fileName: buildExportFileName(title, 'pdf', at),
        mimeType: MIME.pdf,
        base64: buf.toString('base64'),
        byteLength: buf.byteLength,
        engine: 'headless Chromium (puppeteer-core)',
        note: `使用本机浏览器 ${probe.chromium.executable} 渲染，公式走 KaTeX${
          cjk ? '，中文由系统字体渲染' : ''
        }。`,
      };
    } catch (e) {
      // fall through to LaTeX
      const chromiumError = (e as Error).message;
      const viaTex = await pdfViaLatex(base);
      if (viaTex.ok && viaTex.pdf) {
        return {
          fileName: buildExportFileName(title, 'pdf', at),
          mimeType: MIME.pdf,
          base64: viaTex.pdf.toString('base64'),
          byteLength: viaTex.pdf.byteLength,
          engine: `${viaTex.engine} (TeX Live)`,
          note: `headless Chromium 失败（${chromiumError}），已改用 ${viaTex.engine} 生成。`,
        };
      }
      const html = Buffer.from(renderStandaloneHtml(base), 'utf8');
      return {
        fileName: buildExportFileName(title, 'html', at),
        mimeType: MIME.html,
        base64: html.toString('base64'),
        byteLength: html.byteLength,
        engine: 'html-fallback',
        degraded: true,
        note: `无法生成 PDF：headless Chromium 失败（${chromiumError}）；${
          viaTex.reason || 'LaTeX 编译失败'
        }。已改为导出自包含 HTML，请在浏览器中用「打印 → 另存为 PDF」。`,
      };
    }
  }

  const viaTex = await pdfViaLatex(base);
  if (viaTex.ok && viaTex.pdf) {
    return {
      fileName: buildExportFileName(title, 'pdf', at),
      mimeType: MIME.pdf,
      base64: viaTex.pdf.toString('base64'),
      byteLength: viaTex.pdf.byteLength,
      engine: `${viaTex.engine} (TeX Live)`,
      note:
        viaTex.engine === 'xelatex'
          ? '使用本机 TeX Live 的 xelatex 与系统中文字体生成。'
          : '使用本机 TeX Live 的 pdflatex 生成（内容不含中文）。',
    };
  }

  const html = Buffer.from(renderStandaloneHtml(base), 'utf8');
  return {
    fileName: buildExportFileName(title, 'html', at),
    mimeType: MIME.html,
    base64: html.toString('base64'),
    byteLength: html.byteLength,
    engine: 'html-fallback',
    degraded: true,
    note: `无法生成 PDF：${probe.chromium.detail}；${viaTex.reason || 'LaTeX 不可用'}。已改为导出自包含 HTML，请在浏览器中用「打印 → 另存为 PDF」。`,
  };
}
