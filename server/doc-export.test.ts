import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {PDFParse} from 'pdf-parse';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  buildExportFileName,
  buildLatexSource,
  exportDocument,
  findChromeExecutable,
  hasCjk,
  inlinedKatexCss,
  pdfViaLatex,
  probePdfEngines,
  renderStandaloneHtml,
  timestampSlug,
} from './doc-export.ts';

const SAMPLE_ZH = `## 仿真结论

Fig. 5 显示，当 \`L = 100\` 时所提方案达到 **5.6 bps/Hz**。

$$\\mathrm{SINR}_k = \\frac{p_k |a_k|^2}{\\sigma^2}$$

行内公式 $\\tau_p \\le \\tau_c$ 与单位 23 dBm。

| 参数 | 符号 | 取值 |
| --- | --- | --- |
| AP 数 | $L$ | 100 |
| 用户数 | $K$ | 40 |

\`\`\`matlab
for l = 1:L
end
\`\`\`

1. 第一项
2. 第二项

> 引用块测试

[链接](https://ieeexplore.ieee.org/)
`;

const SAMPLE_EN = `## Results

Fig. 5 shows **5.6 bps/Hz** at \`L = 100\`.

$$\\mathrm{SINR}_k = \\frac{p_k |a_k|^2}{\\sigma^2}$$

| Parameter | Symbol | Value |
| --- | --- | --- |
| APs | $L$ | 100 |
`;

