import {Router} from 'express';
import multer from 'multer';
import {join} from 'node:path';
import {FileWorkspace} from './files.ts';
import {EventHub} from './events.ts';
import {CommandTerminal} from './terminal.ts';
import {CodexTransport, CodexCodingAgent, type AgentResearchContextProvider} from './agent.ts';
import {
  directoryPlaces,
  browseDirectory,
  pickNativeDirectory,
  NativePickerBusyError,
  type NativePickRunner,
} from './directories.ts';
import type {CodexAdapter} from './model.ts';
import {WorkbenchCodex, storageBusy} from './codex-storage.ts';
import {ModelSettingsStore} from './llm-settings.ts';
import {LocalResearchDb} from './local-db.ts';
import {AcronymService} from './acronyms.ts';
import {KnowledgeStore, createKnowledgeModelRunner} from './knowledge.ts';
import {SkillStore, type SkillLang} from './skills.ts';
import {LOAD_SKILL_TOOLS} from './skill-loader.ts';
import {SymbolsService} from './symbols.ts';
import {RebuttalService} from './rebuttal.ts';
import {exportDocument, probePdfEngines, type ExportFormat} from './doc-export.ts';
import {
  LiteratureSettingsStore,
  searchLiterature,
  searchCrossref,
  lookupSemanticScholarByDoi,
  toBibtex,
  ieeeJournalAbbrev,
  type LiteratureItem,
  type LiteratureSource,
} from './literature.ts';

export type CreateIdeOptions = {
  researchDataDir?: string;
  sharedBuiltinBookDir?: string;
};

