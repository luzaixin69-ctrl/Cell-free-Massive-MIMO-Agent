import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {FileWorkspace} from './files.ts';
import {LocalResearchDb} from './local-db.ts';
import {SymbolsService} from './symbols.ts';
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
