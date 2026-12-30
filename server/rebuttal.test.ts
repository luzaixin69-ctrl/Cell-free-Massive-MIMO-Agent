import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import type {AddressInfo} from 'node:net';
import http from 'node:http';
import {FileWorkspace} from './files.ts';
import {LocalResearchDb} from './local-db.ts';
import {ModelSettingsStore} from './llm-settings.ts';
import {KnowledgeStore, createKnowledgeModelRunner} from './knowledge.ts';
import {SkillStore} from './skills.ts';
import {SymbolsService} from './symbols.ts';
import {groupByReviewer} from '../src/reviewer-groups.ts';
import {
  RebuttalService,
  parseReviewerComments,
  renderRebuttalTex,
} from './rebuttal.ts';

function tempDir(prefix: string) {
  const parent = resolve(import.meta.dirname, '../data/ide-tests');
  mkdirSync(parent, {recursive: true});
  const dir = mkdtempSync(join(parent, prefix));
  return {dir, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

test('parses multi-reviewer raw comments into structured items with graceful single-item fallback', () => {
  const raw = `
Associate Editor:
Please carefully address all reviewers' concerns regarding STAR-RIS phase coupling and computational complexity.

Reviewer 1:
Major Comment 1: In Section II-D, please justify the lossless passive STAR-RIS coupled phase shift constraint and explain why independent phase shifts are infeasible.
Comment 2: How does the proposed WMMSE-based AO algorithm handle feasibility when the EH requirement increases?

Reviewer #2:
(1) Please compare the proposed rail-constrained MA scheme against fixed-position antennas (FPA) under identical total aperture.
(2) Clarify the unit consistency of the rectifier saturation parameter.
`;

  const parsed = parseReviewerComments(raw);
  assert.equal(parsed.length, 5);
  assert.equal(parsed[0].reviewerLabel, 'Associate Editor');
  assert.equal(parsed[1].reviewerLabel, 'Reviewer 1');
  assert.equal(parsed[1].commentIndex, 'Major Comment 1');
  assert.equal(parsed[2].reviewerLabel, 'Reviewer 1');
  assert.equal(parsed[2].commentIndex, 'Comment 2');
  assert.equal(parsed[3].reviewerLabel, 'Reviewer 2');
  assert.equal(parsed[3].commentIndex, 'Comment 1');
  assert.equal(parsed[4].reviewerLabel, 'Reviewer 2');
  assert.equal(parsed[4].commentIndex, 'Comment 2');

  // Graceful single-item fallback for unnumbered plain feedback
  const plain = parseReviewerComments('The manuscript is well written but lacks a complexity analysis.');
  assert.equal(plain.length, 1);
  assert.equal(plain[0].reviewerLabel, 'Reviewer 1');
  assert.equal(plain[0].commentIndex, 'Comment 1');
});

test('splits 20 comments with independent Reviewer: N lines and repeated numbers, without boilerplate', () => {
  const raw = [1, 2].map((n) => [
    `Reviewer: ${n}`, 'Comments to the Author', '',
    ...Array.from({length: 10}, (_, i) => `${i + 1}. Body ${n}-${i}`),
  ].join('\r\n')).join('\r\n\r\n');
  const items = parseReviewerComments(raw);
  assert.equal(items.length, 20);
  assert.deepEqual([...groupByReviewer(items)].map(([k, v]) => [k, v.length]), [['Reviewer 1', 10], ['Reviewer 2', 10]]);
  assert.equal(items[10].commentIndex, 'Comment 1');
  assert.ok(items.every((it) => /^Body \d-\d$/.test(it.originalComment)));
  assert.deepEqual(parseReviewerComments('Reviewer: 1\nComments to the Author\nReviewer #2:'), []);
});

test('handles editor, full-width, inline and unnumbered sections without splitting prose references', () => {
  const items = parseReviewerComments(`Associate Editor (AE)：
Comments to the Authors:
Please revise.
Reviewer： 2
Comments to the Author：
The Reviewer 1 report is relevant.
Reviewer 3 also mentioned the following.
Reviewer suggests: include more results.
Reviewer: 4 should be quoted here.
2024. See the earlier work.
Reviewer #3: Q1: Compare baselines.
Comments from Referee A:
Minor Comment 1: Add units.
审稿人：4
意见1：补充说明
Handling Editor: Accept.`);
  assert.deepEqual(items.map((i) => i.reviewerLabel), ['Associate Editor', 'Reviewer 2', 'Reviewer 3', 'Reviewer A', 'Reviewer 4', 'Editor']);
  assert.equal(items[0].originalComment, 'Please revise.');
  assert.equal(items[1].originalComment.split('\n').length, 5);
  assert.equal(items[2].originalComment, 'Compare baselines.');
  assert.equal(items[3].commentIndex, 'Minor Comment 1');
  assert.equal(items[4].originalComment, '补充说明');
});

for (const fallback of [false, true]) {
  test(`preview, confirm, persist and export legacy groups (${fallback ? 'JSON' : 'SQLite'})`, (t) => {
    const tmp = tempDir('reb-groups-');
    const files = new FileWorkspace(join(tmp.dir, 'ide'));
    const root = join(tmp.dir, 'fixture');
    mkdirSync(root);
    writeFileSync(join(root, 'paper.tex'), '\\section{Simulation}\nPlease compare different energy harvesting requirements.');
    const {id: projectId} = files.add(root);
    const db = new LocalResearchDb(tmp.dir);
    if (fallback) db.close();
    const service = new RebuttalService(files, db, tmp.dir);
    t.after(() => { service.close(); db.close(); tmp.cleanup(); });
    const {id: roundId} = service.createRound({projectId, title: 'Legacy'});
    const rawText = 'Reviewer: 1\nComments to the Author\n1. Clarify assumptions.\nReviewer: 2\nComments to the Author\n1. Please compare different energy harvesting requirements.';
    const {round} = service.parseIntoRound({projectId, roundId, rawText});
    assert.equal(round.rawInput, rawText);
    assert.equal(round.items[1].reviewerLabel, 'Reviewer 2');
    assert.ok(round.items[1].linkedLocations.length);
    service.updateItem(projectId, round.items[0].id, {
      originalComment: 'Clarify assumptions.\nReviewer: 2\nComments to the Author',
    });
    const worked = service.updateItem(projectId, round.items[1].id, {
      reviewerLabel: 'Reviewer 1', status: 'done', responseDraft: 'Thank you.', manuscriptLocation: 'Sec. III', revisionSummary: 'Revised.',
    });
    const header = service.addItem({projectId, roundId, originalComment: 'Reviewer: 1\nComments to the Author'});
    const before = service.getRound(projectId, roundId);
    const preview = service.previewRegroup(projectId, roundId);
    assert.deepEqual(service.getRound(projectId, roundId), before);
    assert.deepEqual(preview.rows.map((r) => r.matched), [true, true, false]);
    assert.equal(preview.rows[2].canRemove, true);
    assert.throws(() => service.applyRegroup(projectId, roundId, preview.version, [
      preview.rows[0], {...preview.rows[1], remove: true},
    ]), /仅可移除/);
    assert.deepEqual(service.getRound(projectId, roundId), before);
    const confirmed = service.applyRegroup(projectId, roundId, preview.version, [
      preview.rows[0], preview.rows[1], {...preview.rows[2], remove: true},
    ]);
    assert.equal(confirmed.items[0].originalComment, 'Clarify assumptions.');
    assert.deepEqual(confirmed.items[1], {...worked, reviewerLabel: 'Reviewer 2', updatedAt: confirmed.items[1].updatedAt});
    assert.deepEqual(confirmed.stats, {total: 2, todo: 1, draft: 0, done: 1});
    assert.throws(() => service.getItem(projectId, header.id));
    assert.throws(() => service.applyRegroup(projectId, roundId, preview.version, preview.rows), /重新预览/);
    const reloaded = new RebuttalService(files, db, tmp.dir);
    assert.deepEqual(reloaded.getRound(projectId, roundId), confirmed);
    for (const format of ['tex', 'md'] as const) {
      const {content} = reloaded.exportRound(projectId, roundId, format);
      assert.match(content, /Response to Reviewer 1[\s\S]*Clarify assumptions[\s\S]*Response to Reviewer 2[\s\S]*Thank you/);
      assert.doesNotMatch(content, /Comments to the Author|Reviewer: 2/);
    }
    reloaded.close();
    service.parseIntoRound({projectId, roundId, rawText: 'Reviewer #3:\n1. Clarify assumptions.'});
    const ambiguous = service.previewRegroup(projectId, roundId);
    assert.ok(ambiguous.round.rawInput.startsWith(rawText));
    assert.equal(ambiguous.rows[2].matched, false);
    const manual = service.applyRegroup(projectId, roundId, ambiguous.version, [
      {...ambiguous.rows[2], reviewerLabel: 'Reviewer： 4'},
    ]);
    assert.equal(manual.items[2].reviewerLabel, 'Reviewer 4');
    assert.equal(manual.items[0].reviewerLabel, 'Reviewer 1');
    service.updateItem(projectId, worked.id, {reviewerLabel: 'Reviewer #5'});
    const checked = service.previewRegroup(projectId, roundId);
    assert.equal(checked.rows[1].reviewerLabel, 'Reviewer 5');
    assert.equal(checked.rows[1].matched, false);
    const protectedHeading = service.addItem({projectId, roundId, originalComment: 'Reviewer: 6'});
    service.updateItem(projectId, protectedHeading.id, {responseDraft: 'Keep this reply.'});
    const protectedPreview = service.previewRegroup(projectId, roundId);
    assert.equal(protectedPreview.rows[3].canRemove, false);
    assert.throws(() => service.applyRegroup(projectId, roundId, protectedPreview.version, [
      {...protectedPreview.rows[3], remove: true},
    ]), /仅可移除/);
  });
}

test('supports status lifecycle, local manuscript location matching, AI draft with Token estimate & Mock LLM, unconfigured model error, and Response_to_Reviewers.tex export', async () => {
  const tmp = tempDir('reb-full-');
  const projRoot = join(tmp.dir, 'paper-proj');
  mkdirSync(projRoot, {recursive: true});

  writeFileSync(
    join(projRoot, 'Main_Document.tex'),
    `\\documentclass[journal]{IEEEtran}
\\begin{document}
\\section{System Model}
\\subsection{Physically Coupled STAR-RIS Model}
Under the adopted lossless passive STAR-RIS model, the transmission and reflection coefficients obey a quadrature coupled phase shift relation in \\eqref{eq:star}.
\\begin{IEEEeqnarray}{rCl}
\\theta_{\\mathrm t,r} &=& \\sqrt{e_r} e^{\\mathrm j \\phi_r},\\label{eq:star}
\\end{IEEEeqnarray}

\\section{Simulation Results}
We compare the proposed rail-constrained movable antenna (MA) architecture against fixed-position antennas (FPA) across different energy harvesting requirements.
\\end{document}
`,
    'utf8',
  );

  const files = new FileWorkspace(join(tmp.dir, 'ide'));
  const proj = files.add(projRoot);
  const db = new LocalResearchDb(tmp.dir);
  const settings = new ModelSettingsStore(tmp.dir, () => undefined);
  const runner = createKnowledgeModelRunner(settings);
  const kb = new KnowledgeStore(tmp.dir, runner, undefined, db);
  const skills = new SkillStore(tmp.dir, runner, db);
  const symbols = new SymbolsService(files, db, tmp.dir);
  const rebuttal = new RebuttalService(files, db, tmp.dir, runner, kb, skills, symbols);

  const mockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          id: 'mock-reb-1',
          model: 'mock-local-rebuttal',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content:
                  'We sincerely thank the reviewer for this insightful comment. Following your suggestion, we have clarified the lossless passive coupled phase shift derivation in Section I-A (highlighted in blue) and explicitly linked it to Eq. (1).',
              },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });

  await new Promise<void>((r) => mockServer.listen(0, '127.0.0.1', r));
  const port = (mockServer.address() as AddressInfo).port;

  try {
    // 1. Parse multi-reviewer comments into a new round with autoLocate
    const {round, createdCount} = rebuttal.parseIntoRound({
      projectId: proj.id,
      roundTitle: 'Major Revision R1',
      journalName: 'IEEE TWC',
      manuscriptId: 'TWC-2026-9999',
      rawText: `Reviewer 1:
Comment 1: Please clarify the coupled phase shift constraint of the passive STAR-RIS model.
Comment 2: Please compare movable antennas against fixed-position antennas in simulation results.`,
      autoLocate: true,
    });
    assert.equal(createdCount, 2);
    assert.equal(round.items.length, 2);
    assert.equal(round.stats.todo, 2);

    const item1 = round.items[0];
    assert.ok(item1.linkedLocations.length >= 1, 'Expected auto-located manuscript paragraph');
    assert.equal(item1.linkedLocations[0].file, 'Main_Document.tex');
    assert.ok(item1.linkedLocations[0].snippet.includes('STAR-RIS'));

    // 2. Draft estimate works without calling LLM and detects unconfigured model
    const estBefore = await rebuttal.estimateItemDraft(proj.id, item1.id);
    assert.ok(estBefore.estimatedInputTokens > 100);
    assert.ok(estBefore.estimatedTotalTokens > estBefore.estimatedInputTokens);
    assert.equal(estBefore.hasRebuttalSkill, true);
    assert.equal(estBefore.modelReady, false);

    // 3. Rejects unconfirmed draft call
    await assert.rejects(
      () => rebuttal.draftItemResponse(proj.id, item1.id, {confirm: false}),
      /显式确认/,
    );

    // 4. Rejects with MODEL_NOT_CONFIGURED when model is not configured
    await assert.rejects(
      () => rebuttal.draftItemResponse(proj.id, item1.id, {confirm: true}),
      (err: any) => err?.code === 'MODEL_NOT_CONFIGURED',
    );

    // 5. Configure local Mock LLM and draft English Point-to-Point response
    settings.update({
      mode: 'openai-compatible',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      apiKey: 'mock-test-key',
      model: 'mock-local-rebuttal',
    });

    const estReady = await rebuttal.estimateItemDraft(proj.id, item1.id);
    assert.equal(estReady.modelReady, true);

    const drafted = await rebuttal.draftItemResponse(proj.id, item1.id, {
      confirm: true,
      userGuidance: 'Mention the lossless passive constraint in Section I-A.',
    });
    assert.equal(drafted.status, 'draft');
    assert.ok(drafted.responseDraft.includes('We sincerely thank the reviewer'));

    // 6. Update revision summary & mark done
    const finished = rebuttal.updateItem(proj.id, item1.id, {
      status: 'done',
      manuscriptLocation: 'Section I-A, Eq. (1)',
      revisionSummary: 'Added derivation of $|\\theta_{\\mathrm t,r}|^2 + |\\theta_{\\mathrm r,r}|^2 = 1$ in blue.',
    });
    assert.equal(finished.status, 'done');

    // 7. Export compilable Response_to_Reviewers.tex & .md
    const texExport = rebuttal.exportRound(proj.id, round.id, 'tex');
    assert.equal(texExport.fileName, 'Response_to_Reviewers.tex');
    assert.ok(texExport.content.includes('\\documentclass[11pt,onecolumn]{article}'));
    assert.ok(texExport.content.includes('\\section*{Response to Reviewer 1}'));
    assert.ok(texExport.content.includes('We sincerely thank the reviewer'));
    assert.ok(texExport.content.includes('Section I-A, Eq. (1)'));
    // Preserves inline math in revision summary!
    assert.ok(texExport.content.includes('$|\\theta_{\\mathrm t,r}|^2 + |\\theta_{\\mathrm r,r}|^2 = 1$'));

    const mdExport = rebuttal.exportRound(proj.id, round.id, 'md');
    assert.equal(mdExport.fileName, 'Response_to_Reviewers.md');
    assert.ok(mdExport.content.includes('## Response to Reviewer 1'));
    assert.ok(renderRebuttalTex(rebuttal.getRound(proj.id, round.id)).includes('\\end{document}'));
  } finally {
    await new Promise<void>((r) => mockServer.close(() => r()));
    rebuttal.close();
    kb.close();
    skills.close();
    db.close();
    tmp.cleanup();
  }
});