export function createIde(
  data: string,
  defaultRoot: string,
  polishModel?: CodexAdapter,
  modelSettings?: ModelSettingsStore,
  nativePicker: NativePickRunner = pickNativeDirectory,
  options?: CreateIdeOptions,
) {
  const files = new FileWorkspace(data);
  const hub = new EventHub();
  const terminal = new CommandTerminal(files, hub);
  const settings = modelSettings || new ModelSettingsStore(data);
  const researchDataRoot = options?.researchDataDir || data;
  const db = new LocalResearchDb(researchDataRoot);
  const modelRunner = createKnowledgeModelRunner(settings, polishModel);

  const acronyms = new AcronymService(files);
  const knowledge = new KnowledgeStore(
    researchDataRoot,
    modelRunner,
    options?.sharedBuiltinBookDir,
    db,
  );
  const skills = new SkillStore(researchDataRoot, modelRunner, db);
  const symbols = new SymbolsService(files, db, researchDataRoot, modelRunner);
  const rebuttal = new RebuttalService(
    files,
    db,
    researchDataRoot,
    modelRunner,
    knowledge,
    skills,
    symbols,
  );

  const literatureSettings = new LiteratureSettingsStore(
    join(researchDataRoot, 'literature-settings.json'),
  );

  const researchContext: AgentResearchContextProvider = {
    buildTurnContext: (userText: string, projectId?: string) => {
      const kCtx = knowledge.buildAgentKnowledgeContext(userText);
      // Progressive disclosure: L1 catalogue always, L2 bodies only for forced-on skills
      // and (in automatic mode) skills whose triggers match this turn's task.
      const sCtx = skills.buildAgentSkillsPromptBlock(userText, {
        conversationKey: projectId || 'default',
      });
      const symCtx = symbols.buildAgentSymbolsPromptBlock(projectId);
      // Surface the per-turn token cost so the UI can show exactly what was loaded.
      hub.emit({
        type: 'skill-context',
        projectId,
        mode: sCtx.mode,
        l1Tokens: sCtx.l1Tokens,
        totalTokens: sCtx.totalTokens,
        loaded: sCtx.loaded,
        skipped: sCtx.skipped,
        query: String(userText || '').slice(0, 120),
      });
      return {
        knowledgeBlock: kCtx.promptBlock,
        skillsBlock: sCtx.promptBlock,
        symbolsBlock: symCtx.promptBlock,
        mountedTopics: kCtx.mountedTopics,
        knowledgeHitCount: kCtx.hits.length,
        enabledSkills: sCtx.enabledSkills.map((s) => ({id: s.id, name: s.name})),
        injectedSymbolCount: symCtx.symbolCount,
      };
    },
  };

  const transport = polishModel?.transport ?? new WorkbenchCodex(
    data, defaultRoot, home => new CodexTransport(defaultRoot, home),
  );
  if (transport instanceof WorkbenchCodex) transport.projects = () => files.projects.map(p => p.root);
  const agent = new CodexCodingAgent(
    files,
    hub,
    transport,
    () => process.env.OPENAI_API_KEY,
    settings,
    researchContext,
  );

  const uploadDoc = multer({
    storage: multer.memoryStorage(),
    limits: {fileSize: 25 * 1024 * 1024, files: 1},
  });
  const uploadBatchDocs = multer({
    storage: multer.memoryStorage(),
    limits: {fileSize: 25 * 1024 * 1024, files: 20},
  });
  const uploadSkill = multer({
    storage: multer.memoryStorage(),
    limits: {fileSize: 2 * 1024 * 1024, files: 1},
  });

  const router = Router();
  router.use(['/status', '/login', '/settings/model'], (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const sendError = (res: any, e: unknown, fallbackStatus = 400) => {
    const err = e as any;
    const status = typeof err?.status === 'number' ? err.status : fallbackStatus;
    res.status(status).json({
      error: err?.message || '请求处理失败。',
      code: err?.code,
    });
  };

  // --- Projects & Directories ---
  router.get('/projects', (_req, res) => res.json({projects: files.projects, defaultRoot}));
  router.post('/projects', (req, res) => {
    if (transport instanceof WorkbenchCodex) transport.assertProject(req.body.root);
    res.json(files.add(req.body.root));
  });
  router.delete('/projects/:id', (req, res) => {
    const id = String(req.params.id || '');
    const removed = files.remove(id);
    if (!removed) return res.status(404).json({error: '项目不存在。'});
    agent.removeProject(id);
    terminal.removeProject(id);
    res.json({ok: true, removed, projects: files.projects});
  });

  router.post('/directories/pick-native', async (req, res) => {
    try {
      const result = await nativePicker({
        initialPath: typeof req.body?.initialPath === 'string' ? req.body.initialPath : undefined,
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
      });
      res.json(result);
    } catch (e) {
      if (e instanceof NativePickerBusyError) {
        return res.status(409).json({error: e.message, busy: true});
      }
      return res.status(400).json({error: (e as Error).message});
    }
  });

  // --- Model Settings & Status ---
  router.get('/model-config', (_req, res) => res.json(agent.apiConfiguration()));
  const checkStorage = (scope: unknown) => {
    if (scope !== undefined && scope !== transport.storage) throw Error('存储选择已变化，请刷新后重试。');
  };
  router.post('/login/api', async (req, res) => {
    checkStorage(req.body?.storage);
    res.json(await agent.loginApi());
  });
  router.get('/settings/model', (_req, res) => res.json(settings.getPublic()));
  router.put('/settings/model', async (req, res) => {
    const updated = settings.update(req.body || {});
    const status = await agent.status();
    res.json({settings: updated, status});
  });
  router.post('/settings/model/test', async (req, res) => {
    const targetMode = req.body?.mode || settings.getInternal().mode;
    if (targetMode === 'codex') {
      const started = Date.now();
      const st = await agent.codexStatus();
      const latencyMs = Date.now() - started;
      res.json({
        ok: st.available && st.loggedIn,
        mode: 'codex',
        latencyMs,
        message: `${st.mode} · ${st.message}`,
        status: st,
      });
      return;
    }
    const result = await settings.testOpenAiCompatible(req.body || {});
    res.json({...result, mode: 'openai-compatible'});
  });

  // --- File Tree & Editor ---
  router.get('/places', async (_req, res) => res.json(await directoryPlaces()));
  router.get('/browse', async (req, res) =>
    res.json(
      await browseDirectory(
        String(req.query.path || defaultRoot),
        String(req.query.q || ''),
        Number(req.query.offset || 0),
        Number(req.query.limit || 100),
      ),
    ),
  );
  router.get('/tree', (req, res) =>
    res.json(files.tree(String(req.query.projectId), String(req.query.path || ''))),
  );
  router.get('/file', (req, res) =>
    res.json(files.read(String(req.query.projectId), String(req.query.path))),
  );
  router.post('/file/preview', (req, res) =>
    res.json(files.propose(req.body.projectId, req.body.path, req.body.content, req.body.version)),
  );
  router.post('/file/apply', (req, res) => {
    const r = files.apply(req.body.id, req.body.confirm === true);
    hub.emit({type: 'file-saved', projectId: req.body.projectId, path: r.path});
    res.json(r);
  });

  // --- SSE Events, Sessions, Approvals & Terminal ---
  router.get('/events', (req, res) =>
    hub.connect(
      res,
      req.query.projectId ? String(req.query.projectId) : undefined,
      Number(req.headers['last-event-id'] || req.query.after || 0),
      req,
    ),
  );
  router.get('/sessions', (req, res) =>
    res.json(agent.sessions.filter((s) => s.projectId === String(req.query.projectId))),
  );
  router.post('/sessions', (req, res) =>
    res.json(agent.create(req.body.projectId, req.body.permission || 'workspace-write')),
  );
  router.delete('/sessions/:id', (req, res) => {
    const {projectId} = req.query;
    if (typeof projectId !== 'string' || !projectId.trim()) {
      return res.status(400).json({error: '请选择对话所属的项目。'});
    }
    try {
      agent.deleteSession(projectId, req.params.id);
      res.json({ok: true});
    } catch (e) {
      sendError(res, e);
    }
  });
  router.put('/sessions/:id/permission', (req, res) =>
    res.json(agent.setPermission(String(req.params.id), req.body.permission)),
  );
  router.get('/sessions/:id', (req, res) =>
    res.json({
      ...agent.session(String(req.params.id)),
      approvals: [...agent.approvals.values()]
        .filter((a) => a.sessionId === req.params.id)
        .map(({requestId, method, ...a}) => a),
    }),
  );
  router.post('/sessions/:id/run', async (req, res) => {
    await agent.run(String(req.params.id), req.body.text);
    res.json({ok: true});
  });
  router.post('/sessions/:id/cancel', async (req, res) => {
    await agent.cancel(String(req.params.id));
    res.json({ok: true});
  });
  router.post('/approvals/:id', (req, res) => {
    agent.approve(String(req.params.id), req.body.decision);
    res.json({ok: true});
  });
  router.get('/status', async (req, res) =>
    res.json(await agent.status(req.query.codex === '1' || agent.account.pending)),
  );
  router.post('/login', async (req, res) => {
    checkStorage(req.body?.storage);
    const type = req.body?.type ?? 'chatgpt';
    if (type !== 'chatgpt' && type !== 'chatgptDeviceCode') throw Error('不支持此授权方式。');
    res.json(await agent.login(type));
  });
  router.post('/login/cancel', (req, res) => {
    res.json({canceled: agent.account.cancel(req.body?.id)});
  });
  router.post('/login/storage/dismiss', (req, res) => {
    if (req.body?.storage !== transport.storage || !agent.account.dismissStorageFailure(req.body?.id)) {
      return res.status(409).json({error: '存储状态已变化，请核实当前提示后重试。'});
    }
    res.json({storage: transport.storage});
  });
  router.post('/login/storage', async (req, res) => {
    try {
      const scope = req.body?.storage;
      if (scope !== 'system' && scope !== 'private') throw Error('无效的存储选择。');
      if (req.body?.from !== transport.storage) throw Error('存储选择已变化，请刷新后重试。');
      if (scope === transport.storage) throw Error('请选择另一存储。');
      if (polishModel?.busy) throw Error(storageBusy);
      await agent.selectStorage(scope);
      res.json({storage: transport.storage});
    } catch (e) {
      const storage = transport.storage;
      const current = storage === 'private' ? '工作台独立存储' : '本机原有存储';
      const error = '切换失败，当前仍使用' + current + '。' + (e as Error).message;
      const target = req.body?.storage;
      if (req.body?.from === storage && (target === 'system' || target === 'private') && target !== storage) {
        agent.account.storageFailed(error);
        return res.status(400).json({storage, error, code: 'storage_switch_failed'});
      }
      res.status(400).json({storage, error});
    }
  });
  router.get('/terminal', (req, res) => res.json(terminal.list(String(req.query.projectId))));
  router.post('/terminal', (req, res) =>
    res.json(terminal.start(req.body.projectId, req.body.command)),
  );
  router.post('/terminal/:id/cancel', (req, res) =>
    res.json(terminal.cancel(String(req.params.id))),
  );

  // --- 1. TeX Acronym Scanner & Diff Fix ---
  router.post('/acronyms/scan', (req, res) => {
    try {
      const report = acronyms.scanProject(
        String(req.body?.projectId || ''),
        req.body?.mainTex ? String(req.body.mainTex) : undefined,
      );
      res.json(report);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/acronyms/preview-fix', (req, res) => {
    try {
      const preview = acronyms.previewFix({
        projectId: String(req.body?.projectId || ''),
        fileVersions: req.body?.fileVersions || {},
        fixes: Array.isArray(req.body?.fixes) ? req.body.fixes : [],
      });
      res.json(preview);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/acronyms/apply-fix', (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const result = acronyms.applyFix({
        projectId,
        proposalId: String(req.body?.proposalId || ''),
        confirm: req.body?.confirm === true,
        selectedIssueIds: Array.isArray(req.body?.selectedIssueIds)
          ? req.body.selectedIssueIds.map(String)
          : undefined,
      });
      for (const f of result.updatedFiles) {
        hub.emit({type: 'file-saved', projectId, path: f.file, source: 'acronyms'});
      }
      res.json(result);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/acronyms/revert', (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const result = acronyms.revertSnapshot({
        projectId,
        snapshotId: String(req.body?.snapshotId || ''),
        confirm: req.body?.confirm === true,
      });
      for (const f of result.revertedFiles) {
        hub.emit({type: 'file-saved', projectId, path: f.file, source: 'acronyms'});
      }
      res.json(result);
    } catch (e) {
      sendError(res, e);
    }
  });

  // --- 2. Cell-Free Monograph Knowledge Base & Subtopics ---
  router.get('/knowledge/overview', (_req, res) => {
    res.json(knowledge.getOverview());
  });

  router.get('/knowledge/compile-sources', (_req, res) => {
    res.json(knowledge.getCompileSources());
  });

  router.put('/knowledge/mounted', (req, res) => {
    try {
      const topicIds = Array.isArray(req.body?.topicIds) ? req.body.topicIds : [];
      const mountedTopicIds = knowledge.setMountedTopics(topicIds);
      res.json({mountedTopicIds, overview: knowledge.getOverview()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/topics', (req, res) => {
    try {
      const topic = knowledge.createTopic({
        name: String(req.body?.name || ''),
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
      });
      res.json({topic, overview: knowledge.getOverview()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/knowledge/topics/:id', (req, res) => {
    try {
      knowledge.deleteTopic(String(req.params.id || ''));
      res.json({ok: true, overview: knowledge.getOverview()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/builtin/bootstrap', async (req, res) => {
    try {
      const idx = await knowledge.bootstrapBuiltinBook({
        forceRebuild: req.body?.forceRebuild === true,
      });
      res.json({
        ok: true,
        pageCount: idx.pageCount,
        chunkCount: idx.chunks.length,
        extractor: idx.extractor,
        builtAt: idx.builtAt,
        overview: knowledge.getOverview(),
      });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/search', (req, res) => {
    try {
      const result = knowledge.search({
        query: String(req.body?.query || ''),
        topicIds: Array.isArray(req.body?.topicIds) ? req.body.topicIds : undefined,
        limit: typeof req.body?.limit === 'number' ? req.body.limit : 12,
      });
      res.json(result);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.get('/knowledge/context', (req, res) => {
    try {
      const ctx = knowledge.getContext({
        sourceId: String(req.query.sourceId || ''),
        chunkId: req.query.chunkId ? String(req.query.chunkId) : undefined,
        page: req.query.page !== undefined ? Number(req.query.page) : undefined,
      });
      res.json(ctx);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/documents/import', uploadDoc.single('file'), async (req, res) => {
    try {
      let fileName = '';
      let buffer: Buffer;
      if (req.file) {
        // Handle UTF-8 filenames uploaded by browsers
        fileName = req.file.originalname || 'document.txt';
        buffer = req.file.buffer;
      } else if (typeof req.body?.content === 'string') {
        fileName = String(req.body?.fileName || 'note.md');
        buffer = Buffer.from(req.body.content, 'utf8');
      } else {
        throw Error('请上传 .pdf / .tex / .md / .txt 文件或提供文献正文内容。');
      }

      const doc = await knowledge.importDocument({
        fileName,
        buffer,
        topicId: req.body?.topicId ? String(req.body.topicId) : undefined,
        newTopicName: req.body?.newTopicName ? String(req.body.newTopicName) : undefined,
        title: req.body?.title ? String(req.body.title) : undefined,
      });
      res.json({
        document: {
          id: doc.id,
          topicId: doc.topicId,
          title: doc.title,
          fileName: doc.fileName,
          fileType: doc.fileType,
          charCount: doc.charCount,
          pageCount: doc.pageCount,
          rawChunkCount: doc.rawChunks.length,
        },
        overview: knowledge.getOverview(),
      });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/documents/import-batch', uploadBatchDocs.array('files', 20), async (req, res) => {
    try {
      const filesList = Array.isArray(req.files) ? req.files : [];
      if (filesList.length === 0) {
        throw Error('请至少选择 1 个 .pdf / .tex / .md / .txt 文件进行批量导入。');
      }

      let targetTopicId = req.body?.topicId ? String(req.body.topicId) : undefined;
      if (req.body?.newTopicName && String(req.body.newTopicName).trim()) {
        const created = knowledge.createTopic({name: String(req.body.newTopicName).trim()});
        targetTopicId = created.id;
      }

      const imported: Array<{
        id: string;
        topicId: string;
        title: string;
        fileName: string;
        fileType: string;
        charCount: number;
        pageCount?: number;
        rawChunkCount: number;
      }> = [];
      const failed: Array<{fileName: string; error: string}> = [];

      for (const f of filesList) {
        try {
          const doc = await knowledge.importDocument({
            fileName: f.originalname || 'document.txt',
            buffer: f.buffer,
            topicId: targetTopicId,
          });
          imported.push({
            id: doc.id,
            topicId: doc.topicId,
            title: doc.title,
            fileName: doc.fileName,
            fileType: doc.fileType,
            charCount: doc.charCount,
            pageCount: doc.pageCount,
            rawChunkCount: doc.rawChunks.length,
          });
        } catch (e) {
          failed.push({
            fileName: f.originalname || 'unknown',
            error: (e as Error).message || '导入失败',
          });
        }
      }

      if (imported.length === 0 && failed.length > 0) {
        throw Error(`批量导入失败：${failed.map((x) => `${x.fileName} (${x.error})`).join('；')}`);
      }

      res.json({
        documents: imported,
        failed,
        overview: knowledge.getOverview(),
      });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/knowledge/documents/:id', (req, res) => {
    try {
      knowledge.deleteDocument(String(req.params.id || ''));
      res.json({ok: true, overview: knowledge.getOverview()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/compile-batch/estimate', async (req, res) => {
    try {
      const sources = Array.isArray(req.body?.sources) ? req.body.sources : undefined;
      const docIds = Array.isArray(req.body?.docIds) ? req.body.docIds.map(String) : undefined;
      const documentIds = Array.isArray(req.body?.documentIds)
        ? req.body.documentIds.map(String)
        : undefined;
      const mode = typeof req.body?.mode === 'string' ? (req.body.mode as any) : undefined;
      const estimate = await knowledge.estimateBatchCompilation({
        sources,
        docIds,
        documentIds,
        mode,
      });
      res.json(estimate);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/compile-batch', async (req, res) => {
    try {
      const sources = Array.isArray(req.body?.sources) ? req.body.sources : undefined;
      const docIds = Array.isArray(req.body?.docIds) ? req.body.docIds.map(String) : undefined;
      const documentIds = Array.isArray(req.body?.documentIds)
        ? req.body.documentIds.map(String)
        : undefined;
      const job = await knowledge.startBatchSynthesisCompilation({
        sources,
        docIds,
        documentIds,
        targetTopicId: typeof req.body?.targetTopicId === 'string' ? req.body.targetTopicId : undefined,
        newTopicName: typeof req.body?.newTopicName === 'string' ? req.body.newTopicName : undefined,
        sampleTitle: typeof req.body?.sampleTitle === 'string' ? req.body.sampleTitle : undefined,
        mode: typeof req.body?.mode === 'string' ? (req.body.mode as any) : undefined,
        confirm: req.body?.confirm === true,
      });
      res.json(job);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/knowledge/syntheses/:id', (req, res) => {
    try {
      knowledge.deleteSynthesis(String(req.params.id || ''));
      res.json({ok: true, overview: knowledge.getOverview()});
    } catch (e) {
      sendError(res, e);
    }
  });

  // --- Saved Notes (AI Reply -> One-Click Knowledge Card, 0 Token) ---
  router.post('/knowledge/notes', (req, res) => {
    try {
      const note = knowledge.saveNote({
        title: String(req.body?.title || ''),
        content: String(req.body?.content || ''),
        topicId: typeof req.body?.topicId === 'string' ? req.body.topicId : undefined,
        newTopicName: typeof req.body?.newTopicName === 'string' ? req.body.newTopicName : undefined,
        tags: req.body?.tags,
        sessionId: typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined,
        sourceLabel: typeof req.body?.sourceLabel === 'string' ? req.body.sourceLabel : undefined,
      });
      res.json({note, overview: knowledge.getOverview()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/knowledge/notes/:id', (req, res) => {
    try {
      knowledge.deleteNote(String(req.params.id || ''));
      res.json({ok: true, overview: knowledge.getOverview()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.get('/knowledge/documents/:id/compile-estimate', async (req, res) => {
    try {
      const estimate = await knowledge.estimateCompilation(String(req.params.id || ''));
      res.json(estimate);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/documents/:id/compile', async (req, res) => {
    try {
      const job = await knowledge.startAiCompilation(String(req.params.id || ''), {
        confirm: req.body?.confirm === true,
      });
      res.json(job);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.get('/knowledge/compile-jobs/:jobId', (req, res) => {
    try {
      res.json(knowledge.getCompileJob(String(req.params.jobId || '')));
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/knowledge/compile-jobs/:jobId/cancel', (req, res) => {
    try {
      res.json(knowledge.cancelCompileJob(String(req.params.jobId || '')));
    } catch (e) {
      sendError(res, e);
    }
  });

  // --- 3. Research SKILLs (Bilingual, Immutable Original) ---
  router.get('/skills', (_req, res) => {
    res.json({
      skills: skills.list(),
      storageEngine: skills.storageEngine,
    });
  });

  // --- 3b. Progressive SKILL loading (L1 / L2 / L3).
  //     Registered before the generic /skills/:id routes, otherwise Express
  //     matches PUT /skills/loader as an update of a skill named "loader". ---
  router.get('/skills/loader', (req, res) => {
    const key = typeof req.query.projectId === 'string' ? req.query.projectId : 'default';
    res.json({
      settings: skills.getLoaderSettings(),
      catalogue: skills.catalogue(),
      lastLoad: skills.lastLoadRecord(key) ?? null,
      tools: LOAD_SKILL_TOOLS.map((t) => ({
        name: t.function.name,
        description: t.function.description,
      })),
    });
  });

  router.put('/skills/loader', (req, res) => {
    try {
      const settings = skills.updateLoaderSettings({
        mode: req.body?.mode,
        maxAutoSkills: req.body?.maxAutoSkills,
        promptLang: req.body?.promptLang,
      });
      res.json({settings, catalogue: skills.catalogue()});
    } catch (e) {
      sendError(res, e);
    }
  });

  /** Backs the load_skill tool, and the "预览本轮会注入什么" button in the UI. */
  router.post('/skills/load', (req, res) => {
    try {
      const key = typeof req.body?.projectId === 'string' ? req.body.projectId : 'default';
      res.json(skills.loadSkillBody(String(req.body?.name || ''), key));
    } catch (e) {
      sendError(res, e, 404);
    }
  });

  router.post('/skills/load-reference', (req, res) => {
    try {
      const key = typeof req.body?.projectId === 'string' ? req.body.projectId : 'default';
      res.json(skills.loadSkillReference(String(req.body?.referenceId || ''), key));
    } catch (e) {
      sendError(res, e, 404);
    }
  });

  /** Dry run of the matcher: what would this task load, and at what token cost. */
  router.post('/skills/preview', (req, res) => {
    try {
      const query = String(req.body?.query || '');
      const preview = skills.buildAgentSkillsPromptBlock(query, {
        conversationKey: `preview:${Date.now()}`,
        mode: req.body?.mode,
        alreadyLoaded: [],
      });
      res.json({
        mode: preview.mode,
        l1: preview.l1,
        l1Tokens: preview.l1Tokens,
        loaded: preview.loaded,
        skipped: preview.skipped,
        totalTokens: preview.totalTokens,
      });
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/skills', uploadSkill.single('file'), (req, res) => {
    try {
      const content = req.file
        ? req.file.buffer.toString('utf8')
        : typeof req.body?.content === 'string'
          ? req.body.content
          : '';
      const fileName = req.file?.originalname || req.body?.fileName;
      const skill = skills.create({
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
        category: typeof req.body?.category === 'string' ? req.body.category : undefined,
        tags: req.body?.tags,
        content,
        fileName: typeof fileName === 'string' ? fileName : undefined,
        enabled:
          req.body?.enabled !== undefined
            ? req.body.enabled === true || req.body.enabled === 'true'
            : true,
      });
      res.json({skill, skills: skills.list()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.put('/skills/:id', (req, res) => {
    try {
      const skill = skills.update(String(req.params.id || ''), {
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
        category: typeof req.body?.category === 'string' ? req.body.category : undefined,
        tags: req.body?.tags,
        content: typeof req.body?.content === 'string' ? req.body.content : undefined,
      });
      res.json({skill, skills: skills.list()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/skills/:id/duplicate', (req, res) => {
    try {
      const skill = skills.duplicate(String(req.params.id || ''), {
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
      });
      res.json({skill, skills: skills.list()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.put('/skills/:id/enabled', (req, res) => {
    try {
      const skill = skills.setEnabled(String(req.params.id || ''), req.body?.enabled === true);
      res.json({skill, skills: skills.list()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/skills/:id', (req, res) => {
    try {
      skills.delete(String(req.params.id || ''));
      res.json({ok: true, skills: skills.list()});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.get('/skills/:id/translate-estimate', async (req, res) => {
    try {
      const targetLang = (req.query.targetLang === 'en' ? 'en' : 'zh') as SkillLang;
      const estimate = await skills.estimateTranslation(String(req.params.id || ''), targetLang);
      res.json(estimate);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/skills/:id/translate', async (req, res) => {
    try {
      const targetLang = String(req.body?.targetLang || '') as SkillLang;
      const skill = await skills.translate(String(req.params.id || ''), targetLang, {
        confirm: req.body?.confirm === true,
        force: req.body?.force === true,
      });
      res.json({skill, skills: skills.list()});
    } catch (e) {
      sendError(res, e);
    }
  });

  // --- 4. Project Global Math Symbol Table & Conflict/Unit Audit ---
  router.get('/symbols', (req, res) => {
    try {
      res.json(symbols.getProjectSymbols(String(req.query.projectId || '')));
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/symbols/scan', (req, res) => {
    try {
      res.json(
        symbols.scanProject(
          String(req.body?.projectId || ''),
          req.body?.mainTex ? String(req.body.mainTex) : undefined,
        ),
      );
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/symbols/translate', async (req, res) => {
    try {
      res.json(await symbols.translateMissing(
        String(req.body?.projectId || ''), req.body?.confirm === true, String(req.body?.version || ''),
      ));
    } catch (e) {
      sendError(res, e);
    }
  });

  router.put('/symbols/item', (req, res) => {
    try {
      res.json(
        symbols.upsertSymbolItem(String(req.body?.projectId || ''), {
          id: typeof req.body?.id === 'string' ? req.body.id : undefined,
          symbol: String(req.body?.symbol || ''),
          meaning: String(req.body?.meaning || ''),
          meaningZh: typeof req.body?.meaningZh === 'string' ? req.body.meaningZh : undefined,
          dimension: typeof req.body?.dimension === 'string' ? req.body.dimension : undefined,
          category: typeof req.body?.category === 'string' ? (req.body.category as any) : undefined,
          confirmed: typeof req.body?.confirmed === 'boolean' ? req.body.confirmed : undefined,
        }),
      );
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/symbols/item/:id', (req, res) => {
    try {
      res.json(
        symbols.deleteSymbolItem(
          String(req.query.projectId || req.body?.projectId || ''),
          String(req.params.id || ''),
        ),
      );
    } catch (e) {
      sendError(res, e);
    }
  });

  router.put('/symbols/inject', (req, res) => {
    try {
      res.json(
        symbols.setInjectIntoAgent(
          String(req.body?.projectId || ''),
          req.body?.injectIntoAgent === true,
        ),
      );
    } catch (e) {
      sendError(res, e);
    }
  });

  // --- 5. IEEE Reviewer Rebuttal / Response Letter Workflow ---
  router.get('/rebuttal/rounds', (req, res) => {
    try {
      const rounds = rebuttal.listRounds(String(req.query.projectId || ''));
      res.json({rounds});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/rebuttal/rounds', (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const round = rebuttal.createRound({
        projectId,
        title: String(req.body?.title || ''),
        journalName: typeof req.body?.journalName === 'string' ? req.body.journalName : undefined,
        manuscriptId: typeof req.body?.manuscriptId === 'string' ? req.body.manuscriptId : undefined,
      });
      res.json({round, rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/rebuttal/rounds/:id', (req, res) => {
    try {
      const projectId = String(req.query.projectId || req.body?.projectId || '');
      rebuttal.deleteRound(projectId, String(req.params.id || ''));
      res.json({ok: true, rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/rebuttal/rounds/:id/regroup', (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const roundId = req.params.id;
      if (req.body?.confirm !== true) {
        res.json(rebuttal.previewRegroup(projectId, roundId));
        return;
      }
      rebuttal.applyRegroup(projectId, roundId, req.body.version, req.body.edits);
      res.json({rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/rebuttal/parse', (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const result = rebuttal.parseIntoRound({
        projectId,
        roundId: typeof req.body?.roundId === 'string' ? req.body.roundId : undefined,
        roundTitle: typeof req.body?.roundTitle === 'string' ? req.body.roundTitle : undefined,
        journalName: typeof req.body?.journalName === 'string' ? req.body.journalName : undefined,
        manuscriptId: typeof req.body?.manuscriptId === 'string' ? req.body.manuscriptId : undefined,
        rawText: String(req.body?.rawText || ''),
        autoLocate: req.body?.autoLocate !== false,
      });
      res.json({...result, rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/rebuttal/items', (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const item = rebuttal.addItem({
        projectId,
        roundId: String(req.body?.roundId || ''),
        reviewerLabel: typeof req.body?.reviewerLabel === 'string' ? req.body.reviewerLabel : undefined,
        commentIndex: typeof req.body?.commentIndex === 'string' ? req.body.commentIndex : undefined,
        originalComment: String(req.body?.originalComment || ''),
        manuscriptLocation:
          typeof req.body?.manuscriptLocation === 'string' ? req.body.manuscriptLocation : undefined,
      });
      res.json({item, rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.put('/rebuttal/items/:id', (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const item = rebuttal.updateItem(projectId, String(req.params.id || ''), {
        reviewerLabel: typeof req.body?.reviewerLabel === 'string' ? req.body.reviewerLabel : undefined,
        commentIndex: typeof req.body?.commentIndex === 'string' ? req.body.commentIndex : undefined,
        originalComment:
          typeof req.body?.originalComment === 'string' ? req.body.originalComment : undefined,
        status: typeof req.body?.status === 'string' ? (req.body.status as any) : undefined,
        manuscriptLocation:
          typeof req.body?.manuscriptLocation === 'string' ? req.body.manuscriptLocation : undefined,
        revisionSummary:
          typeof req.body?.revisionSummary === 'string' ? req.body.revisionSummary : undefined,
        responseDraft:
          typeof req.body?.responseDraft === 'string' ? req.body.responseDraft : undefined,
      });
      res.json({item, rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.delete('/rebuttal/items/:id', (req, res) => {
    try {
      const projectId = String(req.query.projectId || req.body?.projectId || '');
      rebuttal.deleteItem(projectId, String(req.params.id || ''));
      res.json({ok: true, rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/rebuttal/items/:id/locate', (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const item = rebuttal.locateItemInManuscript(projectId, String(req.params.id || ''));
      res.json({item, rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.get('/rebuttal/items/:id/draft-estimate', async (req, res) => {
    try {
      const projectId = String(req.query.projectId || '');
      const userGuidance =
        typeof req.query.userGuidance === 'string' ? req.query.userGuidance : undefined;
      const estimate = await rebuttal.estimateItemDraft(
        projectId,
        String(req.params.id || ''),
        userGuidance,
      );
      res.json(estimate);
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/rebuttal/items/:id/draft', async (req, res) => {
    try {
      const projectId = String(req.body?.projectId || '');
      const item = await rebuttal.draftItemResponse(projectId, String(req.params.id || ''), {
        confirm: req.body?.confirm === true,
        userGuidance: typeof req.body?.userGuidance === 'string' ? req.body.userGuidance : undefined,
      });
      res.json({item, rounds: rebuttal.listRounds(projectId)});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/rebuttal/items/:id/draft-cancel', (req, res) => {
    try {
      res.json(rebuttal.cancelItemDraft(String(req.params.id || '')));
    } catch (e) {
      sendError(res, e);
    }
  });

  router.get('/rebuttal/rounds/:id/export', (req, res) => {
    try {
      const projectId = String(req.query.projectId || '');
      const format = req.query.format === 'md' ? 'md' : 'tex';
      const exported = rebuttal.exportRound(projectId, String(req.params.id || ''), format);
      if (req.query.download === '1') {
        res.setHeader('Content-Type', exported.mimeType);
        res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
        res.send(exported.content);
        return;
      }
      res.json(exported);
    } catch (e) {
      sendError(res, e);
    }
  });

  // --- 9. Document export (md / html / docx / pdf) ---
  router.get('/export/engines', async (_req, res) => {
    try {
      res.json(await probePdfEngines());
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/export', async (req, res) => {
    try {
      const format = String(req.body?.format || 'md') as ExportFormat;
      if (!['md', 'html', 'docx', 'pdf'].includes(format)) {
        throw Error('仅支持导出 md / html / docx / pdf。');
      }
      const result = await exportDocument({
        title: String(req.body?.title || ''),
        markdown: String(req.body?.markdown ?? ''),
        subtitle: typeof req.body?.subtitle === 'string' ? req.body.subtitle : undefined,
        format,
        mathMode: req.body?.mathMode === 'code' ? 'code' : 'image',
      });
      res.json(result);
    } catch (e) {
      sendError(res, e);
    }
  });

  // --- 10. Scholarly literature search (opt-in, no API key, 0 model tokens) ---
  router.get('/literature/settings', (_req, res) => {
    res.json({settings: literatureSettings.get()});
  });

  router.put('/literature/settings', (req, res) => {
    try {
      const settings = literatureSettings.update({
        enabled: req.body?.enabled === true,
        sources: Array.isArray(req.body?.sources) ? req.body.sources : undefined,
        timeoutMs: req.body?.timeoutMs,
      });
      res.json({settings});
    } catch (e) {
      sendError(res, e);
    }
  });

  router.post('/literature/search', async (req, res) => {
    try {
      literatureSettings.assertEnabled();
      const current = literatureSettings.get();
      // Only a query the user typed or selected may leave the machine. The request body
      // carries nothing else, and the server never pulls file or manuscript text in here.
      const query = String(req.body?.query || '').trim();
      if (!query) throw Error('检索词不能为空。');
      const requested: LiteratureSource[] | undefined = Array.isArray(req.body?.sources)
        ? req.body.sources.filter((s: unknown) => current.sources.includes(s as LiteratureSource))
        : undefined;
      const result = await searchLiterature(query, {
        limit: Number.isFinite(req.body?.limit) ? Math.min(30, Math.max(1, req.body.limit)) : 12,
        timeoutMs: current.timeoutMs,
        sources: requested && requested.length > 0 ? requested : current.sources,
      });
      res.json(result);
    } catch (e) {
      sendError(res, e);
    }
  });

  /** Verify / complete an entry against Crossref, then enrich citations from S2 by DOI. */
  router.post('/literature/resolve', async (req, res) => {
    try {
      literatureSettings.assertEnabled();
      const current = literatureSettings.get();
      const doi = typeof req.body?.doi === 'string' ? req.body.doi.trim() : '';
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      if (!doi && !title) throw Error('请提供 DOI 或标题。');
      const cr = await searchCrossref(title, {
        doi: doi || undefined,
        limit: 1,
        timeoutMs: current.timeoutMs,
      });
      const item = cr.items[0];
      let citations: number | undefined;
      let s2Status = null as unknown;
      if (item?.doi && current.sources.includes('semanticscholar')) {
        const s2 = await lookupSemanticScholarByDoi(item.doi, {timeoutMs: current.timeoutMs});
        citations = s2.item?.citationCount;
        s2Status = s2.status;
      }
      res.json({
        item: item ? {...item, citationCount: citations ?? item.citationCount} : null,
        crossref: cr.status,
        semanticScholar: s2Status,
      });
    } catch (e) {
      sendError(res, e);
    }
  });

  /** Pure formatting — runs offline and costs nothing. */
  router.post('/literature/bibtex', (req, res) => {
    try {
      const raw = req.body?.item;
      if (!raw || typeof raw !== 'object') throw Error('缺少文献条目。');
      const bibtex = toBibtex(raw as LiteratureItem, {
        abbreviateJournal: req.body?.abbreviateJournal !== false,
        key: typeof req.body?.key === 'string' ? req.body.key : undefined,
      });
      res.json({
        bibtex,
        abbreviatedVenue: raw.venue ? ieeeJournalAbbrev(String(raw.venue)) : undefined,
      });
    } catch (e) {
      sendError(res, e);
    }
  });

  return {
    router,
    files,
    hub,
    terminal,
    agent,
    acronyms,
    knowledge,
    skills,
    symbols,
    rebuttal,
    literatureSettings,
    researchContext,
    db,
    close: () => {
      terminal.close();
      agent.close();
      rebuttal.close();
      knowledge.close();
      skills.close();
      db.close();
      hub.close();
    },
  };
}
