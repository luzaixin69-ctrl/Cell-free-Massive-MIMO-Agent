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
