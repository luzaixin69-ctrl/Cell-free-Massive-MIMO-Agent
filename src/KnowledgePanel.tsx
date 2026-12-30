import {useEffect, useRef, useState} from 'react';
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
    builtinCardCount: number;
    bookReady?: boolean;
    recommendedSources: Array<{
      id: string;
      title: string;
      authorsOrVenue: string;
      note: string;
      searchUrl: string;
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
  activeJobs: CompileJob[];
};

type CompileJob = {
  id: string;
  docId: string;
  docTitle: string;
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
  layer: 'builtin-book' | 'builtin-card' | 'raw-text' | 'compiled-card';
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
      return {label: '内置导览卡', cls: 'layer-card'};
    case 'compiled-card':
      return {label: 'AI 知识卡', cls: 'layer-compiled'};
    case 'raw-text':
    default:
      return {label: '论文原文', cls: 'layer-raw'};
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

  // Import paper form
  const [importTopicId, setImportTopicId] = useState('swipt');
  const [importNewTopic, setImportNewTopic] = useState('');
  const [importTitle, setImportTitle] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Compile confirmation modal & active job polling
  const [compileEstimate, setCompileEstimate] = useState<CompileEstimate | null>(null);
  const [startingCompile, setStartingCompile] = useState(false);
  const [pollingJobId, setPollingJobId] = useState<string | null>(null);
  const [liveJob, setLiveJob] = useState<CompileJob | null>(null);
  const [expandedDocCards, setExpandedDocCards] = useState<string | null>(null);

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
            onNotify(`AI 编译完成：已为「${job.docTitle}」生成 ${job.cardsCreated} 张结构化知识卡。`);
            setExpandedDocCards(job.docId);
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
    if (!window.confirm(`确认删除自定义专题「${name}」及其导入文献吗？`)) return;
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

  const handleImportDoc = async () => {
    if (!importFile) {
      setError('请先选择本地 .pdf / .tex / .md / .txt 文件。');
      return;
    }
    setImporting(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      if (importNewTopic.trim()) {
        fd.append('newTopicName', importNewTopic.trim());
      } else {
        fd.append('topicId', importTopicId);
      }
      if (importTitle.trim()) fd.append('title', importTitle.trim());
      const res = await ideReq<{
        document: {title: string; rawChunkCount: number; pageCount?: number};
        overview: KnowledgeOverview;
      }>('/knowledge/documents/import', fd);
      onOverviewChange(res.overview);
      setImportFile(null);
      setImportTitle('');
      setImportNewTopic('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      onNotify(
        `已导入「${res.document.title}」（免费本地提取 ${res.document.rawChunkCount} 个原文分块，0 Token）。`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImporting(false);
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

  const mountedTopics = (overview?.topics || []).filter((t) => t.mounted);
  const mountedTopicIdsSet = new Set(overview?.mountedTopicIds || []);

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
            对话召回严格限定于已勾选专题；本地全文检索免费（0 Token），AI 编译知识卡须经你确认 Token 预估后触发。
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
            导入与 AI 编译
            {overview && overview.documents.length > 0 && (
              <em className="tab-count">{overview.documents.length}</em>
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
              placeholder="免费本地检索（支持英文术语如 pilot contamination、MMSE combining 或中文如 导频污染）…"
              aria-label="检索知识库"
            />
            <button type="submit" className="primary" disabled={searching || !query.trim()}>
              {searching ? <Loader2 size={14} className="spin" /> : '检索'}
            </button>
          </form>

          <div className="rp-quick-queries">
            <span>快捷检索：</span>
            {['pilot contamination', 'MMSE combining', '导频污染', 'dynamic cooperation clustering', 'STAR-RIS'].map(
              (term) => (
                <button
                  type="button"
                  key={term}
                  className="rp-query-chip"
                  onClick={() => void runSearch(term)}
                >
                  {term}
                </button>
              ),
            )}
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
                    命中 {hits.length} 条真实原文 / 知识卡（范围：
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

          {/* Selected subtopics primer cards & recommended public papers */}
          {overview && (
            <div className="rp-subtopic-guide">
              <div className="rp-section-head">
                <h4>已勾选细分专题导览与推荐公开文献（待导入）</h4>
                <small>明确区分“内置导览卡”与“未入库推荐文献”，绝不把未读论文冒充已建库。</small>
              </div>
              {overview.builtinCards
                .filter((c) => mountedTopicIdsSet.has(c.topicId))
                .map((c) => (
                  <details className="rp-guide-card" key={c.id}>
                    <summary>
                      <span className="rp-layer-pill layer-card">内置导览卡</span>
                      <b>{c.title}</b>
                      <small>{c.category}</small>
                    </summary>
                    <p>{c.content}</p>
                    <small className="rp-source-note">来源标注：{c.sourceLabel}</small>
                  </details>
                ))}

              {overview.topics
                .filter((t) => t.mounted && t.recommendedSources.length > 0)
                .map((t) => (
                  <div className="rp-rec-group" key={t.id}>
                    <div className="rp-rec-head">
                      <strong>{t.name} · 推荐公开论文待导入</strong>
                      <span className="rp-unimported-tag">未入库</span>
                    </div>
                    {t.recommendedSources.map((r) => (
                      <div className="rp-rec-row" key={r.id}>
                        <div>
                          <b>{r.title}</b>
                          <small>
                            {r.authorsOrVenue} · {r.note}
                          </small>
                        </div>
                        <a href={r.searchUrl} target="_blank" rel="noreferrer" className="rp-mini-link">
                          检索入口 <ExternalLink size={11} />
                        </a>
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Import Local Paper Form */}
          <div className="rp-section-card">
            <div className="rp-section-head">
              <div>
                <h4>导入本地论文 / 笔记（免费 0 Token）</h4>
                <small>支持 .pdf、.tex、.md、.txt；导入后立即按页/行建立本地原文全文索引。</small>
              </div>
              <span className="rp-free-tag">0 Token 免费建索引</span>
            </div>

            <div className="rp-import-grid">
              <label>
                <span>选择文件（.pdf / .tex / .md / .txt）</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.tex,.md,.txt"
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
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
                <span>自定义文献标题（可选）</span>
                <input
                  value={importTitle}
                  onChange={(e) => setImportTitle(e.target.value)}
                  placeholder="默认取文件名"
                />
              </label>
            </div>

            <div className="rp-import-actions">
              <button
                type="button"
                className="primary"
                disabled={importing || !importFile}
                onClick={() => void handleImportDoc()}
              >
                {importing ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                <span>{importing ? '正在本地提取并入库…' : '导入并建立原文索引'}</span>
              </button>
            </div>
          </div>

          {/* Active AI Compile Job Progress */}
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
                  <strong>AI 知识卡编译 · {liveJob.docTitle}</strong>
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

          {/* Imported Documents List */}
          <div className="rp-doc-list">
            <div className="rp-section-head">
              <h4>已导入文献（{overview?.documents.length || 0}）</h4>
              <small>原文层与 AI 结构化知识卡层各自独立存储与溯源。</small>
            </div>

            {!overview || overview.documents.length === 0 ? (
              <div className="rp-empty-card">
                <FilePlus2 size={18} />
                <div>
                  <strong>尚未导入个人文献</strong>
                  <p>在上方上传 PDF / TeX / Markdown 论文后，可立即免费检索原文，也可按需点击“AI 编译成结构化知识库”。</p>
                </div>
              </div>
            ) : (
              overview.documents.map((doc) => {
                const topicName =
                  overview.topics.find((t) => t.id === doc.topicId)?.shortName || doc.topicId;
                const cardsOpen = expandedDocCards === doc.id;
                return (
                  <article className="rp-doc-card" key={doc.id}>
                    <div className="rp-doc-top">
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
                            ? ` · AI 知识卡 ${doc.compiledCardCount} 张（${doc.compiledModel || '模型'}）`
                            : ' · 尚未 AI 编译'}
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
                          title="将调用当前配置的模型并消耗 Token，点击后先展示 Token 预估确认"
                        >
                          <Sparkles size={12} />
                          <span>AI 编译成结构化知识库</span>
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

      {/* Token Confirmation Modal for AI Compile */}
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
