import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {join, resolve} from 'node:path';
import type {AddressInfo} from 'node:net';
import express from 'express';
import {AcronymService, scanAcronymsInFiles} from './acronyms.ts';
import {FileWorkspace} from './files.ts';
import {createIde} from './ide.ts';

function createTempFixture() {
  const parent = resolve(import.meta.dirname, '../data/ide-tests');
  mkdirSync(parent, {recursive: true});
  const dir = mkdtempSync(join(parent, 'acronyms-'));
  const root = join(dir, 'paper');
  const data = join(dir, 'state');
  mkdirSync(root, {recursive: true});
  mkdirSync(data, {recursive: true});
  return {
    dir,
    root,
    data,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('abstract and body are independent domains; normal repeated uses never trigger false positives', () => {
  const f = createTempFixture();
  try {
    const tex = `\\documentclass{IEEEtran}
\\begin{document}
\\begin{abstract}
We study cell-free massive multiple-input multiple-output (MIMO) with channel state information (CSI).
Our MIMO design improves CSI accuracy and MIMO spectral efficiency.
\\end{abstract}
\\section{Introduction}
Massive multiple-input multiple-output (MIMO) and channel state information (CSI) are fundamental.
Later in the body, MIMO works well and CSI is estimated via pilots.
Math and comments are skipped: $SNR + SINR = 1$ and \\begin{equation} QoS = 2 \\end{equation}
% Comment mentions WPT and RIS and should be ignored.
\\end{document}
`;
    writeFileSync(join(f.root, 'main.tex'), tex, 'utf8');
    const report = scanAcronymsInFiles(f.root, 'main.tex');
    assert.equal(report.hasAbstract, true);
    assert.equal(report.summary.total, 0, JSON.stringify(report.issues, null, 2));
    assert.equal(
      report.definitions.filter((d) => d.acronym === 'MIMO' && d.domain === 'abstract').length,
      1,
    );
    assert.equal(
      report.definitions.filter((d) => d.acronym === 'MIMO' && d.domain === 'body').length,
      1,
    );
  } finally {
    f.cleanup();
  }
});

test('detects same-domain repeated expansion, forward use, undefined acronym, and ambiguous expansion', () => {
  const f = createTempFixture();
  try {
    const tex = `\\documentclass{IEEEtran}
\\begin{document}
\\begin{abstract}
We optimize power splitting (PS) for simultaneous wireless information and power transfer (SWIPT).
Using SWIPT improves performance.
\\end{abstract}
\\section{Introduction}
First, SINR is critical before definition.
Later we define signal-to-interference-plus-noise ratio (SINR) and power splitting (PS).
Then we repeat power splitting (PS) again in the body, and also mention power splitting without acronym.
We also use SWIPT in body without expanding it here.
Finally, we define movable antenna (MA) and later multi-access (MA) with different meanings.
\\end{document}
`;
    writeFileSync(join(f.root, 'main.tex'), tex, 'utf8');
    const report = scanAcronymsInFiles(f.root, 'main.tex');

    // Abstract should have 0 issues
    assert.equal(report.summary.byDomain.abstract, 0);

    // Body issues:
    // 1. SINR forward use
    const sinrFwd = report.issues.find(
      (i) => i.acronym === 'SINR' && i.kind === 'undefined_or_forward' && i.domain === 'body',
    );
    assert.ok(sinrFwd, 'Expected SINR forward-use issue');
    assert.equal(sinrFwd.fixable, true);

    // 2. PS repeated definition & repeated full name
    const psRepeated = report.issues.filter(
      (i) => i.acronym === 'PS' && i.kind === 'repeated_expansion' && i.domain === 'body',
    );
    assert.ok(psRepeated.length >= 2, 'Expected both repeated definition and repeated full name for PS');
    assert.ok(psRepeated.every((i) => i.fixable));

    // 3. SWIPT undefined in body (defined only in abstract), fixable by reusing abstract full name
    const swiptUndef = report.issues.find(
      (i) => i.acronym === 'SWIPT' && i.kind === 'undefined_or_forward' && i.domain === 'body',
    );
    assert.ok(swiptUndef, 'Expected SWIPT undefined in body');
    assert.equal(swiptUndef.fixable, true);
    assert.ok(swiptUndef.fix?.replacementText.includes('(SWIPT)'));

    // 4. MA ambiguous expansion (movable antenna vs multi-access)
    const maAmbig = report.issues.find(
      (i) => i.acronym === 'MA' && i.kind === 'ambiguous_expansion',
    );
    assert.ok(maAmbig, 'Expected MA ambiguous expansion');
    assert.equal(maAmbig.fixable, false);
    assert.equal(maAmbig.candidates?.length, 2);
  } finally {
    f.cleanup();
  }
});

test('supports multi-file \\input traversal, skips symlink escapes, checks stale versions, snapshots and reverts', async () => {
  const f = createTempFixture();
  try {
    const sectionsDir = join(f.root, 'sections');
    const outsideDir = join(f.dir, 'outside');
    mkdirSync(sectionsDir, {recursive: true});
    mkdirSync(outsideDir, {recursive: true});
    writeFileSync(join(outsideDir, 'leak.tex'), 'Using RIS outside root.\n', 'utf8');
    symlinkSync(outsideDir, join(f.root, 'linked'), 'junction');

    writeFileSync(
      join(f.root, 'main.tex'),
      `\\documentclass{IEEEtran}
\\begin{document}
\\begin{abstract}
We consider channel state information (CSI).
\\end{abstract}
\\input{sections/intro}
\\input{linked/leak}
\\end{document}
`,
      'utf8',
    );
    writeFileSync(
      join(sectionsDir, 'intro.tex'),
      `\\section{Intro}
We estimate channel state information (CSI) at each access point (AP).
Later we write channel state information (CSI) again in the included file.
`,
      'utf8',
    );

    const files = new FileWorkspace(f.data);
    const project = files.add(f.root);
    const svc = new AcronymService(files);

    const scan = svc.scanProject(project.id);
    assert.ok(scan.scannedFiles.includes('main.tex'));
    assert.ok(scan.scannedFiles.includes('sections/intro.tex'));
    assert.ok(!scan.scannedFiles.some((p) => p.includes('leak.tex')));

    const repIssue = scan.issues.find(
      (i) => i.file === 'sections/intro.tex' && i.acronym === 'CSI' && i.kind === 'repeated_expansion',
    );
    assert.ok(repIssue?.fix, 'Expected repeated CSI expansion in sections/intro.tex');
    assert.equal(repIssue.line, 3);

    const originalIntro = readFileSync(join(sectionsDir, 'intro.tex'), 'utf8');

    // Preview fix
    const preview = svc.previewFix({
      projectId: project.id,
      fileVersions: scan.fileVersions,
      fixes: [{issueId: repIssue.id, fix: repIssue.fix}],
    });
    assert.equal(preview.files.length, 1);
    assert.equal(preview.files[0].file, 'sections/intro.tex');
    assert.ok(preview.files[0].unifiedDiff.includes('-Later we write channel state information (CSI)'));
    assert.ok(preview.files[0].unifiedDiff.includes('+Later we write CSI'));

    // Unconfirmed apply must fail without modifying disk
    assert.throws(() =>
      svc.applyFix({projectId: project.id, proposalId: preview.proposalId, confirm: false}),
    );
    assert.equal(readFileSync(join(sectionsDir, 'intro.tex'), 'utf8'), originalIntro);

    // Stale version conflict must reject with status 409
    writeFileSync(join(sectionsDir, 'intro.tex'), originalIntro + '% external edit\n', 'utf8');
    assert.throws(
      () => svc.applyFix({projectId: project.id, proposalId: preview.proposalId, confirm: true}),
      (err: any) => err?.status === 409,
    );

    // Restore original, re-scan, preview, confirm apply, and verify snapshot + revert
    writeFileSync(join(sectionsDir, 'intro.tex'), originalIntro, 'utf8');
    const scan2 = svc.scanProject(project.id);
    const issue2 = scan2.issues.find((i) => i.acronym === 'CSI' && i.kind === 'repeated_expansion')!;
    const preview2 = svc.previewFix({
      projectId: project.id,
      fileVersions: scan2.fileVersions,
      fixes: [{issueId: issue2.id, fix: issue2.fix!}],
    });
    const applied = svc.applyFix({
      projectId: project.id,
      proposalId: preview2.proposalId,
      confirm: true,
    });
    assert.equal(applied.ok, true);
    assert.ok(existsSync(join(applied.snapshotDir, 'metadata.json')));
    assert.ok(
      readFileSync(join(sectionsDir, 'intro.tex'), 'utf8').includes('Later we write CSI again'),
    );

    // Revert snapshot restores exact original file
    const reverted = svc.revertSnapshot({
      projectId: project.id,
      snapshotId: applied.snapshotId,
      confirm: true,
    });
    assert.equal(reverted.ok, true);
    assert.equal(readFileSync(join(sectionsDir, 'intro.tex'), 'utf8'), originalIntro);

    // HTTP routes smoke check
    const ide = createIde(join(f.dir, 'ide-http'), f.root);
    const app = express();
    app.use(express.json());
    app.use('/api/ide', ide.router);
    const server = await new Promise<ReturnType<typeof app.listen>>((res) => {
      const s = app.listen(0, '127.0.0.1', () => res(s));
    });
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/api/ide`;
    try {
      const proj = await fetch(`${base}/projects`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({root: f.root}),
      }).then((r) => r.json());
      const httpScan = await fetch(`${base}/acronyms/scan`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({projectId: proj.id}),
      }).then((r) => r.json());
      assert.ok(httpScan.summary.total >= 1);
    } finally {
      ide.close();
      await new Promise<void>((res) => server.close(() => res()));
    }
  } finally {
    f.cleanup();
  }
});

test('previewFix produces independent per-item word-level context cards and applyFix honors subset selection', () => {
  const f = createTempFixture();
  try {
    const longParagraph =
      'The integration of simultaneous wireless information and power transfer (SWIPT) and power splitting (PS) into cell-free massive MIMO networks has attracted considerable attention in recent years. ' +
      'Specifically, Galappaththige investigated the rate-energy trade-off under power splitting protocols across distributed access points, while another study revisited simultaneous wireless information and power transfer (SWIPT) with nonlinear energy harvesters in dense deployments.';
    const tex = `\\documentclass{IEEEtran}
\\begin{document}
\\begin{abstract}
We study simultaneous wireless information and power transfer (SWIPT) and power splitting (PS).
\\end{abstract}
\\section{Introduction}
${longParagraph}
\\end{document}
`;
    writeFileSync(join(f.root, 'main.tex'), tex, 'utf8');
    const files = new FileWorkspace(f.data);
    const project = files.add(f.root);
    const svc = new AcronymService(files);

    const scan = svc.scanProject(project.id);
    const fixables = scan.issues.filter((i) => i.fixable && i.fix);
    assert.ok(fixables.length >= 2, `Expected >=2 fixable issues, got ${fixables.length}`);

    const preview = svc.previewFix({
      projectId: project.id,
      fileVersions: scan.fileVersions,
      fixes: fixables.map((i) => ({
        issueId: i.id,
        domain: i.domain,
        kind: i.kind,
        acronym: i.acronym,
        fix: i.fix!,
      })),
    });

    assert.equal(preview.items.length, fixables.length);
    for (let idx = 0; idx < preview.items.length; idx++) {
      const item = preview.items[idx];
      assert.equal(item.index, idx + 1);
      assert.ok(item.contextBefore.length <= 90, `contextBefore too long: ${item.contextBefore.length}`);
      assert.ok(item.contextAfter.length <= 90, `contextAfter too long: ${item.contextAfter.length}`);
      assert.ok(item.originalText.length > 0);
      assert.ok(item.replacementText.length > 0);
      assert.equal(item.domain, 'body');
    }

    // Apply ONLY the first item (simulating user unchecking the second item in preview UI)
    const keepItem = preview.items[0];
    const skipItem = preview.items[1];
    const applied = svc.applyFix({
      projectId: project.id,
      proposalId: preview.proposalId,
      confirm: true,
      selectedIssueIds: [keepItem.issueId],
    });
    assert.deepEqual(applied.appliedIssueIds, [keepItem.issueId]);

    const updated = readFileSync(join(f.root, 'main.tex'), 'utf8');
    // The kept item was replaced, while the unchecked item's original phrase still remains in the file!
    assert.ok(updated.includes(skipItem.originalText), 'Unchecked item should NOT have been modified');
    assert.notEqual(updated, tex);

    // Reverting restores exact original file
    svc.revertSnapshot({projectId: project.id, snapshotId: applied.snapshotId, confirm: true});
    assert.equal(readFileSync(join(f.root, 'main.tex'), 'utf8'), tex);
  } finally {
    f.cleanup();
  }
});
