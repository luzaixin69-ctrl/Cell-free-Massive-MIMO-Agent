import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  auditAcronymsInTex,
  auditBibContent,
  auditCrossRefsInTex,
  auditEpsPrivacy,
  parseBibEntries,
  parseLatexLog,
  parsePdfFontsOutput,
  parsePdfInfoOutput,
} from './research.ts';
import {replaceTex} from './core.ts';
import {protectPolish, restorePolish} from './polish.ts';

test('acronym audit detects repeated expansion, forward use, and undefined acronyms with line numbers', () => {
  const tex = [
    '\\documentclass[journal]{IEEEtran}',
    '\\begin{document}',
    '\\begin{abstract}',
    'This paper studies channel state information (CSI) in MIMO systems.',
    '\\end{abstract}',
    '\\section{Introduction}',
    'Early use of SWIPT before expansion.',
    'Simultaneous wireless information and power transfer (SWIPT) is defined here.',
    'Access point (AP) cooperation is essential.',
    'Later we expand access point (AP) again.',
    'We also mention SINR without ever defining it.',
    '\\end{document}',
  ].join('\n');

  const issues = auditAcronymsInTex(tex, 'Main.tex');
  const forward = issues.find((i) => i.title.includes('前向引用') && i.title.includes('SWIPT'));
  assert.ok(forward, 'should detect forward use of SWIPT');
  assert.equal(forward.line, 7);

  const repeat = issues.find((i) => i.title.includes('重复展开') && i.title.includes('AP'));
  assert.ok(repeat, 'should detect repeated expansion of AP');
  assert.equal(repeat.line, 10);

  const undef = issues.find((i) => i.title.includes('未在正文定义') && i.title.includes('SINR'));
  assert.ok(undef, 'should detect undefined SINR');
  assert.equal(undef.line, 11);
});

test('crossref and bibtex audit catch unreferenced tables/propositions, missing fields, and orphan entries', () => {
  const tex = [
    '\\section{Model}\\label{sec:model}',
    'As shown in Table~\\ref{tab:used} and \\cite{good2025,missing2026}.',
    '\\begin{table}\\label{tab:used}\\end{table}',
    '\\begin{table}\\label{tab:unused}\\end{table}',
    '\\begin{proposition}\\label{prop:unused}\\end{proposition}',
    '\\begin{figure}No label here\\end{figure}',
    'Broken \\ref{eq:nope}.',
  ].join('\n');

  const bib = [
    '@article{good2025,',
    '  author = {Alice},',
    '  title = {Cell-Free Paper},',
    '  journal = {IEEE TWC},',
    '  year = {2025},',
    '  volume = {10},',
    '  pages = {1--10}',
    '}',
    '@article{orphan2024,',
    '  author = {Bob},',
    '  title = {Uncited Paper},',
    '  year = {2024}',
    '}',
  ].join('\n');

  const entries = parseBibEntries(bib);
  assert.equal(entries.length, 2);
  const bibKeys = new Set(entries.map((e) => e.key));
  const {issues: texIssues, citedKeys} = auditCrossRefsInTex(tex, 'Main.tex', bibKeys);

  assert.ok(texIssues.some((i) => i.title.includes('未引用 Table 2') && i.line === 4));
  assert.ok(texIssues.some((i) => i.title.includes('未引用 Proposition 1') && i.line === 5));
  assert.ok(texIssues.some((i) => i.title.includes('Figure 1 缺少 \\label') && i.line === 6));
  assert.ok(texIssues.some((i) => i.title.includes('未定义交叉引用') && i.line === 7));
  assert.ok(texIssues.some((i) => i.title.includes('缺失参考文献') && i.title.includes('missing2026')));

  const {issues: bibIssues} = auditBibContent(bib, 'Refs.bib', citedKeys);
  assert.ok(bibIssues.some((i) => i.title.includes('缺必填字段') && i.title.includes('orphan2024')));
  assert.ok(bibIssues.some((i) => i.title.includes('孤立 BibTeX') && i.title.includes('orphan2024')));
});

test('EPS privacy check detects local paths and redacts sensitive segments', () => {
  const eps = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    '%%Creator: MATLAB R2023a',
    '%%Title: C:/Users/alice/Documents/xwechat_files/wxid_secret12345/msg/fig2.eps',
    '%%BoundingBox: 0 0 380 280',
  ].join('\n');
  const issues = auditEpsPrivacy(eps, 'figures/fig2.eps');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'error');
  assert.equal(issues[0].line, 3);
  assert.ok(!issues[0].snippet!.includes('wxid_secret12345'), 'should redact wxid in snippet');
  assert.ok(issues[0].snippet!.includes('wxid_***'));
});

test('pdfinfo, pdffonts, and latex log parsers extract structured diagnostics', () => {
  const info = parsePdfInfoOutput('Pages:          14\nEncrypted:      no\nPage size:      252 x 180 pts\nPDF version:    1.5\n');
  assert.equal(info.pages, 14);
  assert.equal(info.pdfVersion, '1.5');
  assert.equal(info.encrypted, false);
  assert.equal(info.pageSizeInches?.width, 3.5);
  assert.equal(info.pageSizeInches?.height, 2.5);

  const fonts = parsePdfFontsOutput([
    'name                                 type              encoding         emb sub uni object ID',
    '------------------------------------ ----------------- ---------------- --- --- --- ---------',
    'ABCDE+TimesNewRomanPSMT              TrueType          WinAnsi          yes yes no     12  0',
    'Helvetica                            Type 1            Standard         no  no  no     15  0',
    'BadBitmap                            Type 3            Custom           yes no  no     18  0',
  ].join('\n'));
  assert.equal(fonts.length, 3);
  assert.equal(fonts[0].embedded, true);
  assert.equal(fonts[1].embedded, false);
  assert.equal(fonts[2].type, 'Type 3');

  const diags = parseLatexLog(
    './Main_Document.tex:42: Undefined control sequence.\nOverfull \\hbox (12.4pt too wide) in paragraph at lines 105--108\nLaTeX Warning: Reference `tab:x\' on page 3 undefined on input line 88.',
    'Main_Document.tex',
  );
  assert.ok(diags.some((d) => d.severity === 'error' && d.line === 42));
  assert.ok(diags.some((d) => d.severity === 'overfull' && d.line === 105));
  assert.ok(diags.some((d) => d.severity === 'warning' && d.line === 88));
});

test('strengthened replaceTex and protectPolish guard IEEEeqnarray, citations, and wireless units', () => {
  const tex = String.raw`Power is 30 dBm at 28 GHz in \citet{AP2025}. \begin{IEEEeqnarray}{rCl}AP = 1\end{IEEEeqnarray} AP is non-convex.`;
  const bodyOnly = replaceTex(tex, 'AP', 'Access Point', 'body');
  assert.equal(bodyOnly.count, 1);
  assert.ok(bodyOnly.text.includes(String.raw`\citet{AP2025}`));
  assert.ok(bodyOnly.text.includes(String.raw`\begin{IEEEeqnarray}{rCl}AP = 1\end{IEEEeqnarray}`));

  const locked = protectPolish(tex);
  assert.ok(locked.values.some((v) => /30 dBm/i.test(v)));
  assert.ok(locked.values.some((v) => /28 GHz/i.test(v)));
  assert.ok(locked.values.some((v) => /non-convex/i.test(v)));
  assert.equal(restorePolish(locked.masked, locked.values), tex);
});
