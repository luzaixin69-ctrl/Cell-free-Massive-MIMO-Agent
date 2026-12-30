import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import type {AddressInfo} from 'node:net';
import http from 'node:http';
import {
  KnowledgeStore,
  createKnowledgeModelRunner,
  CELL_FREE_BOOK_META,
} from './knowledge.ts';
import {ModelSettingsStore} from './llm-settings.ts';
import {FileWorkspace} from './files.ts';
import {EventHub} from './events.ts';
import {CodexCodingAgent, type AgentTransport} from './agent.ts';

function tempDir(prefix: string) {
  const parent = resolve(import.meta.dirname, '../data/ide-tests');
  mkdirSync(parent, {recursive: true});
  const dir = mkdtempSync(join(parent, prefix));
  return {dir, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

function buildTinyPdfBuffer(text: string): Buffer {
  const safeText = text.replace(/[()\\]/g, ' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 12 Tf 24 340 Td (${safeText}) Tj ET`;
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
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

test('indexes real cell-free-book.pdf into SQLite FTS5 with accurate chapters/pages and honest no-match behavior', async () => {
  const sharedBuiltinDir = resolve(import.meta.dirname, '../data/knowledge/builtin');
  assert.ok(
    existsSync(join(sharedBuiltinDir, 'cell-free-book.pdf')),
    'Expected data/knowledge/builtin/cell-free-book.pdf to exist locally',
  );

  const tmp = tempDir('kb-book-');
  const store = new KnowledgeStore(tmp.dir, undefined, sharedBuiltinDir);
  try {
    assert.equal(store.storageEngine, 'sqlite');
    assert.equal(store.ftsEnabled, true);

    const index = await store.bootstrapBuiltinBook();
    assert.ok(index.pageCount >= 200, `Expected real monograph pages, got ${index.pageCount}`);
    assert.ok(index.chunks.length >= 250, `Expected real chunks, got ${index.chunks.length}`);
    assert.equal(index.meta.doi, CELL_FREE_BOOK_META.doi);

    // Real English search: pilot contamination
    const enSearch = store.search({query: 'pilot contamination', topicIds: ['cell-free-book'], limit: 5});
    assert.ok(enSearch.hits.length >= 1, 'Expected hits for pilot contamination');
    assert.equal(enSearch.hits[0].layer, 'builtin-book');
    assert.ok(typeof enSearch.hits[0].pdfPage === 'number' && enSearch.hits[0].pdfPage > 1);
    assert.ok(enSearch.hits[0].chapter && enSearch.hits[0].chapter.length > 0);
    assert.ok(enSearch.hits[0].snippet.toLowerCase().includes('pilot'));

    // Cross-lingual Chinese search: 导频污染 -> real monograph pages
    const zhSearch = store.search({query: '导频污染', topicIds: ['cell-free-book'], limit: 5});
    assert.ok(zhSearch.hits.length >= 1, 'Expected cross-lingual hits for 导频污染');
    assert.equal(zhSearch.hits[0].topicId, 'cell-free-book');

    // Context reader returns authentic full page text & attribution
    const ctx = store.getContext({
      sourceId: CELL_FREE_BOOK_META.id,
      chunkId: enSearch.hits[0].chunkId,
      page: enSearch.hits[0].pdfPage,
    });
    assert.ok(ctx.fullText.length > 100);
    assert.ok(ctx.attribution?.includes('Demir'));

    // Unmatched gibberish returns 0 hits with honest message
    const miss = store.search({query: 'zxqvbnm_nonexistent_token_98765', topicIds: ['cell-free-book']});
    assert.equal(miss.hits.length, 0);
    assert.ok(miss.noMatchMessage?.includes('未在当前选中'));

    // Persistence check: reopen SQLite DB without re-extracting PDF
    store.close();
    const reopened = new KnowledgeStore(tmp.dir, undefined, sharedBuiltinDir);
    try {
      const ov = reopened.getOverview();
      assert.equal(ov.builtinBook.indexed, true);
      assert.equal(ov.builtinBook.pageCount, index.pageCount);
      const afterReopen = reopened.search({query: 'MMSE combining', topicIds: ['cell-free-book'], limit: 3});
      assert.ok(afterReopen.hits.length >= 1);
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('enforces multi-select topic isolation in search and Agent prompt context, plus local paper import', async () => {
  const tmp = tempDir('kb-iso-');
  const store = new KnowledgeStore(tmp.dir);
  try {
    // Import a local PDF into SWIPT and a markdown note into MA
    const swiptDoc = await store.importDocument({
      fileName: 'swipt-paper.pdf',
      buffer: buildTinyPdfBuffer('SWIPT nonlinear rectifier swiptalpha771 power splitting'),
      topicId: 'swipt',
      title: 'Nonlinear SWIPT Cell-Free Paper',
    });
    assert.equal(swiptDoc.fileType, 'pdf');
    assert.ok(swiptDoc.rawChunks.length >= 1);

    const maDoc = await store.importDocument({
      fileName: 'ma-notes.md',
      buffer: Buffer.from('# Movable Antenna Notes\nmabetagamma882 field-response channel\n', 'utf8'),
      topicId: 'ma',
    });
    assert.equal(maDoc.fileType, 'md');

    // Mount ONLY 'swipt'
    store.setMountedTopics(['swipt']);
    const swiptHit = store.search({query: 'swiptalpha771'});
    assert.equal(swiptHit.hits.length, 1);
    assert.equal(swiptHit.hits[0].topicId, 'swipt');
    assert.equal(swiptHit.hits[0].sourceId, swiptDoc.id);

    // Querying MA marker while only SWIPT is mounted must return 0 hits!
    const isolatedMiss = store.search({query: 'mabetagamma882'});
    assert.equal(isolatedMiss.hits.length, 0);

    // Verify Agent prompt builder strictly isolates mounted topics
    const files = new FileWorkspace(join(tmp.dir, 'ide'));
    const projRoot = join(tmp.dir, 'proj');
    mkdirSync(projRoot, {recursive: true});
    const proj = files.add(projRoot);
    const agent = new CodexCodingAgent(
      files,
      new EventHub(),
      new MockNoopTransport(),
      () => undefined,
      undefined,
      {
        buildTurnContext: (q) => {
          const k = store.buildAgentKnowledgeContext(q);
          return {
            knowledgeBlock: k.promptBlock,
            skillsBlock: '',
            mountedTopics: k.mountedTopics,
            knowledgeHitCount: k.hits.length,
            enabledSkills: [],
          };
        },
      },
    );
    const sess = agent.create(proj.id, 'read-only');
    const msgsSwipt = agent.buildOpenAiCompatibleMessages(
      sess,
      proj.name,
      proj.root,
      true,
      'swiptalpha771',
    );
    const sysSwipt = String(msgsSwipt[0].content || '');
    assert.ok(sysSwipt.includes('Nonlinear SWIPT Cell-Free Paper'));
    assert.ok(!sysSwipt.includes('mabetagamma882'));

    const msgsMaWhileUnmounted = agent.buildOpenAiCompatibleMessages(
      sess,
      proj.name,
      proj.root,
      true,
      'mabetagamma882',
    );
    const sysUnmounted = String(msgsMaWhileUnmounted[0].content || '');
    assert.ok(!sysUnmounted.includes('mabetagamma882'));
    assert.ok(sysUnmounted.includes('未在已挂载知识库中命中'));
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('AI compilation enforces token estimate & confirmation, reports unconfigured model, compiles via local Mock server, and supports cancellation', async () => {
  const tmp = tempDir('kb-compile-');
  const settings = new ModelSettingsStore(tmp.dir, () => undefined);
  const runner = createKnowledgeModelRunner(settings);
  const store = new KnowledgeStore(tmp.dir, runner);

  // Start local Mock OpenAI-compatible HTTP server (zero external calls!)
  let mockDelayMs = 0;
  const mockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const finish = () => {
        if (res.writableEnded || req.destroyed) return;
        const cards = [
          {
            category: '系统模型',
            title: 'STAR-RIS 透反射耦合模型',
            content: '论文建立了 STAR-RIS 辅助 Cell-Free SWIPT 系统的级联信道与非线性整流模型。',
            sourcePages: 'L1-24',
          },
          {
            category: '方法与算法',
            title: '交替优化框架',
            content: '采用惩罚对偶分解（PDD）与逐次凸逼近（SCA）联合优化波束与相移。',
            sourcePages: 'L1-24',
          },
        ];
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(
          JSON.stringify({
            id: 'mock-compile-1',
            model: 'mock-local-model',
            choices: [
              {
                index: 0,
                message: {role: 'assistant', content: JSON.stringify(cards)},
                finish_reason: 'stop',
              },
            ],
          }),
        );
      };
      if (mockDelayMs > 0) {
        const t = setTimeout(finish, mockDelayMs);
        req.on('close', () => clearTimeout(t));
      } else {
        finish();
      }
    });
  });

  await new Promise<void>((res) => mockServer.listen(0, '127.0.0.1', () => res()));
  const mockPort = (mockServer.address() as AddressInfo).port;

  try {
    const doc = await store.importDocument({
      fileName: 'mock-paper.tex',
      buffer: Buffer.from(
        '\\section{System Model}\nWe study STAR-RIS assisted Cell-Free SWIPT with PDD and SCA optimization.\n',
        'utf8',
      ),
      topicId: 'ris-starris',
      title: 'STAR-RIS SWIPT Draft',
    });

    // 1. Estimate warns about token usage and shows modelReady=false before configuration
    const estUnready = await store.estimateCompilation(doc.id);
    assert.ok(estUnready.estimatedTokens > 0);
    assert.ok(estUnready.warningText.includes('Token'));
    assert.equal(estUnready.modelReady, false);

    // 2. Rejects without confirm=true
    await assert.rejects(() => store.startAiCompilation(doc.id, {confirm: false}), /确认/);

    // 3. Rejects with MODEL_NOT_CONFIGURED when model is not ready
    await assert.rejects(
      () => store.startAiCompilation(doc.id, {confirm: true}),
      (err: any) => err?.code === 'MODEL_NOT_CONFIGURED',
    );

    // 4. Configure local Mock HTTP endpoint
    settings.update({
      mode: 'openai-compatible',
      presetId: 'custom',
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      model: 'mock-local-model',
      apiKey: 'sk-local-mock-test-only',
    });

    const estReady = await store.estimateCompilation(doc.id);
    assert.equal(estReady.modelReady, true);

    // 5. Run compilation via mock server and wait for completion
    const job = await store.startAiCompilation(doc.id, {confirm: true});
    let latest = job;
    for (let i = 0; i < 40 && latest.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 40));
      latest = store.getCompileJob(job.id);
    }
    assert.equal(latest.status, 'completed', JSON.stringify(latest));
    assert.equal(latest.cardsCreated, 2);

    // Both raw text layer and compiled cards layer are searchable and distinct!
    store.setMountedTopics(['ris-starris']);
    const compiledHits = store.search({query: '惩罚对偶分解', topicIds: ['ris-starris']});
    assert.ok(compiledHits.hits.some((h) => h.layer === 'compiled-card'));
    const rawHits = store.search({query: 'STAR-RIS assisted Cell-Free', topicIds: ['ris-starris']});
    assert.ok(rawHits.hits.some((h) => h.layer === 'raw-text'));

    // 6. Test cancellation on slow mock request
    mockDelayMs = 4000;
    const slowJob = await store.startAiCompilation(doc.id, {confirm: true});
    await new Promise((r) => setTimeout(r, 30));
    const canceled = store.cancelCompileJob(slowJob.id);
    assert.equal(canceled.status, 'canceled');
  } finally {
    store.close();
    await new Promise<void>((res) => mockServer.close(() => res()));
    tmp.cleanup();
  }
});

test('enriched subtopic cards & classic recommended papers (zero fake DOIs) and idempotent SQLite upgrade preserving monograph + user docs', async () => {
  const sharedBuiltinDir = resolve(import.meta.dirname, '../data/knowledge/builtin');
  const tmp = tempDir('kb-catalog-');
  const store = new KnowledgeStore(tmp.dir, undefined, sharedBuiltinDir);
  try {
    const ov = store.getOverview();
    const subtopicIds = ['isac', 'swipt', 'ris-starris', 'ma', 'fa'];
    for (const tid of subtopicIds) {
      const cards = ov.builtinCards.filter((c) => c.topicId === tid);
      assert.ok(cards.length >= 4, `Topic ${tid} should have >=4 domain guide cards, got ${cards.length}`);
      const topic = ov.topics.find((t) => t.id === tid)!;
      assert.ok(
        topic.recommendedSources.length >= 5,
        `Topic ${tid} should have >=5 classic recommended papers, got ${topic.recommendedSources.length}`,
      );
      assert.ok(topic.recommendedSources.every((r) => r.status === 'not-imported'));
      assert.ok(topic.recommendedSources.every((r) => !/\b10\.\d{4,}\//.test(r.note)));
    }
    const cfTopic = ov.topics.find((t) => t.id === 'cell-free-book')!;
    assert.ok(cfTopic.builtinCardCount >= 4);
    assert.ok(cfTopic.recommendedSources.length >= 5);

    // Build monograph index + import user doc, then reopen store to verify idempotent sync preserves all data
    const idx = await store.bootstrapBuiltinBook();
    const userDoc = await store.importDocument({
      fileName: 'user-keep.md',
      buffer: Buffer.from('# Keep Me\nUniqueUserMarker4242 preserved across upgrades.\n', 'utf8'),
      topicId: 'swipt',
    });
    store.close();

    const reopened = new KnowledgeStore(tmp.dir, undefined, sharedBuiltinDir);
    try {
      const ov2 = reopened.getOverview();
      assert.equal(ov2.builtinBook.indexed, true);
      assert.equal(ov2.builtinBook.pageCount, idx.pageCount);
      assert.ok(ov2.documents.some((d) => d.id === userDoc.id));
      reopened.setMountedTopics(['swipt', 'cell-free-book']);
      const userHit = reopened.search({query: 'UniqueUserMarker4242'});
      assert.equal(userHit.hits.length, 1);
      const bookHit = reopened.search({query: 'pilot contamination'});
      assert.ok(bookHit.hits.some((h) => h.layer === 'builtin-book'));
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('multi-document batch synthesis compilation: token estimate, new topic creation, source attribution, FTS5 search, persistence & cancellation', async () => {
  const tmp = tempDir('kb-batch-');
  const settings = new ModelSettingsStore(tmp.dir, () => undefined);
  const runner = createKnowledgeModelRunner(settings);
  const store = new KnowledgeStore(tmp.dir, runner);

  let mockDelayMs = 0;
  const mockServer = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const finish = () => {
        if (res.writableEnded || req.destroyed) return;
        const synthCards = [
          {
            category: '系统模型对比',
            title: 'STAR-RIS 与 MA 在 Cell-Free SWIPT 中的架构对比',
            content:
              '文献 A 采用双侧透反射 STAR-RIS 解决 360° 覆盖（p. 1），文献 B 利用可移动天线场响应信道重构多径相位（L1-24）。',
            sourceRefs: 'Paper A STAR-RIS (p. 1); Paper B MA-SWIPT (L1-24)',
          },
          {
            category: '优化方法与算法对比',
            title: 'PDD 耦合相移优化 vs. MM/SCA 连续位置优化',
            content:
              '文献 A 采用惩罚对偶分解（PDD）处理耦合相移约束，文献 B 通过 Majorization-Minimization (MM) 满足最小阵元间距约束，synthmarker9981。',
            sourceRefs: 'Paper A STAR-RIS (p. 1); Paper B MA-SWIPT (L1-24)',
          },
        ];
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(
          JSON.stringify({
            id: 'mock-batch-1',
            model: 'mock-synth-model',
            choices: [
              {
                index: 0,
                message: {role: 'assistant', content: JSON.stringify(synthCards)},
                finish_reason: 'stop',
              },
            ],
          }),
        );
      };
      if (mockDelayMs > 0) {
        const t = setTimeout(finish, mockDelayMs);
        req.on('close', () => clearTimeout(t));
      } else {
        finish();
      }
    });
  });

  await new Promise<void>((res) => mockServer.listen(0, '127.0.0.1', () => res()));
  const mockPort = (mockServer.address() as AddressInfo).port;

  try {
    const docA = await store.importDocument({
      fileName: 'paper-a.pdf',
      buffer: buildTinyPdfBuffer('Paper A STAR-RIS coupled phase shift PDD optimization in Cell-Free SWIPT'),
      topicId: 'ris-starris',
      title: 'Paper A STAR-RIS',
    });
    const docB = await store.importDocument({
      fileName: 'paper-b.md',
      buffer: Buffer.from(
        '# Paper B MA-SWIPT\nMovable antenna field-response channel with MM and SCA minimum spacing constraint.\n',
        'utf8',
      ),
      topicId: 'ma',
      title: 'Paper B MA-SWIPT',
    });

    // 1. Token estimate lists both docs and detects unconfigured model
    const estBefore = await store.estimateBatchCompilation({docIds: [docA.id, docB.id]});
    assert.equal(estBefore.docs.length, 2);
    assert.ok(estBefore.estimatedInputTokens > 0);
    assert.ok(estBefore.estimatedOutputTokens > 0);
    assert.equal(
      estBefore.estimatedTotalTokens,
      estBefore.estimatedInputTokens + estBefore.estimatedOutputTokens,
    );
    assert.equal(estBefore.modelReady, false);

    // 2. Enforces explicit confirmation and configured model
    await assert.rejects(
      () => store.startBatchCompilation({docIds: [docA.id, docB.id], confirm: false}),
      /确认/,
    );
    await assert.rejects(
      () => store.startBatchCompilation({docIds: [docA.id, docB.id], confirm: true}),
      (err: any) => err?.code === 'MODEL_NOT_CONFIGURED',
    );

    // 3. Configure local mock HTTP model and compile into a brand-new topic
    settings.update({
      mode: 'openai-compatible',
      presetId: 'custom',
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      model: 'mock-synth-model',
      apiKey: 'sk-local-mock-test-only',
    });

    const job = await store.startBatchCompilation({
      docIds: [docA.id, docB.id],
      newTopicName: 'MA-STAR-RIS 联合汇总专题',
      sampleTitle: 'STAR-RIS 与 MA 联合对比样本',
      mode: 'comparative-synthesis',
      confirm: true,
    });
    assert.equal(job.kind, 'batch');
    assert.equal(job.docIds?.length, 2);

    let latest = job;
    for (let i = 0; i < 40 && latest.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 40));
      latest = store.getCompileJob(job.id);
    }
    assert.equal(latest.status, 'completed', JSON.stringify(latest));
    assert.equal(latest.cardsCreated, 2);
    assert.ok(latest.synthesisId);
    assert.ok(latest.targetTopicId);

    // 4. Verify synthesis sample is indexed in FTS5, searchable, viewable, and mounted for Agent chat
    const ov = store.getOverview();
    assert.equal(ov.syntheses.length, 1);
    assert.deepEqual(ov.syntheses[0].sourceDocIds, [docA.id, docB.id]);
    assert.ok(ov.mountedTopicIds.includes(latest.targetTopicId!));

    const searchRes = store.search({query: 'synthmarker9981', topicIds: [latest.targetTopicId!]});
    assert.equal(searchRes.hits.length, 1);
    assert.equal(searchRes.hits[0].layer, 'compiled-synthesis');
    assert.ok(searchRes.hits[0].citationLabel.includes('多文献汇总样本'));

    const ctx = store.getContext({
      sourceId: searchRes.hits[0].sourceId,
      chunkId: searchRes.hits[0].chunkId,
    });
    assert.equal(ctx.layer, 'compiled-synthesis');
    assert.ok(ctx.attribution?.includes('Paper A STAR-RIS'));
    assert.ok(ctx.attribution?.includes('Paper B MA-SWIPT'));

    const agentCtx = store.buildAgentKnowledgeContext('synthmarker9981');
    assert.ok(agentCtx.promptBlock.includes('多文献汇总样本'));

    // 5. Verify persistence across DB reopen
    store.close();
    const reopened = new KnowledgeStore(tmp.dir, runner);
    try {
      const ov2 = reopened.getOverview();
      assert.equal(ov2.syntheses.length, 1);
      assert.equal(ov2.syntheses[0].title, 'STAR-RIS 与 MA 联合对比样本');
      const hit2 = reopened.search({query: 'synthmarker9981'});
      assert.equal(hit2.hits.length, 1);

      // 6. Test cancellation on slow batch synthesis
      mockDelayMs = 4000;
      const slowBatch = await reopened.startBatchCompilation({
        docIds: [docA.id, docB.id],
        targetTopicId: latest.targetTopicId,
        confirm: true,
      });
      await new Promise((r) => setTimeout(r, 30));
      const canceled = reopened.cancelCompileJob(slowBatch.id);
      assert.equal(canceled.status, 'canceled');
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    await new Promise<void>((res) => mockServer.close(() => res()));
    tmp.cleanup();
  }
});

test('compiles existing library sources (real monograph chapter + builtin topic cards + iterative synthesis) with strict unimported-source guard and SQLite migration', async () => {
  const sharedBuiltinDir = resolve(import.meta.dirname, '../data/knowledge/builtin');
  assert.ok(
    existsSync(join(sharedBuiltinDir, 'cell-free-book.pdf')),
    'Expected data/knowledge/builtin/cell-free-book.pdf to exist locally',
  );

  const tmp = tempDir('kb-existing-sources-');
  const settings = new ModelSettingsStore(tmp.dir, () => undefined);
  const runner = createKnowledgeModelRunner(settings);
  const store = new KnowledgeStore(tmp.dir, runner, sharedBuiltinDir);

  let capturedPrompt = '';
  const mockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        capturedPrompt = (parsed.messages || []).map((m: any) => String(m.content || '')).join('\n');
      } catch {
        capturedPrompt = body;
      }
      const cards = [
        {
          category: '系统模型对比',
          title: '专著信道估计理论与 SWIPT 非线性整流耦合分析',
          content:
            'Cell-Free 专著 Section 4 建立了 MMSE 信道估计与导频污染误差协方差，结合 SWIPT 专题知识卡中的非线性射频整流模型，可联合分析 CSI 误差对能量收集效率的影响（libmixmarker7731）。',
          sourceRefs: 'Section 4: Channel Estimation (p. 106–135); [SWIPT 专题卡]',
        },
        {
          category: '核心结论与研究空白',
          title: '不完美 CSI 下的携能功率分割折中',
          content:
            '在导频复用场景下，功率分割比需同时兼顾信道估计方差与整流器饱和门限。',
          sourceRefs: 'Section 4: Channel Estimation (p. 106–135); [SWIPT 专题卡]',
        },
      ];
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          id: 'mock-existing-1',
          model: 'mock-existing-model',
          choices: [
            {
              index: 0,
              message: {role: 'assistant', content: JSON.stringify(cards)},
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });

  await new Promise<void>((res) => mockServer.listen(0, '127.0.0.1', () => res()));
  const mockPort = (mockServer.address() as AddressInfo).port;

  try {
    // 1. Index real 316-page monograph & verify chapter extraction + compile-sources catalog
    await store.bootstrapBuiltinBook();
    const sourcesCatalog = store.getCompileSources();
    assert.equal(sourcesCatalog.bookIndexed, true);
    assert.ok(
      sourcesCatalog.bookChapters.length >= 7,
      `Expected >=7 monograph chapters, got ${sourcesCatalog.bookChapters.length}`,
    );
    const ch4 = sourcesCatalog.bookChapters.find((c) => c.title.includes('Section 4'));
    assert.ok(ch4, 'Expected Section 4: Channel Estimation chapter');
    assert.ok(ch4.startPage >= 100 && ch4.endPage <= 145, `Unexpected Section 4 range: ${ch4.pageRange}`);
    assert.ok(ch4.chunkCount >= 10);
    assert.ok(ch4.charCount >= 10000);
    assert.equal(sourcesCatalog.builtinCards.length, 29);

    const swiptCards = sourcesCatalog.builtinCards.filter((c) => c.topicId === 'swipt');
    assert.ok(swiptCards.length >= 2);

    // 2. Strictly reject unimported recommended classic papers!
    await assert.rejects(
      () =>
        store.estimateBatchCompilation({
          sources: [{kind: 'document', id: 'rec-swipt-1'}],
        }),
      /未找到指定的已导入文献/,
    );
    await assert.rejects(
      () =>
        store.estimateBatchCompilation({
          sources: [{kind: 'builtin-card', id: 'rec-swipt-1'}],
        }),
      /推荐经典文献不可参与编译/,
    );

    // 3. Estimate pure existing-library mix (ZERO imported local PDFs): Section 4 + 2 SWIPT guide cards
    const mixedRefs = [
      {kind: 'book-chapter' as const, id: ch4.id},
      {kind: 'builtin-card' as const, id: swiptCards[0].id},
      {kind: 'builtin-card' as const, id: swiptCards[1].id},
    ];
    const est = await store.estimateBatchCompilation({sources: mixedRefs});
    assert.equal(est.sources.length, 3);
    assert.equal(est.sources[0].kindLabel, '专著章节');
    assert.equal(est.sources[1].kindLabel, '专题卡');
    assert.ok(est.sources[0].excerptChars > 1000 && est.sources[0].excerptChars <= 12500);
    assert.ok(est.estimatedInputTokens > 0);
    assert.equal(est.estimatedTotalTokens, est.estimatedInputTokens + est.estimatedOutputTokens);
    assert.equal(est.modelReady, false);

    // 4. Configure local Mock LLM & run startBatchSynthesisCompilation
    settings.update({
      mode: 'openai-compatible',
      presetId: 'custom',
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      model: 'mock-existing-model',
      apiKey: 'sk-local-mock-test-only',
    });

    const job = await store.startBatchSynthesisCompilation({
      sources: mixedRefs,
      newTopicName: '专著+SWIPT 联合知识库',
      sampleTitle: '信道估计与非线性 SWIPT 综合样本',
      mode: 'comparative-synthesis',
      confirm: true,
    });
    assert.equal(job.kind, 'batch');
    assert.equal(job.sourceCount, 3);

    let latest = job;
    for (let i = 0; i < 40 && latest.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 40));
      latest = store.getCompileJob(job.id);
    }
    assert.equal(latest.status, 'completed', JSON.stringify(latest));
    assert.ok(latest.synthesisId);
    assert.ok(capturedPrompt.includes('Section 4: Channel Estimation'));
    assert.ok(capturedPrompt.includes('[p. '), 'Prompt must include real monograph page citations');
    assert.ok(capturedPrompt.includes(swiptCards[0].title));

    // 5. Verify saved synthesis has multi-type sourceItems, FTS5 hit, and provenance in getContext
    const ov = store.getOverview();
    assert.equal(ov.syntheses.length, 1);
    const createdSample = ov.syntheses[0];
    assert.equal(createdSample.sourceItems?.length, 3);
    assert.equal(createdSample.sourceItems?.[0].kind, 'book-chapter');
    assert.equal(createdSample.sourceItems?.[0].kindLabel, '专著章节');
    assert.equal(createdSample.sourceItems?.[1].kind, 'builtin-card');
    assert.equal(createdSample.sourceItems?.[1].kindLabel, '专题卡');

    const hitRes = store.search({query: 'libmixmarker7731', topicIds: [latest.targetTopicId!]});
    assert.equal(hitRes.hits.length, 1);
    assert.equal(hitRes.hits[0].layer, 'compiled-synthesis');
    const ctx = store.getContext({
      sourceId: hitRes.hits[0].sourceId,
      chunkId: hitRes.hits[0].chunkId,
    });
    assert.ok(ctx.attribution?.includes('[专著章节]'));
    assert.ok(ctx.attribution?.includes('[专题卡]'));

    // 6. Verify secondary iterative synthesis (using existing synthesis + another builtin card)
    const isacCard = sourcesCatalog.builtinCards.find((c) => c.topicId === 'isac')!;
    const iterJob = await store.startBatchSynthesisCompilation({
      sources: [
        {kind: 'synthesis', id: createdSample.id},
        {kind: 'builtin-card', id: isacCard.id},
      ],
      targetTopicId: latest.targetTopicId,
      sampleTitle: '二次迭代综合样本',
      confirm: true,
    });
    let iterLatest = iterJob;
    for (let i = 0; i < 40 && iterLatest.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 40));
      iterLatest = store.getCompileJob(iterJob.id);
    }
    assert.equal(iterLatest.status, 'completed', JSON.stringify(iterLatest));
    const ovIter = store.getOverview();
    const iterSample = ovIter.syntheses.find((s) => s.id === iterLatest.synthesisId)!;
    assert.ok(iterSample.sourceItems?.some((x) => x.kind === 'synthesis' && x.kindLabel === '汇总样本'));

    // 7. Verify backwards-compatible documentIds field
    const importedDoc = await store.importDocument({
      fileName: 'legacy-compat.md',
      buffer: Buffer.from('# Legacy Compat\nBackward compatibility test content.\n', 'utf8'),
      topicId: 'ma',
    });
    const compatEst = await store.estimateBatchCompilation({documentIds: [importedDoc.id]});
    assert.equal(compatEst.sources.length, 1);
    assert.equal(compatEst.sources[0].kind, 'document');
    assert.equal(compatEst.docs.length, 1);
    assert.equal(compatEst.docs[0].docId, importedDoc.id);
  } finally {
    store.close();
    await new Promise<void>((res) => mockServer.close(() => res()));
    tmp.cleanup();
  }
});

test('smoothly migrates legacy SQLite knowledge_syntheses table without source_items_json column', async () => {
  const tmp = tempDir('kb-migrate-');
  const {createRequire} = await import('node:module');
  const req = createRequire(import.meta.url);
  const {DatabaseSync} = req('node:sqlite');
  const dbPath = join(tmp.dir, 'research-workbench.db');

  // Seed a legacy DB lacking source_items_json on knowledge_syntheses
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE knowledge_syntheses (
      id TEXT PRIMARY KEY,
      topic_id TEXT NOT NULL,
      title TEXT NOT NULL,
      mode TEXT NOT NULL,
      source_doc_ids_json TEXT NOT NULL,
      source_doc_titles_json TEXT NOT NULL,
      cards_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      model TEXT NOT NULL,
      total_input_chars INTEGER NOT NULL,
      estimated_tokens INTEGER NOT NULL
    );
  `);
  legacyDb
    .prepare(
      `INSERT INTO knowledge_syntheses (
        id, topic_id, title, mode, source_doc_ids_json, source_doc_titles_json,
        cards_json, created_at, model, total_input_chars, estimated_tokens
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'synth-legacy-1',
      'swipt',
      '旧版汇总样本',
      'comparative-synthesis',
      JSON.stringify(['doc-old-1']),
      JSON.stringify(['旧版导入论文']),
      JSON.stringify([
        {
          id: 'scard-old-1',
          category: '系统模型对比',
          title: '旧版卡片',
          content: '旧版持久化内容。',
        },
      ]),
      new Date().toISOString(),
      'legacy-model',
      1200,
      400,
    );
  legacyDb.close();

  const store = new KnowledgeStore(tmp.dir);
  try {
    const ov = store.getOverview();
    assert.equal(ov.syntheses.length, 1);
    assert.equal(ov.syntheses[0].id, 'synth-legacy-1');
    assert.equal(ov.syntheses[0].sourceItems?.length, 1);
    assert.equal(ov.syntheses[0].sourceItems?.[0].kind, 'document');
    assert.equal(ov.syntheses[0].sourceItems?.[0].kindLabel, '导入论文');
    assert.equal(ov.syntheses[0].sourceItems?.[0].title, '旧版导入论文');
  } finally {
    store.close();
    tmp.cleanup();
  }
});

test('saves AI replies as 0-token saved-note cards into SQLite FTS5, recalls in search, participates in multi-source synthesis, persists across reopen, and deletes cleanly', async () => {
  const tmp = tempDir('kb-saved-note-');
  const settings = new ModelSettingsStore(tmp.dir, () => undefined);
  const runner = createKnowledgeModelRunner(settings);

  const mockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          id: 'mock-note-synth',
          model: 'mock-note-model',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: JSON.stringify([
                  {
                    category: '系统模型对比',
                    title: '对话沉淀与专题卡融合对比',
                    content: '结合对话沉淀卡中的耦合相移推导笔记与内置专题导览卡。',
                    sourceRefs: '[对话沉淀卡] STAR-RIS 耦合相移备忘; [专题卡]',
                  },
                ]),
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
  settings.update({
    mode: 'openai-compatible',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: 'mock-key',
    model: 'mock-note-model',
  });

  const store = new KnowledgeStore(tmp.dir, runner);
  try {
    // 1. Save note (0 Token) into existing topic 'swipt'
    const note = store.saveNote({
      title: 'STAR-RIS 耦合相移推导备忘',
      content:
        '关键结论：无源无损 STAR-RIS 的透射系数与反射系数满足 |theta_t|^2 + |theta_r|^2 = 1 与正交相位约束 Re(theta_t * theta_r*) = 0，代号 savnotexyz901。',
      topicId: 'swipt',
      tags: ['STAR-RIS', '耦合相移'],
      sessionId: 'sess-demo-1',
      sourceLabel: '对话沉淀 · 读一下目录',
    });
    assert.ok(note.id.startsWith('note-'));
    assert.equal(note.topicId, 'swipt');
    assert.equal(note.sourceLabel, '对话沉淀 · 读一下目录');
    assert.deepEqual(note.tags, ['STAR-RIS', '耦合相移']);

    // 2. Immediately searchable via SQLite FTS5 & returns saved-note layer + context reader
    store.setMountedTopics(['swipt']);
    const searchRes = store.search({query: 'savnotexyz901'});
    assert.equal(searchRes.hits.length, 1);
    assert.equal(searchRes.hits[0].layer, 'saved-note');
    assert.equal(searchRes.hits[0].sourceId, note.id);
    assert.ok(searchRes.hits[0].citationLabel.includes('对话沉淀卡'));

    const ctx = store.getContext({sourceId: note.id, chunkId: searchRes.hits[0].chunkId});
    assert.equal(ctx.layer, 'saved-note');
    assert.ok(ctx.fullText.includes('savnotexyz901'));

    // 3. Available in getCompileSources and participates in multi-source synthesis compilation
    const sources = store.getCompileSources();
    assert.equal(sources.counts.savedNotes, 1);
    assert.equal(sources.savedNotes[0].id, note.id);

    const firstCardId = sources.builtinCards[0].id;
    const est = await store.estimateBatchCompilation({
      sources: [
        {kind: 'saved-note', id: note.id},
        {kind: 'builtin-card', id: firstCardId},
      ],
    });
    assert.equal(est.sources.length, 2);
    assert.equal(est.sources[0].kind, 'saved-note');

    const job = await store.startBatchSynthesisCompilation({
      sources: [
        {kind: 'saved-note', id: note.id},
        {kind: 'builtin-card', id: firstCardId},
      ],
      targetTopicId: 'swipt',
      sampleTitle: '对话沉淀融合汇总样本',
      confirm: true,
    });
    let finalJob = job;
    for (let i = 0; i < 40 && finalJob.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 30));
      finalJob = store.getCompileJob(job.id);
    }
    assert.equal(finalJob.status, 'completed');

    // 4. Persists across SQLite reopen
    store.close();
    const reopened = new KnowledgeStore(tmp.dir, runner);
    try {
      const ov = reopened.getOverview();
      assert.equal(ov.notes.length, 1);
      assert.equal(ov.notes[0].id, note.id);

      const hitAfter = reopened.search({query: 'savnotexyz901', topicIds: ['swipt']});
      assert.equal(hitAfter.hits.length, 1);

      // 5. Delete note cleans both knowledge_notes and FTS5 index
      reopened.deleteNote(note.id);
      assert.equal(reopened.getOverview().notes.length, 0);
      const afterDel = reopened.search({query: 'savnotexyz901', topicIds: ['swipt']});
      assert.equal(afterDel.hits.length, 0);
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    await new Promise<void>((r) => mockServer.close(() => r()));
    tmp.cleanup();
  }
});