async function pdfText(buf: Buffer): Promise<string> {
  const parser = new PDFParse({data: new Uint8Array(buf)});
  try {
    return String((await parser.getText()).text || '');
  } finally {
    await parser.destroy();
  }
}

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'rsw-export-test-'));
  return {dir, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

test('export file names carry the title and a timestamp, and drop illegal characters', () => {
  const at = new Date(2026, 11, 30, 17, 4, 5);
  assert.equal(timestampSlug(at), '20261230-170405');
  assert.equal(buildExportFileName('体检报告', 'md', at), '体检报告_20261230-170405.md');
  assert.equal(
    buildExportFileName('a/b\\c:d*e?f"g<h>i|j', 'pdf', at),
    'a b c d e f g h i j_20261230-170405.pdf',
  );
  assert.equal(buildExportFileName('   ', 'docx', at), '科研工作台导出_20261230-170405.docx');
  assert.ok(buildExportFileName('x'.repeat(200), 'html', at).length < 90);
});

test('hasCjk recognises Chinese text and punctuation', () => {
  assert.ok(hasCjk('含中文'));
  assert.ok(hasCjk('ASCII，with full-width comma'));
  assert.ok(!hasCjk('pure ASCII only, 123'));
});

test('markdown export keeps the source verbatim under a title heading', async () => {
  const r = await exportDocument({title: '知识卡汇总', markdown: SAMPLE_ZH, format: 'md'});
  const text = Buffer.from(r.base64, 'base64').toString('utf8');
  assert.equal(r.mimeType, 'text/markdown;charset=utf-8');
  assert.ok(text.startsWith('# 知识卡汇总'));
  assert.ok(text.includes(SAMPLE_ZH));
  assert.match(r.fileName, /^知识卡汇总_\d{8}-\d{6}\.md$/);
});

test('HTML export is self-contained: KaTeX CSS and fonts are inlined', async () => {
  const css = inlinedKatexCss();
  assert.ok(css.length > 10_000, 'KaTeX CSS present');
  assert.ok(css.includes('data:font/woff2;base64,'), 'fonts inlined as data URIs');
  assert.ok(!/url\(fonts\//.test(css), 'no relative font references remain');

  const r = await exportDocument({title: '报告', markdown: SAMPLE_ZH, format: 'html'});
  const html = Buffer.from(r.base64, 'base64').toString('utf8');
  assert.ok(html.includes('<!doctype html>'));
  assert.ok(html.includes('报告'));
  assert.ok(html.includes('katex'), 'math rendered through KaTeX');
  assert.ok(html.includes('<table>'), 'tables rendered');
  assert.ok(html.includes('ieeexplore.ieee.org'), 'safe links kept');
});

test('HTML renderer escapes markup and refuses unsafe links', () => {
  const html = renderStandaloneHtml({
    title: '<script>alert(1)</script>',
    markdown: '[x](javascript:alert(1)) and <img src=x onerror=alert(1)>',
  });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('javascript:alert'));
  assert.ok(!html.includes('onerror=alert(1)>'));
});

test('docx export produces a real OOXML package without needing Word installed', async () => {
  const r = await exportDocument({
    title: 'Rebuttal 草稿',
    markdown: SAMPLE_ZH,
    subtitle: '由科研工作台导出',
    format: 'docx',
    // Deterministic: skip the browser so this test does not depend on a local Chrome.
    mathMode: 'code',
  });
  const buf = Buffer.from(r.base64, 'base64');
  assert.equal(
    r.mimeType,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  assert.ok(buf.byteLength > 4000);
  // A .docx is a zip: "PK\x03\x04".
  assert.equal(buf.subarray(0, 4).toString('binary'), 'PK\u0003\u0004');
  const asText = buf.toString('binary');
  assert.ok(asText.includes('word/document.xml'));
  assert.ok(asText.includes('[Content_Types].xml'));

  const sc = scratch();
  try {
    const file = join(sc.dir, 'out.docx');
    writeFileSync(file, buf);
    const {execFileSync} = await import('node:child_process');
    // Unzip with Node's own zlib via a tiny inline reader would be noisy; use PowerShell.
    if (process.platform === 'win32') {
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${file}','${join(sc.dir, 'x')}')`,
        ],
        {timeout: 60_000},
      );
      const doc = readFileSync(join(sc.dir, 'x', 'word', 'document.xml'), 'utf8');
      assert.ok(doc.includes('Rebuttal 草稿'), 'title present');
      assert.ok(doc.includes('仿真结论'), 'heading present');
      assert.ok(doc.includes('<w:tbl>'), 'table present');
      assert.ok(doc.includes('5.6 bps/Hz'), 'bold run text present');
      assert.ok(doc.includes('mathrm{SINR}'), 'math degraded to monospace source');
    }
  } finally {
    sc.cleanup();
  }
});

test('LaTeX source escapes specials, passes math through, and guards CJK with xeCJK', () => {
  const zh = buildLatexSource({title: '中文标题', markdown: SAMPLE_ZH});
  assert.ok(zh.includes('\\usepackage{xeCJK}'), 'CJK content requires xeCJK');
  assert.ok(zh.includes('\\setCJKmainfont{SimSun}'));
  assert.ok(/\\\[\s*\\mathrm\{SINR\}_k/.test(zh), 'display math passes through verbatim');
  assert.ok(zh.includes('$\\tau_p \\le \\tau_c$'), 'inline math passes through verbatim');

  const en = buildLatexSource({title: 'English title', markdown: SAMPLE_EN});
  assert.ok(!en.includes('xeCJK'), 'ASCII-only content needs no CJK package');

  const escaped = buildLatexSource({title: 'T', markdown: 'cost is 50% of the #1 a_b & c'});
  assert.ok(escaped.includes('50\\%'));
  assert.ok(escaped.includes('\\#1'));
  assert.ok(escaped.includes('a\\_b'));
  assert.ok(escaped.includes('\\&'));
});

test('pdflatex is refused for Chinese content even when it is installed', async () => {
  const probe = await probePdfEngines();
  if (probe.xelatex.available) {
    assert.ok(probe.xelatex.detail.includes('可排中文'));
  }
  if (probe.pdflatex.available) {
    assert.ok(
      probe.pdflatex.detail.includes('不能排中文'),
      'the probe must flag the pdflatex Chinese limitation',
    );
  }
  if (!probe.xelatex.available && probe.pdflatex.available) {
    const out = await pdfViaLatex({title: '中文', markdown: '中文正文'});
    assert.equal(out.ok, false);
    assert.match(String(out.reason), /pdflatex 无法排版中文/);
  }
});

test('PDF export picks headless Chromium first and produces a real PDF', {timeout: 180_000}, async () => {
  const probe = await probePdfEngines();
  if (!probe.chromium.available && !probe.xelatex.available) {
    // Degradation path: a self-contained HTML plus an explanation, never a silent failure.
    const r = await exportDocument({title: '报告', markdown: SAMPLE_ZH, format: 'pdf'});
    assert.equal(r.degraded, true);
    assert.equal(r.engine, 'html-fallback');
    assert.match(String(r.note), /打印/);
    return;
  }
  assert.equal(probe.preferred, probe.chromium.available ? 'chromium' : 'xelatex');

  const r = await exportDocument({
    title: 'Cell-free 仿真分析',
    markdown: SAMPLE_ZH,
    subtitle: '由科研工作台导出',
    format: 'pdf',
  });
  const buf = Buffer.from(r.base64, 'base64');
  assert.equal(r.mimeType, 'application/pdf');
  assert.equal(buf.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(buf.byteLength > 10_000, 'a real rendered PDF, not a stub');
  assert.ok(!r.degraded);

  const text = await pdfText(buf);
  assert.ok(text.includes('仿真结论'), 'Chinese body text survived into the PDF');
  assert.ok(text.includes('Cell-free 仿真分析'), 'Chinese title survived into the PDF');
  assert.ok(/bps\/Hz/.test(text));
});

test('xelatex path renders Chinese when a local TeX Live is present', {timeout: 180_000}, async () => {
  const probe = await probePdfEngines();
  if (!probe.xelatex.available) return;
  const out = await pdfViaLatex({title: '中文 PDF 测试', markdown: '中文正文 $\\tau_c = 200$。'});
  assert.equal(out.ok, true, `xelatex failed: ${out.reason}\n${out.log}`);
  assert.equal(out.engine, 'xelatex');
  assert.equal(out.pdf!.subarray(0, 5).toString('latin1'), '%PDF-');
  const text = await pdfText(out.pdf!);
  assert.ok(text.includes('中文正文'), 'xelatex typeset the Chinese body');
});

test('an empty or oversized document is rejected before any engine starts', async () => {
  await assert.rejects(
    () => exportDocument({title: 't', markdown: '   ', format: 'md'}),
    /导出内容为空/,
  );
  await assert.rejects(
    () => exportDocument({title: 't', markdown: 'x'.repeat(2_000_001), format: 'md'}),
    /2,000,000/,
  );
});

test('the Chrome probe only reports executables that exist', () => {
  const exe = findChromeExecutable();
  if (exe) assert.ok(existsSync(exe));
});
