import {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  FilePlus2,
  FileText,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

export type SynthesisMode = 'comparative-synthesis' | 'method-benchmark' | 'survey-brief';

export type SynthesisCard = {
  id: string;
  category: string;
  title: string;
  content: string;
  sourceRefs?: string;
};

export type SynthesisSample = {
  id: string;
  topicId: string;
  title: string;
  mode: SynthesisMode;
  sourceDocIds: string[];
  sourceDocTitles: string[];
  cards: SynthesisCard[];
  createdAt: string;
  model: string;
  totalInputChars: number;
  estimatedTokens: number;
};

export type KnowledgeOverview = {
  storageEngine: 'sqlite' | 'json-fallback';
  ftsEnabled: boolean;
  builtinBook: {
    meta: {
      id: string;
      title: string;
      authors: string;
      year: number;
      publication: string;
      doi: string;
      githubUrl: string;
      licenseNote: string;
    };
    pdfExists: boolean;
    indexed: boolean;
    pageCount: number;
    chunkCount: number;
    builtAt?: string;
    extractor?: string;
  };
  topics: Array<{
    id: string;
    name: string;
    shortName: string;
    description: string;
    builtin: boolean;
    mounted: boolean;
    indexedDocumentCount: number;
    indexedChunkCount: number;
    compiledCardCount: number;
    synthesisCount?: number;
    builtinCardCount: number;
    bookReady?: boolean;
    recommendedSources: Array<{
      id: string;
      title: string;
      authorsOrVenue: string;
      year?: number;
      note: string;
      searchUrl: string;
      scholarUrl?: string;
      arxivUrl?: string;
      status: 'not-imported';
    }>;
  }>;
  mountedTopicIds: string[];
  builtinCards: Array<{
    id: string;
    topicId: string;
    title: string;
    category: string;
    content: string;
    sourceLabel: string;
  }>;
  documents: Array<{
    id: string;
    topicId: string;
    title: string;
    fileName: string;
    fileType: 'pdf' | 'tex' | 'md' | 'txt';
    importedAt: string;
    charCount: number;
    pageCount?: number;
    extractor: string;
    rawChunkCount: number;
    compiledCardCount: number;
    compiledAt?: string;
    compiledModel?: string;
    compiledCards: Array<{
      id: string;
      category: string;
      title: string;
      content: string;
      sourcePages?: string;
    }>;
  }>;
  syntheses?: SynthesisSample[];
  activeJobs: CompileJob[];
};

type CompileJob = {
  id: string;
  kind?: 'single' | 'batch';
  docId: string;
  docIds?: string[];
  docTitle: string;
  targetTopicId?: string;
  synthesisId?: string;
  status: 'running' | 'completed' | 'failed' | 'canceled';
  progress: number;
  stage: string;
  estimatedChars: number;
  estimatedTokens: number;
  cardsCreated: number;
  error?: string;
};

type SearchHit = {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  topicId: string;
  topicName: string;
  layer: 'builtin-book' | 'builtin-card' | 'raw-text' | 'compiled-card' | 'compiled-synthesis';
  chapter?: string;
  section?: string;
  pdfPage?: number;
  printedPage?: number;
  lineStart?: number;
  lineEnd?: number;
  cardCategory?: string;
  citationLabel: string;
  snippet: string;
  score: number;
};

type CompileEstimate = {
  docId: string;
  title: string;
  charCount: number;
  compileInputChars: number;
  estimatedTokens: number;
  chunkCount: number;
  modelReady: boolean;
  modelLabel: string;
  modelMessage: string;
  warningText: string;
};

type BatchCompileEstimate = {
  docs: Array<{
    docId: string;
    title: string;
    fileName: string;
    charCount: number;
    excerptChars: number;
    pageCount?: number;
  }>;
  mode: SynthesisMode;
  totalRawChars: number;
  totalInputChars: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedTotalTokens: number;
  modelReady: boolean;
  modelLabel: string;
  modelMessage: string;
  warningText: string;
};

async function ideReq<T = any>(path: string, body?: unknown, method?: string): Promise<T> {
  const isForm = body instanceof FormData;
  const r = await fetch('/api/ide' + path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: isForm ? undefined : {'Content-Type': 'application/json'},
    body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}

function layerBadge(layer: SearchHit['layer']): {label: string; cls: string} {
  switch (layer) {
    case 'builtin-book':
      return {label: '专著原文', cls: 'layer-book'};
    case 'builtin-card':
      return {label: '内置领域导览卡', cls: 'layer-card'};
    case 'compiled-synthesis':
      return {label: '多文献汇总样本', cls: 'layer-synthesis'};
    case 'compiled-card':
      return {label: 'AI 知识卡', cls: 'layer-compiled'};
    case 'raw-text':
    default:
      return {label: '论文原文', cls: 'layer-raw'};
  }
}

function synthesisModeLabel(mode: SynthesisMode): string {
  switch (mode) {
    case 'method-benchmark':
      return '优化方法与基线对照';
    case 'survey-brief':
      return '领域综述与研究空白';
    case 'comparative-synthesis':
    default:
      return '多文献综合对比样本';
  }
}

export default function KnowledgePanel({
  overview,
  onOverviewChange,
  onOpenModelSettings,
  onNotify,
}: {
  overview: KnowledgeOverview | null;
  onOverviewChange: (next: KnowledgeOverview) => void;
  onOpenModelSettings: () => void;
  onNotify: (msg: string) => void;
}) {
  const [subtab, setSubtab] = useState<'search' | 'library'>('search');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [noMatchMsg, setNoMatchMsg] = useState('');
  const [hasSearched, setHasSearched] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [error, setError] = useState('');

  // Context reader modal
  const [readerCtx, setReaderCtx] = useState<{
    sourceTitle: string;
    chapter?: string;
    section?: string;
    pdfPage?: number;
    printedPage?: number;
    fullText: string;
    attribution?: string;
  } | null>(null);

  // Create custom topic
  const [showNewTopic, setShowNewTopic] = useState(false);
  const [newTopicName, setNewTopicName] = useState('');
  const [newTopicDesc, setNewTopicDesc] = useState('');

  // Batch / Single Import paper form
  const [importTopicId, setImportTopicId] = useState('swipt');
  const [importNewTopic, setImportNewTopic] = useState('');
  const [importTitle, setImportTitle] = useState('');
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Multi-document selection for batch synthesis compilation
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(new Set());
  const [batchEstimate, setBatchEstimate] = useState<BatchCompileEstimate | null>(null);
  const [batchTargetMode, setBatchTargetMode] = useState<'new' | 'existing'>('new');
  const [batchNewTopicName, setBatchNewTopicName] = useState('');
  const [batchTargetTopicId, setBatchTargetTopicId] = useState('swipt');
  const [batchSampleTitle, setBatchSampleTitle] = useState('');
  const [batchSynthesisMode, setBatchSynthesisMode] =
    useState<SynthesisMode>('comparative-synthesis');
  const [estimatingBatch, setEstimatingBatch] = useState(false);
  const [startingBatch, setStartingBatch] = useState(false);

  // Single-doc compile confirmation modal & active job polling
  const [compileEstimate, setCompileEstimate] = useState<CompileEstimate | null>(null);
  const [startingCompile, setStartingCompile] = useState(false);
  const [pollingJobId, setPollingJobId] = useState<string | null>(null);
  const [liveJob, setLiveJob] = useState<CompileJob | null>(null);
  const [expandedDocCards, setExpandedDocCards] = useState<string | null>(null);
  const [expandedSynthesisId, setExpandedSynthesisId] = useState<string | null>(null);

  const refreshOverview = async () => {
    const data = await ideReq<KnowledgeOverview>('/knowledge/overview');
    onOverviewChange(data);
    return data;
  };

  useEffect(() => {
    if (!overview) {
      void refreshOverview().catch((e) => setError((e as Error).message));
    }
  }, []);

  // Keep selectedDocIds clean if documents are deleted
  useEffect(() => {
    if (!overview) return;
    const valid = new Set(overview.documents.map((d) => d.id));
    setSelectedDocIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [overview?.documents]);

  useEffect(() => {
    if (!pollingJobId) return;
    let disposed = false;
    const timer = window.setInterval(async () => {
      try {
        const job = await ideReq<CompileJob>(`/knowledge/compile-jobs/${pollingJobId}`);
        if (disposed) return;
        setLiveJob(job);
        if (job.status !== 'running') {
          setPollingJobId(null);
          await refreshOverview();
          if (job.status === 'completed') {
            if (job.kind === 'batch' && job.synthesisId) {
              onNotify(
                `多文献汇总编译完成：已生成新知识库样本「${job.docTitle}」（${job.cardsCreated} 张对比卡片）并写入 FTS5 索引。`,
              );
              setExpandedSynthesisId(job.synthesisId);
            } else {
              onNotify(
                `AI 编译完成：已为「${job.docTitle}」生成 ${job.cardsCreated} 张结构化知识卡。`,
              );
              setExpandedDocCards(job.docId);
            }
          } else if (job.status === 'canceled') {
            onNotify(`已取消「${job.docTitle}」的 AI 编译任务。`);
          }
        }
      } catch {
        if (!disposed) setPollingJobId(null);
      }
    }, 550);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [pollingJobId]);

  const toggleMountTopic = async (topicId: string) => {
    if (!overview) return;
    setError('');
    const current = new Set(overview.mountedTopicIds);
    if (current.has(topicId)) current.delete(topicId);
    else current.add(topicId);
    try {
      const res = await ideReq<{mountedTopicIds: string[]; overview: KnowledgeOverview}>(
        '/knowledge/mounted',
        {topicIds: [...current]},
        'PUT',
      );
      onOverviewChange(res.overview);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleBootstrapBook = async (forceRebuild = false) => {
    setBootstrapping(true);
    setError('');
    try {
      const res = await ideReq<{
        pageCount: number;
        chunkCount: number;
        extractor: string;
        overview: KnowledgeOverview;
      }>('/knowledge/builtin/bootstrap', {forceRebuild});
      onOverviewChange(res.overview);
      onNotify(
        `内置 Cell-Free 专著索引已就绪：共解析 ${res.pageCount} 页、${res.chunkCount} 个真实原文分块（${res.extractor}）。`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBootstrapping(false);
    }
  };

  const runSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery !== undefined ? overrideQuery : query).trim();
    if (overrideQuery !== undefined) setQuery(overrideQuery);
    setSearching(true);
    setError('');
    setHasSearched(true);
    try {
      const res = await ideReq<{
        hits: SearchHit[];
        noMatchMessage?: string;
      }>('/knowledge/search', {query: q, limit: 12});
      setHits(res.hits || []);
      setNoMatchMsg(res.noMatchMessage || '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const openContext = async (hit: SearchHit) => {
    setError('');
    try {
      const qs = new URLSearchParams({sourceId: hit.sourceId, chunkId: hit.chunkId});
      if (hit.pdfPage !== undefined) qs.set('page', String(hit.pdfPage));
      const data = await ideReq('/knowledge/context?' + qs.toString());
      setReaderCtx(data);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleCreateTopic = async () => {
    if (!newTopicName.trim()) return;
    setError('');
    try {
      const res = await ideReq<{topic: {id: string; name: string}; overview: KnowledgeOverview}>(
        '/knowledge/topics',
        {name: newTopicName.trim(), description: newTopicDesc.trim()},
      );
      onOverviewChange(res.overview);
      setImportTopicId(res.topic.id);
      setNewTopicName('');
      setNewTopicDesc('');
      setShowNewTopic(false);
      onNotify(`已新建自定义专题「${res.topic.name}」并自动勾选挂载。`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleDeleteTopic = async (topicId: string, name: string) => {
    if (!window.confirm(`确认删除自定义专题「${name}」及其导入文献和汇总样本吗？`)) return;
    setError('');
    try {
      const res = await ideReq<{overview: KnowledgeOverview}>(
        `/knowledge/topics/${encodeURIComponent(topicId)}`,
        undefined,
        'DELETE',
      );
      onOverviewChange(res.overview);
      onNotify(`已删除自定义专题「${name}」。`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleImportDocs = async () => {
    if (importFiles.length === 0) {
      setError('请先选择 1 个或多个本地 .pdf / .tex / .md / .txt 文件。');
      return;
    }
    setImporting(true);
    setError('');
    try {
      if (importFiles.length === 1) {
        const fd = new FormData();
        fd.append('file', importFiles[0]);
        if (importNewTopic.trim()) {
          fd.append('newTopicName', importNewTopic.trim());
        } else {
          fd.append('topicId', importTopicId);
        }
        if (importTitle.trim()) fd.append('title', importTitle.trim());
        const res = await ideReq<{
          document: {id: string; title: string; rawChunkCount: number; pageCount?: number};
          overview: KnowledgeOverview;
        }>('/knowledge/documents/import', fd);
        onOverviewChange(res.overview);
        onNotify(
          `已导入「${res.document.title}」（免费本地提取 ${res.document.rawChunkCount} 个原文分块，0 Token）。`,
        );
      } else {
        const fd = new FormData();
        for (const f of importFiles) {
          fd.append('files', f);
        }
        if (importNewTopic.trim()) {
          fd.append('newTopicName', importNewTopic.trim());
        } else {
          fd.append('topicId', importTopicId);
        }
        const res = await ideReq<{
          documents: Array<{id: string; title: string; rawChunkCount: number}>;
          failed: Array<{fileName: string; error: string}>;
          overview: KnowledgeOverview;
        }>('/knowledge/documents/import-batch', fd);
        onOverviewChange(res.overview);
        // Pre-select newly imported docs for immediate multi-doc synthesis
        setSelectedDocIds((prev) => {
          const next = new Set(prev);
          for (const d of res.documents) next.add(d.id);
          return next;
        });
        const totalChunks = res.documents.reduce((s, d) => s + d.rawChunkCount, 0);
        const failSuffix =
          res.failed.length > 0 ? `（另有 ${res.failed.length} 篇导入失败）` : '';
        onNotify(
          `批量导入完成：成功入库 ${res.documents.length} 篇文献、${totalChunks} 个原文分块（0 Token）${failSuffix}，已自动勾选便于多文献汇总编译。`,
        );
      }
      setImportFiles([]);
      setImportTitle('');
      setImportNewTopic('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const toggleSelectDoc = (docId: string) => {
    setSelectedDocIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  };

  const openBatchCompileConfirm = async () => {
    const docIds = [...selectedDocIds];
    if (docIds.length === 0) {
      setError('请先勾选至少 1 篇已导入文献（推荐勾选 2 篇及以上进行多文献联合汇总）。');
      return;
    }
    setEstimatingBatch(true);
    setError('');
    try {
      const est = await ideReq<BatchCompileEstimate>('/knowledge/compile-batch/estimate', {
        docIds,
        mode: batchSynthesisMode,
      });
      setBatchEstimate(est);
      setBatchSampleTitle(`多文献综合对比知识样本（${est.docs.length} 篇）`);
      setBatchNewTopicName(`多文献汇总知识库（${est.docs.length} 篇）`);
      const firstDoc = overview?.documents.find((d) => d.id === docIds[0]);
      if (firstDoc) setBatchTargetTopicId(firstDoc.topicId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEstimatingBatch(false);
    }
  };

  const confirmStartBatchCompile = async () => {
    if (!batchEstimate) return;
    if (batchTargetMode === 'new' && !batchNewTopicName.trim()) {
      setError('请填写新建目标知识库/专题名称，或切换为写入已有专题。');
      return;
    }
    setStartingBatch(true);
    setError('');
    try {
      const job = await ideReq<CompileJob>('/knowledge/compile-batch', {
        docIds: batchEstimate.docs.map((d) => d.docId),
        targetTopicId: batchTargetMode === 'existing' ? batchTargetTopicId : undefined,
        newTopicName: batchTargetMode === 'new' ? batchNewTopicName.trim() : undefined,
        sampleTitle: batchSampleTitle.trim() || undefined,
        mode: batchSynthesisMode,
        confirm: true,
      });
      setBatchEstimate(null);
      setLiveJob(job);
      setPollingJobId(job.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStartingBatch(false);
    }
  };

  const openCompileConfirm = async (docId: string) => {
    setError('');
    try {
      const est = await ideReq<CompileEstimate>(
        `/knowledge/documents/${encodeURIComponent(docId)}/compile-estimate`,
      );
      setCompileEstimate(est);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const confirmStartCompile = async () => {
    if (!compileEstimate) return;
    setStartingCompile(true);
    setError('');
    try {
      const job = await ideReq<CompileJob>(
        `/knowledge/documents/${encodeURIComponent(compileEstimate.docId)}/compile`,
        {confirm: true},
      );
      setCompileEstimate(null);
      setLiveJob(job);
      setPollingJobId(job.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStartingCompile(false);
    }
  };

  const cancelRunningCompile = async () => {
    if (!liveJob || liveJob.status !== 'running') return;
    try {
      const job = await ideReq<CompileJob>(
        `/knowledge/compile-jobs/${encodeURIComponent(liveJob.id)}/cancel`,
        {},
      );
      setLiveJob(job);
      setPollingJobId(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const mountedTopics = useMemo(
    () => (overview?.topics || []).filter((t) => t.mounted),
    [overview],
  );
  const mountedTopicIdsSet = useMemo(
    () => new Set(overview?.mountedTopicIds || []),
    [overview],
  );
  const syntheses = overview?.syntheses || [];

  return (
    <div className="research-panel-wrap">
      <div className="rp-header">
        <div className="rp-title-block">
          <div className="rp-title-row">
            <BookOpen size={16} />
            <h3>Cell-Free 知识库与专题</h3>
            {overview && (
              <span className="rp-engine-pill" title="本地存储引擎">
                <Database size={11} />
                {overview.storageEngine === 'sqlite'
                  ? overview.ftsEnabled
                    ? 'SQLite FTS5'
                    : 'SQLite'
                  : '本地 JSON'}
              </span>
            )}
          </div>
          <p className="rp-subtitle">
            对话召回严格限定于已勾选专题；支持批量导入文献与多文献联合汇总编译，本地检索 0 Token，AI 编译须经你确认 Token 预估。
          </p>
        </div>
        <div className="rp-subtabs">
          <button
            type="button"
            className={subtab === 'search' ? 'active' : ''}
            onClick={() => setSubtab('search')}
          >
            检索与专题
          </button>
          <button
            type="button"
            className={subtab === 'library' ? 'active' : ''}
            onClick={() => setSubtab('library')}
          >
            导入与多文献编译
            {overview && overview.documents.length + syntheses.length > 0 && (
              <em className="tab-count">{overview.documents.length + syntheses.length}</em>
            )}
          </button>
        </div>
      </div>

      {error && (
        <div className="rp-alert error" role="alert">
          <AlertTriangle size={15} />
          <span>{error}</span>
          <button type="button" className="icon-inline-clear" onClick={() => setError('')}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* Builtin Cell-Free Monograph Banner */}
      {overview && (
        <div className={`rp-book-card ${overview.builtinBook.indexed ? 'is-ready' : 'is-pending'}`}>
          <div className="rp-book-main">
            <div className="rp-book-head">
              <strong>{overview.builtinBook.meta.title}</strong>
              <span className={`rp-status-pill ${overview.builtinBook.indexed ? 'ok' : 'warn'}`}>
                {overview.builtinBook.indexed
                  ? `已索引 ${overview.builtinBook.pageCount} 页 · ${overview.builtinBook.chunkCount} 分块`
                  : overview.builtinBook.pdfExists
                    ? 'PDF 已就位 · 待建索引'
                    : '待初始化'}
              </span>
            </div>
            <small className="rp-book-authors">
              {overview.builtinBook.meta.authors} ({overview.builtinBook.meta.year}) ·{' '}
              <a href={overview.builtinBook.meta.githubUrl} target="_blank" rel="noreferrer">
                官方 GitHub 仓库 <ExternalLink size={11} />
              </a>
            </small>
          </div>
          <div className="rp-book-actions">
            {!overview.builtinBook.indexed ? (
              <button
                type="button"
                className="primary"
                disabled={bootstrapping}
                onClick={() => void handleBootstrapBook(false)}
              >
                {bootstrapping ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                <span>{bootstrapping ? '正在提取分页索引…' : '建立专著真实索引'}</span>
              </button>
            ) : (
              <button
                type="button"
                className="rp-mini-btn"
                disabled={bootstrapping}
                onClick={() => void handleBootstrapBook(true)}
                title="重新用 pdftotext 按页重建专著索引"
              >
                {bootstrapping ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
                <span>重建索引</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Multi-select Topics Bar */}
      {overview && (
        <div className="rp-section-card">
          <div className="rp-section-head">
            <div>
              <h4>对话与检索挂载专题（已勾选 {overview.mountedTopicIds.length} 个）</h4>
              <small>仅从以下勾选的专题检索召回并注入 Agent 上下文，未勾选专题严格隔离。</small>
            </div>
            <button
              type="button"
              className="rp-mini-btn"
              onClick={() => setShowNewTopic((v) => !v)}
            >
              <Plus size={12} />
              <span>新建专题</span>
            </button>
          </div>

          {showNewTopic && (
            <div className="rp-inline-form">
              <input
                value={newTopicName}
                onChange={(e) => setNewTopicName(e.target.value)}
                placeholder="新专题名称（如：Near-Field XL-MIMO）"
              />
              <input
                value={newTopicDesc}
                onChange={(e) => setNewTopicDesc(e.target.value)}
                placeholder="简短说明（可选）"
              />
              <button
                type="button"
                className="primary"
                disabled={!newTopicName.trim()}
                onClick={() => void handleCreateTopic()}
              >
                创建
              </button>
            </div>
          )}

          <div className="rp-topic-chips">
            {overview.topics.map((t) => (
              <div key={t.id} className={`rp-topic-chip ${t.mounted ? 'mounted' : ''}`}>
                <button
                  type="button"
                  className="rp-topic-toggle"
                  onClick={() => void toggleMountTopic(t.id)}
                  aria-pressed={t.mounted}
                  title={t.description}
                >
                  <span className="rp-check-box">{t.mounted && <Check size={11} />}</span>
                  <span>{t.shortName}</span>
                  <small className="rp-topic-count">{t.indexedChunkCount}</small>
                </button>
                {!t.builtin && (
                  <button
                    type="button"
                    className="rp-topic-del"
                    aria-label={`删除专题 ${t.name}`}
                    title="删除自定义专题"
                    onClick={() => void handleDeleteTopic(t.id, t.name)}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {subtab === 'search' ? (
        <>
          {/* Free 0-Token Local Search */}
          <form
            className="rp-search-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
          >
            <Search size={15} className="rp-search-icon" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="免费本地检索（如 pilot contamination、MMSE combining、导频污染、PDD、CRB）…"
              aria-label="检索知识库"
            />
            <button type="submit" className="primary" disabled={searching || !query.trim()}>
              {searching ? <Loader2 size={14} className="spin" /> : '检索'}
            </button>
          </form>

          <div className="rp-quick-queries">
            <span>快捷检索：</span>
            {[
              'pilot contamination',
              'MMSE combining',
              '导频污染',
              '耦合相移',
              '场响应',
              'CRB',
            ].map((term) => (
              <button
                type="button"
                key={term}
                className="rp-query-chip"
                onClick={() => void runSearch(term)}
              >
                {term}
              </button>
            ))}
          </div>

          {hasSearched && (
            <div className="rp-search-results">
              {noMatchMsg ? (
                <div className="rp-empty-card">
                  <AlertTriangle size={16} />
                  <div>
                    <strong>未检索到匹配结果</strong>
                    <p>{noMatchMsg}</p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="rp-results-meta">
                    命中 {hits.length} 条真实原文 / 知识卡 / 汇总样本（范围：
                    {mountedTopics.map((t) => t.shortName).join('、') || '无'}）
                  </div>
                  {hits.map((hit) => {
                    const badge = layerBadge(hit.layer);
                    return (
                      <article className="rp-hit-card" key={hit.chunkId}>
                        <div className="rp-hit-head">
                          <span className={`rp-layer-pill ${badge.cls}`}>{badge.label}</span>
                          <span className="rp-hit-topic">{hit.topicName}</span>
                          {hit.pdfPage !== undefined && (
                            <span className="rp-hit-page">
                              p. {hit.pdfPage}
                              {hit.printedPage ? ` (原书 ${hit.printedPage})` : ''}
                            </span>
                          )}
                          <span className="rp-hit-citation" title={hit.citationLabel}>
                            {hit.section || hit.chapter || hit.sourceTitle}
                          </span>
                          <button
                            type="button"
                            className="rp-link-btn"
                            onClick={() => void openContext(hit)}
                          >
                            查看原文
                          </button>
                        </div>
                        <p className="rp-hit-snippet">{hit.snippet}</p>
                      </article>
                    );
                  })}
                </>
              )}
            </div>
          )}

          {/* Mounted Synthesis Samples Preview */}
          {overview && syntheses.some((s) => mountedTopicIdsSet.has(s.topicId)) && (
            <div className="rp-subtopic-guide">
              <div className="rp-section-head">
                <h4>已挂载的多文献汇总知识样本</h4>
                <small>可直接检索并在 Agent 对话中作为溯源知识引用。</small>
              </div>
              {syntheses
                .filter((s) => mountedTopicIdsSet.has(s.topicId))
                .map((s) => {
                  const topicName =
                    overview.topics.find((t) => t.id === s.topicId)?.shortName || s.topicId;
                  return (
                    <details className="rp-guide-card is-synthesis" key={s.id}>
                      <summary>
                        <span className="rp-layer-pill layer-synthesis">多文献汇总样本</span>
                        <b>{s.title}</b>
                        <span className="rp-hit-topic">{topicName}</span>
                        <small>{s.cards.length} 张对比卡</small>
                      </summary>
                      <div className="rp-synth-sources">
                        综合来源（{s.sourceDocTitles.length} 篇）：{s.sourceDocTitles.join('、')}
                      </div>
                      <div className="rp-compiled-cards">
                        {s.cards.map((c) => (
                          <div className="rp-compiled-card" key={c.id}>
                            <div className="rp-compiled-card-head">
                              <span className="rp-layer-pill layer-synthesis">{c.category}</span>
                              <b>{c.title}</b>
                              {c.sourceRefs && <small>{c.sourceRefs}</small>}
                            </div>
                            <p>{c.content}</p>
                          </div>
                        ))}
                      </div>
                    </details>
                  );
                })}
            </div>
          )}

          {/* Enriched Topic Cards & Verified Classic Recommended Papers */}
          {overview && mountedTopics.length > 0 && (
            <div className="rp-subtopic-guide">
              <div className="rp-section-head">
                <div>
                  <h4>已勾选专题领域知识卡与经典推荐文献</h4>
                  <small>
                    清晰区分「内置领域导览卡」与「推荐经典文献 · 待导入 PDF」，绝不编造 DOI 或冒充已入库全文。
                  </small>
                </div>
              </div>

              {mountedTopics.map((topic) => {
                const cards = overview.builtinCards.filter((c) => c.topicId === topic.id);
                const recs = topic.recommendedSources || [];
                if (cards.length === 0 && recs.length === 0) return null;
                return (
                  <div className="rp-topic-block" key={topic.id}>
                    <div className="rp-topic-block-head">
                      <strong>{topic.name}</strong>
                      <div className="rp-topic-block-badges">
                        {cards.length > 0 && (
                          <span className="rp-layer-pill layer-card">
                            {cards.length} 张内置领域导览卡
                          </span>
                        )}
                        {recs.length > 0 && (
                          <span className="rp-unimported-tag">
                            {recs.length} 篇经典推荐文献（待导入）
                          </span>
                        )}
                      </div>
                    </div>

                    {cards.length > 0 && (
                      <div className="rp-guide-stack">
                        {cards.map((c) => (
                          <details className="rp-guide-card" key={c.id}>
                            <summary>
                              <span className="rp-layer-pill layer-card">内置领域导览卡</span>
                              <span className="rp-cat-badge">{c.category}</span>
                              <b>{c.title}</b>
                            </summary>
                            <p>{c.content}</p>
                            <small className="rp-source-note">来源标注：{c.sourceLabel}</small>
                          </details>
                        ))}
                      </div>
                    )}

                    {recs.length > 0 && (
                      <div className="rp-rec-group">
                        <div className="rp-rec-head">
                          <strong>{topic.shortName} · 经典公开推荐文献清单</strong>
                          <span className="rp-unimported-tag">推荐经典文献 · 待导入 PDF</span>
                        </div>
                        {recs.map((r) => (
                          <div className="rp-rec-row" key={r.id}>
                            <div className="rp-rec-main">
                              <b>{r.title}</b>
                              <div className="rp-rec-venue">{r.authorsOrVenue}</div>
                              <small>{r.note}</small>
                            </div>
                            <div className="rp-rec-links">
                              <a
                                href={r.searchUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="rp-mini-link"
                                title="在 IEEE Xplore 检索此文献"
                              >
                                IEEE <ExternalLink size={11} />
                              </a>
                              {r.scholarUrl && (
                                <a
                                  href={r.scholarUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="rp-mini-link"
                                  title="在 Google Scholar 检索此文献"
                                >
                                  Scholar <ExternalLink size={11} />
                                </a>
                              )}
                              {r.arxivUrl && (
                                <a
                                  href={r.arxivUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="rp-mini-link"
                                  title="在 arXiv 检索开放预印本"
                                >
                                  arXiv <ExternalLink size={11} />
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Batch / Single Import Local Papers Form */}
          <div className="rp-section-card">
            <div className="rp-section-head">
              <div>
                <h4>批量导入本地论文 / 笔记（免费 0 Token）</h4>
                <small>
                  支持一次多选导入多篇 .pdf、.tex、.md、.txt；本地解析保留原文层，立即可检索或勾选多篇联合汇总编译。
                </small>
              </div>
              <span className="rp-free-tag">0 Token 免费建索引</span>
            </div>

            <div className="rp-import-grid">
              <label>
                <span>选择文件（支持多选 .pdf / .tex / .md / .txt）</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.tex,.md,.txt"
                  onChange={(e) => setImportFiles(Array.from(e.target.files || []))}
                />
              </label>

              <label>
                <span>导入到专题</span>
                <select
                  value={importTopicId}
                  onChange={(e) => setImportTopicId(e.target.value)}
                  disabled={Boolean(importNewTopic.trim())}
                >
                  {(overview?.topics || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>或新建专题并导入（可选）</span>
                <input
                  value={importNewTopic}
                  onChange={(e) => setImportNewTopic(e.target.value)}
                  placeholder="留空则使用上方选定专题"
                />
              </label>

              <label>
                <span>自定义文献标题（单文件时可选）</span>
                <input
                  value={importTitle}
                  disabled={importFiles.length > 1}
                  onChange={(e) => setImportTitle(e.target.value)}
                  placeholder={importFiles.length > 1 ? '批量导入自动使用各文件名' : '默认取文件名'}
                />
              </label>
            </div>

            {importFiles.length > 0 && (
              <div className="rp-picked-files">
                <span>已选 {importFiles.length} 个文件：</span>
                {importFiles.map((f, idx) => (
                  <span className="rp-picked-chip" key={`${f.name}-${idx}`}>
                    {f.name}
                  </span>
                ))}
              </div>
            )}

            <div className="rp-import-actions">
              <button
                type="button"
                className="primary"
                disabled={importing || importFiles.length === 0}
                onClick={() => void handleImportDocs()}
              >
                {importing ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                <span>
                  {importing
                    ? `正在本地提取 ${importFiles.length} 篇文献…`
                    : importFiles.length > 1
                      ? `批量导入 ${importFiles.length} 篇文献并建索引`
                      : '导入并建立原文索引'}
                </span>
              </button>
            </div>
          </div>

          {/* Active AI Compile / Batch Synthesis Job Progress */}
          {liveJob && (
            <div className={`rp-job-card status-${liveJob.status}`}>
              <div className="rp-job-head">
                <div className="rp-job-title">
                  {liveJob.status === 'running' ? (
                    <Loader2 size={14} className="spin" />
                  ) : liveJob.status === 'completed' ? (
                    <CheckCircle2 size={14} />
                  ) : (
                    <AlertTriangle size={14} />
                  )}
                  <strong>
                    {liveJob.kind === 'batch' ? '多文献汇总编译' : 'AI 知识卡编译'} · {liveJob.docTitle}
                  </strong>
                </div>
                {liveJob.status === 'running' ? (
                  <button
                    type="button"
                    className="danger rp-mini-btn"
                    onClick={() => void cancelRunningCompile()}
                  >
                    <Square size={11} /> 取消编译
                  </button>
                ) : (
                  <button
                    type="button"
                    className="icon-inline-clear"
                    onClick={() => setLiveJob(null)}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <div className="rp-progress-track">
                <div className="rp-progress-fill" style={{width: `${liveJob.progress}%`}} />
              </div>
              <small>{liveJob.stage}</small>
            </div>
          )}

          {/* Generated Multi-Doc Synthesis Samples */}
          {syntheses.length > 0 && (
            <div className="rp-doc-list">
              <div className="rp-section-head">
                <div>
                  <h4>多文献汇总知识样本（{syntheses.length}）</h4>
                  <small>
                    独立标记为多文献汇总样本并已写入 SQLite FTS5 全文索引，勾选所属专题即可在对话中检索引用。
                  </small>
                </div>
              </div>

              {syntheses.map((sample) => {
                const topicName =
                  overview?.topics.find((t) => t.id === sample.topicId)?.shortName || sample.topicId;
                const open = expandedSynthesisId === sample.id;
                return (
                  <article className="rp-doc-card is-synthesis-card" key={sample.id}>
                    <div className="rp-doc-top">
                      <div className="rp-doc-info">
                        <div className="rp-doc-title-row">
                          <span className="rp-layer-pill layer-synthesis">多文献汇总样本</span>
                          <strong>{sample.title}</strong>
                          <span className="rp-hit-topic">{topicName}</span>
                          <span className="rp-cat-badge">{synthesisModeLabel(sample.mode)}</span>
                        </div>
                        <small>
                          综合 {sample.sourceDocTitles.length} 篇文献：{sample.sourceDocTitles.join('、')} ·{' '}
                          {sample.cards.length} 张对比卡片 · 模型：{sample.model}
                        </small>
                      </div>
                      <div className="rp-doc-actions">
                        <button
                          type="button"
                          className="rp-mini-btn accent"
                          onClick={() => setExpandedSynthesisId(open ? null : sample.id)}
                        >
                          <Layers size={12} />
                          <span>{open ? '收起汇总卡片' : `查看汇总样本 (${sample.cards.length})`}</span>
                        </button>
                        <button
                          type="button"
                          className="rp-mini-btn danger"
                          aria-label={`删除汇总样本 ${sample.title}`}
                          onClick={async () => {
                            if (!window.confirm(`确认删除多文献汇总样本「${sample.title}」吗？`)) return;
                            try {
                              const res = await ideReq<{overview: KnowledgeOverview}>(
                                `/knowledge/syntheses/${encodeURIComponent(sample.id)}`,
                                undefined,
                                'DELETE',
                              );
                              onOverviewChange(res.overview);
                              onNotify(`已删除多文献汇总样本「${sample.title}」。`);
                            } catch (e) {
                              setError((e as Error).message);
                            }
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {open && (
                      <div className="rp-compiled-cards">
                        {sample.cards.map((card) => (
                          <div className="rp-compiled-card" key={card.id}>
                            <div className="rp-compiled-card-head">
                              <span className="rp-layer-pill layer-synthesis">{card.category}</span>
                              <b>{card.title}</b>
                              {card.sourceRefs && <small>来源：{card.sourceRefs}</small>}
                            </div>
                            <p>{card.content}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* Imported Documents List + Multi-Doc Batch Synthesis Bar */}
          <div className="rp-doc-list">
            <div className="rp-section-head">
              <div>
                <h4>已导入文献（{overview?.documents.length || 0}）</h4>
                <small>勾选 2 篇及以上文献可一键汇总编译为新的多文献知识库样本；原文层保持独立不被覆盖。</small>
              </div>
            </div>

            {overview && overview.documents.length > 0 && (
              <div className="rp-batch-bar">
                <div className="rp-batch-left">
                  <button
                    type="button"
                    className="rp-mini-btn"
                    onClick={() => setSelectedDocIds(new Set(overview.documents.map((d) => d.id)))}
                  >
                    全选文献 ({overview.documents.length})
                  </button>
                  <button
                    type="button"
                    className="rp-mini-btn"
                    onClick={() => setSelectedDocIds(new Set())}
                  >
                    清空勾选
                  </button>
                  <span className="rp-preview-counter">
                    已选 <b>{selectedDocIds.size}</b> 篇
                  </span>
                </div>
                <button
                  type="button"
                  className="primary"
                  disabled={estimatingBatch || selectedDocIds.size === 0}
                  onClick={() => void openBatchCompileConfirm()}
                  title="将已勾选的多篇文献综合对比并编译为一个新的知识库样本（消耗 Token，先弹出确认）"
                >
                  {estimatingBatch ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  <span>汇总编译为新知识库样本 ({selectedDocIds.size})</span>
                </button>
              </div>
            )}

            {!overview || overview.documents.length === 0 ? (
              <div className="rp-empty-card">
                <FilePlus2 size={18} />
                <div>
                  <strong>尚未导入个人文献</strong>
                  <p>
                    在上方一次选择 1 篇或多篇 PDF / TeX / Markdown 论文导入后，即可免费检索原文，或勾选多篇文献点击「汇总编译为新知识库样本」。
                  </p>
                </div>
              </div>
            ) : (
              overview.documents.map((doc) => {
                const topicName =
                  overview.topics.find((t) => t.id === doc.topicId)?.shortName || doc.topicId;
                const cardsOpen = expandedDocCards === doc.id;
                const isSelected = selectedDocIds.has(doc.id);
                return (
                  <article
                    className={`rp-doc-card ${isSelected ? 'is-selected' : ''}`}
                    key={doc.id}
                  >
                    <div className="rp-doc-top">
                      <label className="rp-doc-check">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectDoc(doc.id)}
                          aria-label={`勾选文献 ${doc.title} 参与多文献汇总编译`}
                        />
                      </label>
                      <div className="rp-doc-info">
                        <div className="rp-doc-title-row">
                          <FileText size={14} />
                          <strong>{doc.title}</strong>
                          <span className="rp-hit-topic">{topicName}</span>
                        </div>
                        <small>
                          {doc.fileName} · {doc.pageCount ? `${doc.pageCount} 页 · ` : ''}
                          {doc.rawChunkCount} 个原文分块（{doc.charCount.toLocaleString()} 字）
                          {doc.compiledCardCount > 0
                            ? ` · 单篇 AI 知识卡 ${doc.compiledCardCount} 张（${doc.compiledModel || '模型'}）`
                            : ' · 尚未单篇编译'}
                        </small>
                      </div>
                      <div className="rp-doc-actions">
                        {doc.compiledCardCount > 0 && (
                          <button
                            type="button"
                            className="rp-mini-btn"
                            onClick={() => setExpandedDocCards(cardsOpen ? null : doc.id)}
                          >
                            <Layers size={12} />
                            <span>{cardsOpen ? '收起知识卡' : `查看知识卡 (${doc.compiledCardCount})`}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="rp-mini-btn accent"
                          onClick={() => void openCompileConfirm(doc.id)}
                          title="仅编译此单篇文献（调用当前配置的模型并消耗 Token，点击后先展示 Token 预估确认）"
                        >
                          <Sparkles size={12} />
                          <span>单篇 AI 编译</span>
                        </button>
                        <button
                          type="button"
                          className="rp-mini-btn danger"
                          aria-label={`删除文献 ${doc.title}`}
                          onClick={async () => {
                            if (!window.confirm(`确认删除已导入文献「${doc.title}」吗？`)) return;
                            try {
                              const res = await ideReq<{overview: KnowledgeOverview}>(
                                `/knowledge/documents/${encodeURIComponent(doc.id)}`,
                                undefined,
                                'DELETE',
                              );
                              onOverviewChange(res.overview);
                            } catch (e) {
                              setError((e as Error).message);
                            }
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {cardsOpen && doc.compiledCards.length > 0 && (
                      <div className="rp-compiled-cards">
                        {doc.compiledCards.map((card) => (
                          <div className="rp-compiled-card" key={card.id}>
                            <div className="rp-compiled-card-head">
                              <span className="rp-layer-pill layer-compiled">{card.category}</span>
                              <b>{card.title}</b>
                              {card.sourcePages && <small>{card.sourcePages}</small>}
                            </div>
                            <p>{card.content}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </>
      )}

      {/* Multi-Doc Batch Synthesis Token Confirmation Modal */}
      {batchEstimate && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!startingBatch) setBatchEstimate(null);
          }}
        >
          <section
            className="ide-modal rp-confirm-modal rp-batch-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="batch-compile-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <h2 id="batch-compile-title">
                多文献汇总编译为新知识库样本（{batchEstimate.docs.length} 篇）
              </h2>
              <button
                type="button"
                onClick={() => setBatchEstimate(null)}
                disabled={startingBatch}
                aria-label="关闭多文献汇总确认弹窗"
              >
                ×
              </button>
            </div>

            <div className="rp-token-warning-box">
              <Cpu size={16} />
              <div>
                <strong>确认提示：将调用当前已配置模型并消耗以下预估 Token</strong>
                <p>{batchEstimate.warningText}</p>
                <small>
                  参与文献总字数 {batchEstimate.totalRawChars.toLocaleString()} 字 → 抽取综合输入{' '}
                  {batchEstimate.totalInputChars.toLocaleString()} 字 · 预估输入约{' '}
                  <b>{batchEstimate.estimatedInputTokens.toLocaleString()}</b> Tokens + 输出约{' '}
                  <b>{batchEstimate.estimatedOutputTokens.toLocaleString()}</b> Tokens（合计约{' '}
                  <b>{batchEstimate.estimatedTotalTokens.toLocaleString()}</b> Tokens）
                </small>
              </div>
            </div>

            <div className="rp-batch-doc-table">
              <div className="rp-batch-doc-table-head">
                <span>参与汇总的文献清单（每条结论将强制标注来源文献名与页码）</span>
                <span>提取字数</span>
              </div>
              {batchEstimate.docs.map((d, idx) => (
                <div className="rp-batch-doc-row" key={d.docId}>
                  <span>
                    <b>#{idx + 1}</b> {d.title}{' '}
                    <small>({d.fileName})</small>
                  </span>
                  <small>
                    {d.excerptChars.toLocaleString()} / {d.charCount.toLocaleString()} 字
                  </small>
                </div>
              ))}
            </div>

            <div className="rp-import-grid rp-batch-form">
              <label className="full-span">
                <span>汇总样本名称</span>
                <input
                  value={batchSampleTitle}
                  onChange={(e) => setBatchSampleTitle(e.target.value)}
                  placeholder="例如：Cell-Free STAR-RIS SWIPT 多文献对比知识样本"
                />
              </label>

              <label className="full-span">
                <span>汇总编译模式</span>
                <select
                  value={batchSynthesisMode}
                  onChange={(e) => setBatchSynthesisMode(e.target.value as SynthesisMode)}
                >
                  <option value="comparative-synthesis">
                    多文献综合对比知识样本（系统模型 / CSI 假设 / 算法 / 公式符号 / 结论与研究空白）
                  </option>
                  <option value="method-benchmark">
                    优化方法与基线横向对照（WMMSE / FP / SCA / PDD / SDR 复杂度与基线对比）
                  </option>
                  <option value="survey-brief">
                    领域综述与研究空白提炼（研究脉络演进与未解决技术缺口）
                  </option>
                </select>
              </label>

              <div className="full-span rp-target-mode-row">
                <span>写入目标知识库专题：</span>
                <div className="rp-seg-group">
                  <button
                    type="button"
                    className={batchTargetMode === 'new' ? 'active' : ''}
                    onClick={() => setBatchTargetMode('new')}
                  >
                    新建专题知识库
                  </button>
                  <button
                    type="button"
                    className={batchTargetMode === 'existing' ? 'active' : ''}
                    onClick={() => setBatchTargetMode('existing')}
                  >
                    写入已有专题
                  </button>
                </div>
              </div>

              {batchTargetMode === 'new' ? (
                <label className="full-span">
                  <span>新专题知识库名称</span>
                  <input
                    value={batchNewTopicName}
                    onChange={(e) => setBatchNewTopicName(e.target.value)}
                    placeholder="例如：SWIPT-RIS 论文精读汇总"
                  />
                </label>
              ) : (
                <label className="full-span">
                  <span>选择已有目标专题</span>
                  <select
                    value={batchTargetTopicId}
                    onChange={(e) => setBatchTargetTopicId(e.target.value)}
                  >
                    {(overview?.topics || []).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {!batchEstimate.modelReady && (
              <div className="rp-alert error">
                <AlertTriangle size={15} />
                <span>
                  当前尚未配置或登录模型（{batchEstimate.modelMessage}），请先完成模型配置。
                </span>
                <button
                  type="button"
                  className="rp-mini-btn"
                  onClick={() => {
                    setBatchEstimate(null);
                    onOpenModelSettings();
                  }}
                >
                  前往设置模型
                </button>
              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                onClick={() => setBatchEstimate(null)}
                disabled={startingBatch}
              >
                取消
              </button>
              <button
                type="button"
                className="primary"
                disabled={
                  startingBatch ||
                  !batchEstimate.modelReady ||
                  (batchTargetMode === 'new' && !batchNewTopicName.trim())
                }
                onClick={() => void confirmStartBatchCompile()}
              >
                {startingBatch ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                <span>
                  确认调用模型（{batchEstimate.modelLabel}）并汇总编译
                </span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Single-Doc Token Confirmation Modal for AI Compile */}
      {compileEstimate && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!startingCompile) setCompileEstimate(null);
          }}
        >
          <section
            className="ide-modal rp-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="compile-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <h2 id="compile-confirm-title">确认 AI 编译为结构化知识库</h2>
              <button
                type="button"
                onClick={() => setCompileEstimate(null)}
                disabled={startingCompile}
                aria-label="关闭确认弹窗"
              >
                ×
              </button>
            </div>
            <p className="rp-modal-desc">
              目标文献：<strong>{compileEstimate.title}</strong>
            </p>
            <div className="rp-token-warning-box">
              <Cpu size={16} />
              <div>
                <strong>会调用当前配置模型并消耗 Token</strong>
                <p>{compileEstimate.warningText}</p>
                <small>
                  预估输入：{compileEstimate.compileInputChars.toLocaleString()} 字符 · 约{' '}
                  <b>{compileEstimate.estimatedTokens.toLocaleString()}</b> Tokens（原文层保持独立不被覆盖）
                </small>
              </div>
            </div>

            {!compileEstimate.modelReady && (
              <div className="rp-alert error">
                <AlertTriangle size={15} />
                <span>
                  当前尚未配置或登录模型（{compileEstimate.modelMessage}），请先完成模型配置。
                </span>
                <button
                  type="button"
                  className="rp-mini-btn"
                  onClick={() => {
                    setCompileEstimate(null);
                    onOpenModelSettings();
                  }}
                >
                  前往设置模型
                </button>
              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                onClick={() => setCompileEstimate(null)}
                disabled={startingCompile}
              >
                取消
              </button>
              <button
                type="button"
                className="primary"
                disabled={startingCompile || !compileEstimate.modelReady}
                onClick={() => void confirmStartCompile()}
              >
                {startingCompile ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                <span>确认调用模型（{compileEstimate.modelLabel}）并开始编译</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Full Page / Context Reader Modal */}
      {readerCtx && (
        <div className="modal-backdrop" onClick={() => setReaderCtx(null)}>
          <section
            className="ide-modal rp-reader-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <h2>{readerCtx.sourceTitle}</h2>
                <p>
                  {[
                    readerCtx.chapter,
                    readerCtx.section,
                    readerCtx.pdfPage !== undefined
                      ? `PDF 第 ${readerCtx.pdfPage} 页${readerCtx.printedPage ? `（原书页 ${readerCtx.printedPage}）` : ''}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button type="button" onClick={() => setReaderCtx(null)} aria-label="关闭原文阅读">
                ×
              </button>
            </div>
            {readerCtx.attribution && (
              <div className="rp-reader-attr">{readerCtx.attribution}</div>
            )}
            <pre className="rp-reader-body">{readerCtx.fullText}</pre>
          </section>
        </div>
      )}
    </div>
  );
}
