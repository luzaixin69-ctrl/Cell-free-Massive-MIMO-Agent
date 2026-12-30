import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {FileWorkspace} from './files.ts';
import {LocalResearchDb} from './local-db.ts';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {SymbolContext, SymbolMath} from '../src/SymbolMath.tsx';
import {mathFragments, maskMath} from '../src/symbol-math.ts';
import {SymbolsService, normalizeSymbolLatex, scanTexFilesForSymbols} from './symbols.ts';
import {localChinese, parseTranslations, translationBatch} from './symbol-translation.ts';
import {EventHub} from './events.ts';
import {CodexCodingAgent, type AgentTransport} from './agent.ts';

function tempDir(prefix: string) {
  const parent = resolve(import.meta.dirname, '../data/ide-tests');
  mkdirSync(parent, {recursive: true});
  const dir = mkdtempSync(join(parent, prefix));
  return {dir, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

class MockNoopTransport implements AgentTransport {
  async call() {
    return {};
  }
  respond() {}
  reject() {}
  subscribe() {
    return () => {};
  }
  close() {}
}

test('extracts notation table, prose definitions, macros, detects homonym/style conflicts & dB/dBm/Hz/bps unit mixes', () => {
  const tmp = tempDir('sym-scan-');
  const projRoot = join(tmp.dir, 'paper-proj');
  mkdirSync(projRoot, {recursive: true});

  const sampleTex = `\\documentclass[journal]{IEEEtran}
\\newcommand{\\herm}{\\mathsf{H}}
\\DeclareMathOperator{\\Tr}{Tr}
\\begin{document}
\\section{System Model}
\\begin{table}[!t]
\\caption{Main System and Design Variables}
\\begin{tabular}{@{}l p{0.68\\columnwidth}@{}}
\\toprule
Symbol & Description \\\\
\\midrule
$M,N,K,R$ & APs, antennas per AP, users, and surface elements \\\\
$\\boldsymbol X,\\mathcal X$ & Antenna placement and its feasible set \\\\
$\\boldsymbol h_{mk}$ & Effective downlink channel vector \\\\
$\\rho_k$ & Fraction of received power allocated to decoding \\\\
\\bottomrule
\\end{tabular}
\\end{table}

% Commented out fake symbol should be ignored: where $Z_{fake}$ denotes ignored symbol
Consider the transmit beamformer $\\mathbf{w}_{mk} \\in \\mathbb{C}^{N\\times 1}$ where $\\mathbf{w}_{mk}$ denotes the information beamforming vector for user $k$.
Here $h$ denotes the scalar channel gain coefficient, while $\\mathbf{h}_{mk}$ represents the stacked vector channel.
Later in Section III, where $P_m$ denotes the maximum transmit power budget of AP $m$.
In Section IV, where $P_m$ denotes the pilot sequence length for user group $m$.
The system operates at carrier frequency 3.5 GHz with bandwidth 20 MHz and noise power -90 dBm, while another baseline uses 10 dBW and 25 dB transmit power.
The achievable rate reaches 8.4 bps/Hz in Fig. 2 and 9.1 bit/s/Hz in Table II.
\\input{subsec.tex}
\\end{document}
`;

  const subTex = `% Included subfile
where $\\Lambda_k > 0$ denotes the required RF input power threshold at user $k$.
Another metric is reported as 7.2 bits/s/Hz at 28 Ghz.
`;

  writeFileSync(join(projRoot, 'Main_Document.tex'), sampleTex, 'utf8');
  writeFileSync(join(projRoot, 'subsec.tex'), subTex, 'utf8');

  const files = new FileWorkspace(join(tmp.dir, 'ide'));
  const db = new LocalResearchDb(tmp.dir);
  const service = new SymbolsService(files, db, tmp.dir);

  try {
    const proj = files.add(projRoot);
    const report = service.scanProject(proj.id);

    assert.equal(report.mainTex, 'Main_Document.tex');
    assert.deepEqual(report.scannedFiles, ['Main_Document.tex', 'subsec.tex']);

    const symNames = new Set(report.symbols.map((s) => s.symbol));
    // Table symbols split cleanly
    assert.ok(symNames.has('M'), 'Expected M from notation table');
    assert.ok(symNames.has('N'), 'Expected N from notation table');
    assert.ok(symNames.has('K'), 'Expected K from notation table');
    assert.ok(symNames.has('R'), 'Expected R from notation table');
    assert.ok(symNames.has('\\rho_k'), 'Expected \\rho_k from notation table');
    // Subfile included symbol
    assert.ok(symNames.has('\\Lambda_k'), 'Expected \\Lambda_k from included subsec.tex');
    // Macro extracted
    assert.ok(symNames.has('\\herm'), 'Expected \\herm macro');
    // Commented symbol ignored
    assert.ok(!symNames.has('Z_{fake}'), 'Commented symbol must be ignored');

    // Meaning check for split table row
    const symM = report.symbols.find((s) => s.symbol === 'M');
    assert.ok(symM && symM.meaning.toLowerCase().includes('ap'));
    assert.equal(symM.source, 'table');
    assert.equal(symM.confirmed, true);

    // Dimension extracted from prose
    const symW = report.symbols.find((s) => s.canonicalKey === '\\mathbf{w}_{mk}');
    assert.ok(symW, 'Expected \\mathbf{w}_{mk}');
    assert.ok(symW.dimension && symW.dimension.includes('\\mathbb{C}'));

    // Conflict detections: homonym on P_m + style mix on h (\boldsymbol{h} vs \mathbf{h} and scalar h)
    const homonym = report.conflicts.find((c) => c.kind === 'homonym' && c.baseSymbol === 'P_m');
    assert.ok(homonym, 'Expected homonym conflict on P_m');
    const styleMix = report.conflicts.find((c) => c.kind === 'style_mix' && c.baseSymbol === 'h');
    assert.ok(styleMix, 'Expected style mix warning on base symbol h');

    // Unit issues: dBm vs dBW, frequency GHz/MHz/Ghz, rate bps/Hz vs bit/s/Hz vs bits/s/Hz
    const powerIssue = report.unitIssues.find((u) => u.family === 'power-db');
    assert.ok(powerIssue, 'Expected power-db unit issue');
    assert.ok(powerIssue.variants.includes('dBm') && powerIssue.variants.includes('dBW'));

    const freqIssue = report.unitIssues.find((u) => u.family === 'frequency');
    assert.ok(freqIssue, 'Expected frequency unit issue');
    assert.ok(freqIssue.variants.includes('GHz') && freqIssue.variants.includes('MHz'));

    const rateIssue = report.unitIssues.find((u) => u.family === 'rate-unit');
    assert.ok(rateIssue, 'Expected spectral efficiency unit mix issue');
    assert.ok(rateIssue.variants.includes('bps/Hz') && rateIssue.variants.includes('bit/s/Hz'));
  } finally {
    db.close();
    tmp.cleanup();
  }
});

test('persists custom symbol edits across DB reopen and injects symbol table into Agent system prompt only when enabled', () => {
  const tmp = tempDir('sym-persist-');
  const projRoot = join(tmp.dir, 'proj');
  mkdirSync(projRoot, {recursive: true});
  writeFileSync(
    join(projRoot, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\nwhere $\\eta$ denotes the energy efficiency.\n\\end{document}\n',
    'utf8',
  );

  const files = new FileWorkspace(join(tmp.dir, 'ide'));
  const proj = files.add(projRoot);
  const db1 = new LocalResearchDb(tmp.dir);
  const svc1 = new SymbolsService(files, db1, tmp.dir);

  try {
    svc1.scanProject(proj.id);
    const updated = svc1.upsertSymbolItem(proj.id, {
      symbol: '\\mathbf{Q}_m',
      meaning: 'AP m 的能量信号协方差矩阵',
      dimension: '\\in \\mathbb{C}^{N\\times N}',
      category: 'matrix',
      confirmed: true,
    });
    assert.equal(updated.injectIntoAgent, false);
    assert.ok(updated.estimatedInjectTokens > 0);
    assert.ok(updated.symbols.some((s) => s.symbol === '\\mathbf{Q}_m'));

    // Toggle ON
    const enabled = svc1.setInjectIntoAgent(proj.id, true);
    assert.equal(enabled.injectIntoAgent, true);
    db1.close();

    // Reopen fresh DB instance to verify SQLite persistence
    const db2 = new LocalResearchDb(tmp.dir);
    const svc2 = new SymbolsService(files, db2, tmp.dir);
    try {
      const loaded = svc2.getProjectSymbols(proj.id);
      assert.equal(loaded.injectIntoAgent, true);
      const qm = loaded.symbols.find((s) => s.symbol === '\\mathbf{Q}_m');
      assert.ok(qm);
      assert.equal(qm.meaning, 'AP m 的能量信号协方差矩阵');

      // Verify Agent prompt injection when ON vs OFF
      const agent = new CodexCodingAgent(
        files,
        new EventHub(),
        new MockNoopTransport(),
        () => undefined,
        undefined,
        {
          buildTurnContext: (_q, projectId) => {
            const symCtx = svc2.buildAgentSymbolsPromptBlock(projectId);
            return {
              knowledgeBlock: '',
              skillsBlock: '',
              symbolsBlock: symCtx.promptBlock,
              mountedTopics: [],
              knowledgeHitCount: 0,
              enabledSkills: [],
              injectedSymbolCount: symCtx.symbolCount,
            };
          },
        },
      );
      const sess = agent.create(proj.id, 'read-only');
      const msgsOn = agent.buildOpenAiCompatibleMessages(sess, proj.name, proj.root, true, '推导波束优化');
      const sysOn = String(msgsOn[0].content || '');
      assert.ok(sysOn.includes('项目全局数学符号约定表'));
      assert.ok(sysOn.includes('\\mathbf{Q}_m'));
      assert.ok(sysOn.includes('AP m 的能量信号协方差矩阵'));

      // Turn OFF and verify it is NOT injected
      svc2.setInjectIntoAgent(proj.id, false);
      const msgsOff = agent.buildOpenAiCompatibleMessages(sess, proj.name, proj.root, true, '推导波束优化');
      const sysOff = String(msgsOff[0].content || '');
      assert.ok(!sysOff.includes('项目全局数学符号约定表'));
    } finally {
      db2.close();
    }
  } finally {
    tmp.cleanup();
  }
});

test('mixed math renders bare scripts and delimiters safely without interpreting normal prose', () => {
  const mixed = String.raw`接收 P_k 和 \boldsymbol{Q}_m，energy covariance at AP $m$，\(x^2\)，\[A_n\]，$$z_i^2$$，P_{k}^{\mathrm{max}}`;
  assert.deepEqual(mathFragments(mixed).map(p => p.display), [false, false, false, false, true, true, false]);
  const {masked, restore} = maskMath(mixed);
  assert.equal(restore(masked), mixed);
  assert.deepEqual(mathFragments(String.raw`main_file.tex user_id P_k.tex 20 dBm A_BC \$42 $10 and $20`), []);
  assert.deepEqual(mathFragments('$x$$y$').map(p => p.latex), ['x', 'y']);
  const html = renderToStaticMarkup(createElement(SymbolMath, {text: mixed}));
  assert.equal(html.match(/class="katex"/g)?.length, 7);
  assert.ok(html.includes('<msub>') && html.includes('<msup>'));
  assert.doesNotMatch(html, /sym-fallback|katex-error|\$/);
  const dim = renderToStaticMarkup(createElement(SymbolMath, {text: '\\in \\mathbb C^{N\\times N}', kind: 'dimension'}));
  assert.match(dim, /∈/);
  assert.match(dim, /×/);
  const context = renderToStaticMarkup(createElement(SymbolContext, {text: 'P_k & power at $m$ & \\geq 0 \\\\'}));
  assert.equal(context.match(/class="katex"/g)?.length, 3);
  assert.doesNotMatch(context, /&amp;|sym-fallback/);
  const unsafe = renderToStaticMarkup(createElement(SymbolMath, {
    text: String.raw`<img src=x> $\href{https://example.invalid}{link}$ $\broken{a$`,
  }));
  assert.doesNotMatch(unsafe, /<img|<a |katex-error/);
  assert.match(unsafe, /&lt;img/);
  assert.match(unsafe, /sym-fallback/);
});

test('scanner preserves math spelling in definitions, dimensions, conflicts and consecutive prose clauses', () => {
  const raw = String.raw`\begin{tabular}{lll}
Symbol & Description & Dimension \\
P_k & Total received RF power & \(\ge 0\) \\
\[\boldsymbol{Q}_m\] & energy covariance at AP $m$ & \in \mathbb C^{N\times N} \\
$A,B$ & Energy at $x_{i,j}$ and noise at $\mathrm{AP}_{m}$ & \mathbb R \\
\end{tabular}
where \(P_k\) denotes the pilot sequence length for user group $k$, and $x_i$ represents the noise variance.
where y_k denotes the energy gain at $x=0.25~\mathrm{W}$.
$$P_k^2$$ and \[P_k\]`;
  const report = scanTexFilesForSymbols([{raw, cleaned: raw, lines: raw.split('\n'), rel: 'test.tex'}]);
  const bySymbol = new Map(report.symbols.map(s => [s.symbol, s]));
  assert.equal(bySymbol.get('P_k')?.firstLine, 3);
  assert.equal(bySymbol.get('P_k')?.dimension, '\\(\\ge 0\\)');
  assert.equal(bySymbol.get('\\boldsymbol{Q}_m')?.meaning, 'energy covariance at AP $m$');
  assert.equal(bySymbol.get('A')?.meaning, 'Energy at $x_{i,j}$');
  assert.equal(bySymbol.get('B')?.meaning, 'noise at $\\mathrm{AP}_{m}$');
  assert.equal(bySymbol.get('x_i')?.meaning, 'noise variance');
  assert.equal(bySymbol.get('y_k')?.meaning, 'energy gain at $x=0.25~\\mathrm{W}$');
  assert.ok(!bySymbol.has('k'));
  assert.equal(normalizeSymbolLatex('\\[P_k\\]'), 'P_k');
  assert.ok(report.conflicts.some(c => c.title.includes('$P_k$')));
  assert.ok((bySymbol.get('P_k')?.occurrences || 0) >= 3);
});

test('local glossary translates the notation table and leaves unknown descriptions for review', () => {
  assert.equal(localChinese('energy covariance at AP $m$'), '接入点 $m$ 的能量信号协方差矩阵');
  assert.equal(localChinese('required RF input'), '所需射频输入功率');
  assert.equal(localChinese('Total received RF power'), '接收射频总功率');
  assert.equal(localChinese('users'), '用户数');
  assert.equal(localChinese('surface elements'), '表面单元数');
  assert.equal(localChinese('Fraction of received power allocated to decoding'), '分配给信息解码的接收功率比例');
  assert.equal(localChinese('中文 $m$'), '中文 $m$');
  assert.equal(localChinese('$-70$ dBm'), '$-70$ dBm');
  assert.equal(localChinese('unrelated users and a custom quantity'), undefined);
});

test('explicit batch translation masks formulas, survives reopen and rescan, never overwrites manual edits', async () => {
  const tmp = tempDir('sym-zh-');
  const root = join(tmp.dir, 'project');
  mkdirSync(root);
  writeFileSync(join(root, 'main.tex'), 'where $Z_k$ denotes the custom ratio of $m$ to P_k.\nwhere $U$ denotes the noise power.');
  const files = new FileWorkspace(join(tmp.dir, 'ide'));
  const project = files.add(root);
  let db = new LocalResearchDb(tmp.dir);
  let calls = 0;
  const runner = {
    isReady: async () => ({ready: true, label: 'fixture', message: ''}),
    generate: async ({userPrompt}: {userPrompt: string}) => {
      calls++;
      assert.deepEqual(JSON.parse(userPrompt), [{id: 0, text: 'custom ratio of ⟦0⟧ to ⟦1⟧'}]);
      return JSON.stringify([{id: 0, zh: '⟦0⟧ 与 ⟦1⟧ 的自定义比值'}]);
    },
  };
  try {
    let service = new SymbolsService(files, db, tmp.dir, runner);
    const scan = service.scanProject(project.id);
    assert.equal(scan.translation.missing, 1);
    assert.ok(scan.translation.estimatedInputTokens > 0);
    assert.equal(calls, 0);
    await assert.rejects(service.translateMissing(project.id, false, scan.updatedAt!), /Token/);
    await assert.rejects(service.translateMissing(project.id, true, 'outdated'), /更新/);
    assert.equal(calls, 0);
    const batch = translationBatch(scan.symbols);
    for (const zh of ['缺少占位符', '错误 ⟦0⟧ ⟦0⟧', '<b>错误</b> ⟦0⟧ ⟦1⟧', 'english ⟦0⟧ ⟦1⟧']) {
      assert.throws(() => parseTranslations(JSON.stringify([{id: 0, zh}]), batch));
    }
    const report = await service.translateMissing(project.id, true, scan.updatedAt!);
    assert.equal(report.translation.missing, 0);
    assert.equal(calls, 1);
    db.close();
    db = new LocalResearchDb(tmp.dir);
    service = new SymbolsService(files, db, tmp.dir, runner);
    const item = service.scanProject(project.id).symbols.find(s => s.symbol === 'Z_k')!;
    assert.equal(item.meaning, 'custom ratio of $m$ to P_k');
    assert.equal(item.meaningZh, '$m$ 与 P_k 的自定义比值');
    assert.equal(item.zhSource, 'model');
    service.upsertSymbolItem(project.id, {...item, meaningZh: '人工译文 $m$ 和 P_k'});
    const edited = service.scanProject(project.id);
    assert.equal(edited.symbols.find(s => s.symbol === 'Z_k')?.zhSource, 'manual');
    await service.translateMissing(project.id, true, edited.updatedAt!);
    assert.equal(calls, 1);
    service.setInjectIntoAgent(project.id, true);
    const block = service.buildAgentSymbolsPromptBlock(project.id).promptBlock;
    assert.ok(block.includes(item.meaning) && !block.includes('人工译文'));
    const changed = service.upsertSymbolItem(project.id, {symbol: 'Z_k', meaning: 'unknown revised definition'});
    assert.equal(changed.symbols.find(s => s.symbol === 'Z_k')?.meaningZh, undefined);
  } finally {
    db.close();
    tmp.cleanup();
  }
});
