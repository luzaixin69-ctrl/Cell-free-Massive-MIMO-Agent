import {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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

export type CompileSourceKind =
  | 'document'
  | 'book-chapter'
  | 'builtin-card'
  | 'synthesis'
  | 'saved-note';

export type SavedKnowledgeNote = {
  id: string;
  topicId: string;
  title: string;
  content: string;
  tags: string[];
  sessionId?: string;
  sourceLabel: string;
  charCount: number;
  createdAt: string;
  updatedAt: string;
};

export type SavedNoteSource = {
  id: string;
  kind: 'saved-note';
  title: string;
  topicId: string;
  topicName: string;
  sourceLabel: string;
  tags: string[];
  charCount: number;
  createdAt: string;
};

export type CompileSourceRef = {
  kind: CompileSourceKind;
  id: string;
};

export type SynthesisSourceItem = {
  kind: CompileSourceKind;
  id: string;
  title: string;
  kindLabel: string;
  meta?: string;
  topicId?: string;
  topicName?: string;
};

export type BookChapterSource = {
  id: string;
  kind: 'book-chapter';
  title: string;
  pageRange: string;
  startPage: number;
  endPage: number;
  printedStartPage?: number;
  printedEndPage?: number;
  pageCount: number;
  chunkCount: number;
  charCount: number;
  topicId: 'cell-free-book';
  topicName: string;
};

export type BuiltinCardSource = {
  id: string;
  kind: 'builtin-card';
  title: string;
  category: string;
  topicId: string;
  topicName: string;
  charCount: number;
  sourceLabel: string;
};

export type DocumentSource = {
  id: string;
  kind: 'document';
  title: string;
  fileName: string;
  fileType: 'pdf' | 'tex' | 'md' | 'txt';
  topicId: string;
  topicName: string;
  charCount: number;
  pageCount?: number;
  rawChunkCount: number;
  compiledCardCount: number;
};

export type SynthesisSource = {
  id: string;
  kind: 'synthesis';
  title: string;
  mode: SynthesisMode;
  topicId: string;
  topicName: string;
  cardCount: number;
  charCount: number;
  sourceCount: number;
  sourceItems: SynthesisSourceItem[];
  createdAt: string;
};

export type CompileSourcesPayload = {
  bookIndexed: boolean;
  bookTitle: string;
  bookChapters: BookChapterSource[];
  builtinCards: BuiltinCardSource[];
  builtinCardGroups: Array<{
    topicId: string;
    topicName: string;
    cards: BuiltinCardSource[];
  }>;
  documents: DocumentSource[];
  syntheses: SynthesisSource[];
  savedNotes?: SavedNoteSource[];
  counts: {
    bookChapters: number;
    builtinCards: number;
    documents: number;
    syntheses: number;
    savedNotes?: number;
    total: number;
  };
};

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
  sourceItems?: SynthesisSourceItem[];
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
  notes?: SavedKnowledgeNote[];
  compileSources?: CompileSourcesPayload;
  activeJobs: CompileJob[];
};

type CompileJob = {
  id: string;
  kind?: 'single' | 'batch';
  docId: string;
  docIds?: string[];
  sources?: CompileSourceRef[];
  sourceCount?: number;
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
  layer:
    | 'builtin-book'
    | 'builtin-card'
    | 'raw-text'
    | 'compiled-card'
    | 'compiled-synthesis'
    | 'saved-note';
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
  sources: Array<{
    kind: CompileSourceKind;
    id: string;
    kindLabel: string;
    title: string;
    meta: string;
    topicId?: string;
    topicName?: string;
    charCount: number;
    excerptChars: number;
    pageRange?: string;
    fileName?: string;
    pageCount?: number;
  }>;
  docs?: Array<{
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

function makeSourceKey(kind: CompileSourceKind, id: string): string {
  return `${kind}:${id}`;
}

function parseSourceKey(key: string): CompileSourceRef | null {
  const idx = key.indexOf(':');
  if (idx <= 0) return null;
  const kind = key.slice(0, idx) as CompileSourceKind;
  const id = key.slice(idx + 1);
  if (!id) return null;
  if (
    kind !== 'document' &&
    kind !== 'book-chapter' &&
    kind !== 'builtin-card' &&
    kind !== 'synthesis' &&
    kind !== 'saved-note'
  ) {
    return null;
  }
  return {kind, id};
}

function sourceKindBadge(kind: CompileSourceKind): {label: string; cls: string} {
  switch (kind) {
    case 'book-chapter':
      return {label: '专著章节', cls: 'src-book'};
    case 'builtin-card':
      return {label: '专题卡', cls: 'src-card'};
    case 'synthesis':
      return {label: '汇总样本', cls: 'src-synth'};
    case 'saved-note':
      return {label: '对话沉淀卡', cls: 'src-note'};
    case 'document':
    default:
      return {label: '导入论文', cls: 'src-doc'};
  }
}

function getSampleSourceItems(sample: SynthesisSample): SynthesisSourceItem[] {
  if (sample.sourceItems && sample.sourceItems.length > 0) {
    return sample.sourceItems;
  }
  return sample.sourceDocIds.map((id, idx) => ({
    kind: 'document' as const,
    id,
    title: sample.sourceDocTitles[idx] || id,
    kindLabel: '导入论文',
  }));
}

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
    case 'saved-note':
      return {label: '对话沉淀卡', cls: 'layer-note'};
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

  // Unified multi-source selection for batch synthesis compilation (supports existing library + imported docs)
  const [compileSourcesFallback, setCompileSourcesFallback] =
    useState<CompileSourcesPayload | null>(null);
  const [sourceGroupTab, setSourceGroupTab] = useState<CompileSourceKind>('book-chapter');
  const [cardTopicFilter, setCardTopicFilter] = useState<string>('all');
  const [selectedSourceKeys, setSelectedSourceKeys] = useState<Set<string>>(new Set());
  const [showSelectedDrawer, setShowSelectedDrawer] = useState(false);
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

  const compileSources = overview?.compileSources || compileSourcesFallback;

  useEffect(() => {
    if (!overview) {
      void refreshOverview().catch((e) => setError((e as Error).message));
    } else if (!overview.compileSources && !compileSourcesFallback) {
      void ideReq<CompileSourcesPayload>('/knowledge/compile-sources')
        .then(setCompileSourcesFallback)
        .catch(() => {});
    }
  }, [overview]);

  // Keep selectedSourceKeys clean if documents/syntheses/chapters change
  useEffect(() => {
    if (!compileSources) return;
    const valid = new Set<string>();
    for (const ch of compileSources.bookChapters) valid.add(makeSourceKey('book-chapter', ch.id));
    for (const c of compileSources.builtinCards) valid.add(makeSourceKey('builtin-card', c.id));
    for (const d of compileSources.documents) valid.add(makeSourceKey('document', d.id));
    for (const s of compileSources.syntheses) valid.add(makeSourceKey('synthesis', s.id));
    for (const n of compileSources.savedNotes || []) valid.add(makeSourceKey('saved-note', n.id));
    setSelectedSourceKeys((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const k of prev) {
        if (valid.has(k)) next.add(k);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [compileSources]);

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
        // Pre-select newly imported docs for immediate multi-source synthesis
        setSelectedSourceKeys((prev) => {
          const next = new Set(prev);
          for (const d of res.documents) next.add(makeSourceKey('document', d.id));
          return next;
        });
        setSourceGroupTab('document');
        const totalChunks = res.documents.reduce((s, d) => s + d.rawChunkCount, 0);
        const failSuffix =
          res.failed.length > 0 ? `（另有 ${res.failed.length} 篇导入失败）` : '';
        onNotify(
          `批量导入完成：成功入库 ${res.documents.length} 篇文献、${totalChunks} 个原文分块（0 Token）${failSuffix}，已自动勾选便于多源汇总编译。`,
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

  const toggleSelectSource = (kind: CompileSourceKind, id: string) => {
    const key = makeSourceKey(kind, id);
    setSelectedSourceKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const batchToggleSources = (refs: CompileSourceRef[], select: boolean) => {
    setSelectedSourceKeys((prev) => {
      const next = new Set(prev);
      for (const ref of refs) {
        const key = makeSourceKey(ref.kind, ref.id);
        if (select) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const selectedSourceDetails = useMemo(() => {
    const items: Array<{
      key: string;
      kind: CompileSourceKind;
      id: string;
      title: string;
      meta: string;
      topicId?: string;
    }> = [];
    if (!compileSources) return items;
    for (const ch of compileSources.bookChapters) {
      const key = makeSourceKey('book-chapter', ch.id);
      if (selectedSourceKeys.has(key)) {
        items.push({
          key,
          kind: 'book-chapter',
          id: ch.id,
          title: ch.title,
          meta: ch.pageRange,
          topicId: ch.topicId,
        });
      }
    }
    for (const c of compileSources.builtinCards) {
      const key = makeSourceKey('builtin-card', c.id);
      if (selectedSourceKeys.has(key)) {
        items.push({
          key,
          kind: 'builtin-card',
          id: c.id,
          title: c.title,
          meta: `${c.topicName} · ${c.category}`,
          topicId: c.topicId,
        });
      }
    }
    for (const d of compileSources.documents) {
      const key = makeSourceKey('document', d.id);
      if (selectedSourceKeys.has(key)) {
        items.push({
          key,
          kind: 'document',
          id: d.id,
          title: d.title,
          meta: d.fileName,
          topicId: d.topicId,
        });
      }
    }
    for (const s of compileSources.syntheses) {
      const key = makeSourceKey('synthesis', s.id);
      if (selectedSourceKeys.has(key)) {
        items.push({
          key,
          kind: 'synthesis',
          id: s.id,
          title: s.title,
          meta: `${s.cardCount} 张对比卡`,
          topicId: s.topicId,
        });
      }
    }
    for (const n of compileSources.savedNotes || []) {
      const key = makeSourceKey('saved-note', n.id);
      if (selectedSourceKeys.has(key)) {
        items.push({
          key,
          kind: 'saved-note',
          id: n.id,
          title: n.title,
          meta: n.sourceLabel,
          topicId: n.topicId,
        });
      }
    }
    return items;
  }, [compileSources, selectedSourceKeys]);

  const selectedCountByKind = useMemo(() => {
    const counts: Record<CompileSourceKind, number> = {
      'book-chapter': 0,
      'builtin-card': 0,
      document: 0,
      synthesis: 0,
      'saved-note': 0,
    };
    for (const item of selectedSourceDetails) {
      counts[item.kind] += 1;
    }
    return counts;
  }, [selectedSourceDetails]);

  const openBatchCompileConfirm = async () => {
    const sources: CompileSourceRef[] = [];
    for (const key of selectedSourceKeys) {
      const parsed = parseSourceKey(key);
      if (parsed) sources.push(parsed);
    }
    if (sources.length === 0) {
      setError('请先勾选至少 1 项知识库来源（可任意混选专著章节、专题知识卡、已导入文献或已有汇总样本）。');
      return;
    }
    setEstimatingBatch(true);
    setError('');
    try {
      const est = await ideReq<BatchCompileEstimate>('/knowledge/compile-batch/estimate', {
        sources,
        mode: batchSynthesisMode,
      });
      setBatchEstimate(est);
      const count = est.sources.length;
      setBatchSampleTitle(`多源综合对比知识样本（${count} 项来源）`);
      setBatchNewTopicName(`多源汇总知识专题（${count} 项）`);
      const firstTopicId = est.sources.find((s) => s.topicId)?.topicId;
      if (firstTopicId) setBatchTargetTopicId(firstTopicId);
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
        sources: batchEstimate.sources.map((s) => ({kind: s.kind, id: s.id})),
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
  const savedNotes = overview?.notes || [];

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
            对话召回严格限定于已勾选专题；支持直接复用库内专著章节、专题知识卡、已导入文献与已有汇总样本进行多源联合编译，本地检索 0 Token，AI 编译须经你确认 Token 预估。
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
            {compileSources && compileSources.counts.total > 0 && (
              <em className="tab-count">{compileSources.counts.total}</em>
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

          {/* Mounted Saved Notes (AI Reply -> One-Click Knowledge Cards) */}
          {overview && savedNotes.some((n) => mountedTopicIdsSet.has(n.topicId)) && (
            <div className="rp-subtopic-guide">
              <div className="rp-section-head">
                <h4>对话沉淀知识卡（0 Token 记忆沉淀）</h4>
                <small>来自 AI 对话一键保存，可直接检索、自动注入新对话，也支持参与多源汇总编译。</small>
              </div>
              {savedNotes
                .filter((n) => mountedTopicIdsSet.has(n.topicId))
                .map((note) => {
                  const topicName =
                    overview.topics.find((t) => t.id === note.topicId)?.shortName || note.topicId;
                  return (
                    <details className="rp-guide-card is-saved-note" key={note.id}>
                      <summary>
                        <span className="rp-layer-pill layer-note">对话沉淀卡</span>
                        <b>{note.title}</b>
                        <span className="rp-hit-topic">{topicName}</span>
                        <small>{note.sourceLabel}</small>
                      </summary>
                      <p className="rp-saved-note-body">{note.content}</p>
                      <div className="rp-saved-note-foot">
                        <div className="rp-tag-row">
                          {note.tags.map((tg) => (
                            <span className="rp-skill-tag" key={tg}>
                              #{tg}
                            </span>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="rp-mini-btn danger"
                          aria-label={`删除对话沉淀卡 ${note.title}`}
                          onClick={async () => {
                            if (!window.confirm(`确认删除对话沉淀卡「${note.title}」吗？`)) return;
                            try {
                              const res = await ideReq<{overview: KnowledgeOverview}>(
                                `/knowledge/notes/${encodeURIComponent(note.id)}`,
                                undefined,
                                'DELETE',
                              );
                              onOverviewChange(res.overview);
                              onNotify(`已删除对话沉淀卡「${note.title}」。`);
                            } catch (e) {
                              setError((e as Error).message);
                            }
                          }}
                        >
                          <Trash2 size={12} />
                          <span>删除</span>
                        </button>
                      </div>
                    </details>
                  );
                })}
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
                  const srcItems = getSampleSourceItems(s);
                  return (
                    <details className="rp-guide-card is-synthesis" key={s.id}>
                      <summary>
                        <span className="rp-layer-pill layer-synthesis">多文献汇总样本</span>
                        <b>{s.title}</b>
                        <span className="rp-hit-topic">{topicName}</span>
                        <small>{s.cards.length} 张对比卡</small>
                      </summary>
                      <div className="rp-source-badges-row">
                        <span className="rp-source-badges-label">综合来源 ({srcItems.length})：</span>
                        {srcItems.map((item) => {
                          const b = sourceKindBadge(item.kind);
                          return (
                            <span
                              className={`rp-src-badge ${b.cls}`}
                              key={`${item.kind}:${item.id}`}
                              title={item.meta ? `${item.title}（${item.meta}）` : item.title}
                            >
                              <em>{b.label}</em>
                              <span>{item.title}</span>
                            </span>
                          );
                        })}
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
                    {liveJob.kind === 'batch' ? '多源汇总编译' : 'AI 知识卡编译'} · {liveJob.docTitle}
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

          {/* Unified Grouped Source Selector for Existing Library + Imported Papers */}
          <div className="rp-section-card rp-compile-picker">
            <div className="rp-section-head">
              <div>
                <h4>选择汇总编译来源（支持直接复用库内已有内容）</h4>
                <small>
                  可跨分组任意混选库内专著章节、专题知识卡、已导入文献与已有汇总样本（未导入原文的推荐经典文献不参与编译），无需先导入本地 PDF 即可汇总编译。
                </small>
              </div>
              <span className="rp-free-tag">跨分组混选</span>
            </div>

            {/* Source Group Tabs with Total + Selected Count Badges */}
            <div className="rp-source-tabs" role="tablist" aria-label="编译来源分组">
              {(
                [
                  {
                    kind: 'book-chapter' as const,
                    label: '库内专著章节',
                    total: compileSources?.counts.bookChapters ?? 0,
                  },
                  {
                    kind: 'builtin-card' as const,
                    label: '专题知识卡',
                    total: compileSources?.counts.builtinCards ?? 0,
                  },
                  {
                    kind: 'document' as const,
                    label: '已导入文献',
                    total: compileSources?.counts.documents ?? overview?.documents.length ?? 0,
                  },
                  {
                    kind: 'synthesis' as const,
                    label: '已有汇总样本',
                    total: compileSources?.counts.syntheses ?? syntheses.length,
                  },
                  {
                    kind: 'saved-note' as const,
                    label: '对话沉淀卡',
                    total: compileSources?.counts.savedNotes ?? savedNotes.length,
                  },
                ]
              ).map((tab) => {
                const picked = selectedCountByKind[tab.kind];
                return (
                  <button
                    key={tab.kind}
                    type="button"
                    role="tab"
                    aria-selected={sourceGroupTab === tab.kind}
                    className={`rp-source-tab ${sourceGroupTab === tab.kind ? 'active' : ''}`}
                    onClick={() => setSourceGroupTab(tab.kind)}
                  >
                    <span>{tab.label}</span>
                    <em className="rp-source-tab-total">{tab.total}</em>
                    {picked > 0 && (
                      <em className="rp-source-tab-picked" title={`本组已选 ${picked} 项`}>
                        已选 {picked}
                      </em>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Tab Pane: Book Chapters */}
            {sourceGroupTab === 'book-chapter' && (
              <div className="rp-source-pane">
                {!compileSources?.bookIndexed ? (
                  <div className="rp-empty-card">
                    <BookOpen size={17} />
                    <div>
                      <strong>内置专著尚未完成分页索引</strong>
                      <p>建立 316 页真实索引后，即可直接勾选任意专著章节参与汇总编译。</p>
                      <button
                        type="button"
                        className="primary rp-mini-btn"
                        disabled={bootstrapping}
                        onClick={() => void handleBootstrapBook(false)}
                      >
                        {bootstrapping ? (
                          <Loader2 size={12} className="spin" />
                        ) : (
                          <RefreshCw size={12} />
                        )}
                        <span>立即建立专著索引</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="rp-source-toolbar">
                      <span className="rp-source-hint">
                        来自《{compileSources.bookTitle}》真实索引，共 {compileSources.bookChapters.length} 个核心章节
                      </span>
                      <div className="rp-source-toolbar-btns">
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={() =>
                            batchToggleSources(
                              compileSources.bookChapters.map((c) => ({
                                kind: 'book-chapter',
                                id: c.id,
                              })),
                              true,
                            )
                          }
                        >
                          全选章节
                        </button>
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={() =>
                            batchToggleSources(
                              compileSources.bookChapters.map((c) => ({
                                kind: 'book-chapter',
                                id: c.id,
                              })),
                              false,
                            )
                          }
                        >
                          取消本组
                        </button>
                      </div>
                    </div>
                    <div className="rp-source-list">
                      {compileSources.bookChapters.map((ch) => {
                        const checked = selectedSourceKeys.has(
                          makeSourceKey('book-chapter', ch.id),
                        );
                        return (
                          <label
                            key={ch.id}
                            className={`rp-source-row ${checked ? 'is-selected' : ''}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectSource('book-chapter', ch.id)}
                            />
                            <span className="rp-src-pill src-book">专著章节</span>
                            <div className="rp-source-row-main">
                              <strong>{ch.title}</strong>
                              <small>
                                {ch.pageRange} · {ch.pageCount} 页 · {ch.chunkCount} 分块 ·{' '}
                                {ch.charCount.toLocaleString()} 字
                              </small>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Tab Pane: Builtin Topic Knowledge Cards */}
            {sourceGroupTab === 'builtin-card' && (
              <div className="rp-source-pane">
                {(() => {
                  const groups = compileSources?.builtinCardGroups || [];
                  const allCards = compileSources?.builtinCards || [];
                  const visibleCards =
                    cardTopicFilter === 'all'
                      ? allCards
                      : allCards.filter((c) => c.topicId === cardTopicFilter);
                  const visibleRefs: CompileSourceRef[] = visibleCards.map((c) => ({
                    kind: 'builtin-card',
                    id: c.id,
                  }));
                  const allVisibleSelected =
                    visibleCards.length > 0 &&
                    visibleCards.every((c) =>
                      selectedSourceKeys.has(makeSourceKey('builtin-card', c.id)),
                    );
                  return (
                    <>
                      <div className="rp-card-filter-bar">
                        <div className="rp-card-filter-pills">
                          <button
                            type="button"
                            className={`rp-filter-pill ${cardTopicFilter === 'all' ? 'active' : ''}`}
                            onClick={() => setCardTopicFilter('all')}
                          >
                            全部专题 ({allCards.length})
                          </button>
                          {groups.map((g) => {
                            const gPicked = g.cards.filter((c) =>
                              selectedSourceKeys.has(makeSourceKey('builtin-card', c.id)),
                            ).length;
                            return (
                              <button
                                key={g.topicId}
                                type="button"
                                className={`rp-filter-pill ${cardTopicFilter === g.topicId ? 'active' : ''}`}
                                onClick={() => setCardTopicFilter(g.topicId)}
                              >
                                {g.topicName} ({g.cards.length})
                                {gPicked > 0 && <em className="rp-filter-picked">{gPicked}</em>}
                              </button>
                            );
                          })}
                        </div>
                        <div className="rp-source-toolbar-btns">
                          <button
                            type="button"
                            className="rp-mini-btn accent"
                            disabled={visibleCards.length === 0}
                            onClick={() => batchToggleSources(visibleRefs, !allVisibleSelected)}
                          >
                            {allVisibleSelected
                              ? '取消当前专题勾选'
                              : cardTopicFilter === 'all'
                                ? `一键勾选全部 (${visibleCards.length})`
                                : `一键勾选本专题 (${visibleCards.length})`}
                          </button>
                        </div>
                      </div>
                      <div className="rp-source-list">
                        {visibleCards.map((card) => {
                          const checked = selectedSourceKeys.has(
                            makeSourceKey('builtin-card', card.id),
                          );
                          return (
                            <label
                              key={card.id}
                              className={`rp-source-row ${checked ? 'is-selected' : ''}`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSelectSource('builtin-card', card.id)}
                              />
                              <span className="rp-src-pill src-card">专题卡</span>
                              <div className="rp-source-row-main">
                                <div className="rp-source-row-title">
                                  <strong>{card.title}</strong>
                                  <span className="rp-hit-topic">{card.topicName}</span>
                                  <span className="rp-cat-badge">{card.category}</span>
                                </div>
                                <small>{card.charCount.toLocaleString()} 字 · 内置领域导览卡</small>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            {/* Tab Pane: Imported Local Papers */}
            {sourceGroupTab === 'document' && (
              <div className="rp-source-pane">
                {!overview || overview.documents.length === 0 ? (
                  <div className="rp-empty-card">
                    <FilePlus2 size={17} />
                    <div>
                      <strong>尚未导入本地个人论文</strong>
                      <p>
                        可在下方导入本地 .pdf / .tex / .md / .txt，或直接切换「库内专著章节」「专题知识卡」勾选库内已有资料进行汇总编译。
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="rp-source-toolbar">
                      <span className="rp-source-hint">
                        已导入 {overview.documents.length} 篇本地文献（支持勾选汇总，也可单篇 AI 编译）
                      </span>
                      <div className="rp-source-toolbar-btns">
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={() =>
                            batchToggleSources(
                              overview.documents.map((d) => ({kind: 'document', id: d.id})),
                              true,
                            )
                          }
                        >
                          全选文献
                        </button>
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={() =>
                            batchToggleSources(
                              overview.documents.map((d) => ({kind: 'document', id: d.id})),
                              false,
                            )
                          }
                        >
                          取消本组
                        </button>
                      </div>
                    </div>
                    <div className="rp-doc-list">
                      {overview.documents.map((doc) => {
                        const topicName =
                          overview.topics.find((t) => t.id === doc.topicId)?.shortName ||
                          doc.topicId;
                        const cardsOpen = expandedDocCards === doc.id;
                        const isSelected = selectedSourceKeys.has(
                          makeSourceKey('document', doc.id),
                        );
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
                                  onChange={() => toggleSelectSource('document', doc.id)}
                                  aria-label={`勾选文献 ${doc.title} 参与汇总编译`}
                                />
                              </label>
                              <div className="rp-doc-info">
                                <div className="rp-doc-title-row">
                                  <span className="rp-src-pill src-doc">导入论文</span>
                                  <FileText size={13} />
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
                                    onClick={() =>
                                      setExpandedDocCards(cardsOpen ? null : doc.id)
                                    }
                                  >
                                    <Layers size={12} />
                                    <span>
                                      {cardsOpen
                                        ? '收起知识卡'
                                        : `查看知识卡 (${doc.compiledCardCount})`}
                                    </span>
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
                                    if (!window.confirm(`确认删除已导入文献「${doc.title}」吗？`))
                                      return;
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
                                      <span className="rp-layer-pill layer-compiled">
                                        {card.category}
                                      </span>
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
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Tab Pane: Existing Synthesis Samples (Iterative Secondary Synthesis) */}
            {sourceGroupTab === 'synthesis' && (
              <div className="rp-source-pane">
                {syntheses.length === 0 ? (
                  <div className="rp-empty-card">
                    <Layers size={17} />
                    <div>
                      <strong>暂无已有汇总知识样本</strong>
                      <p>
                        先在「库内专著章节」「专题知识卡」或「已导入文献」中勾选来源完成一次汇总编译后，即可在此勾选已有样本进行二次综合迭代。
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="rp-source-toolbar">
                      <span className="rp-source-hint">
                        支持勾选已有汇总样本与其他章节/卡片/论文进行二次综合迭代
                      </span>
                      <div className="rp-source-toolbar-btns">
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={() =>
                            batchToggleSources(
                              syntheses.map((s) => ({kind: 'synthesis', id: s.id})),
                              true,
                            )
                          }
                        >
                          全选样本
                        </button>
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={() =>
                            batchToggleSources(
                              syntheses.map((s) => ({kind: 'synthesis', id: s.id})),
                              false,
                            )
                          }
                        >
                          取消本组
                        </button>
                      </div>
                    </div>
                    <div className="rp-source-list">
                      {syntheses.map((sample) => {
                        const checked = selectedSourceKeys.has(
                          makeSourceKey('synthesis', sample.id),
                        );
                        const topicName =
                          overview?.topics.find((t) => t.id === sample.topicId)?.shortName ||
                          sample.topicId;
                        const srcItems = getSampleSourceItems(sample);
                        return (
                          <label
                            key={sample.id}
                            className={`rp-source-row ${checked ? 'is-selected' : ''}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectSource('synthesis', sample.id)}
                            />
                            <span className="rp-src-pill src-synth">汇总样本</span>
                            <div className="rp-source-row-main">
                              <div className="rp-source-row-title">
                                <strong>{sample.title}</strong>
                                <span className="rp-hit-topic">{topicName}</span>
                                <span className="rp-cat-badge">{sample.cards.length} 张对比卡</span>
                              </div>
                              <small>
                                原综合 {srcItems.length} 项来源 · 模型：{sample.model}
                              </small>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Tab Pane: Saved Notes from AI Replies */}
            {sourceGroupTab === 'saved-note' && (
              <div className="rp-source-pane">
                {savedNotes.length === 0 ? (
                  <div className="rp-empty-card">
                    <FilePlus2 size={17} />
                    <div>
                      <strong>暂无对话沉淀卡</strong>
                      <p>
                        在任意 AI 完整回复底部点击「存为知识卡」（0 Token 秒存），即可沉淀为知识卡并在此勾选参与多源汇总编译。
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="rp-source-toolbar">
                      <span className="rp-source-hint">
                        共 {savedNotes.length} 张对话沉淀卡，可与专著章节、专题卡或导入论文任意混选编译
                      </span>
                      <div className="rp-source-toolbar-btns">
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={() =>
                            batchToggleSources(
                              savedNotes.map((n) => ({kind: 'saved-note', id: n.id})),
                              true,
                            )
                          }
                        >
                          全选沉淀卡
                        </button>
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={() =>
                            batchToggleSources(
                              savedNotes.map((n) => ({kind: 'saved-note', id: n.id})),
                              false,
                            )
                          }
                        >
                          取消本组
                        </button>
                      </div>
                    </div>
                    <div className="rp-source-list">
                      {savedNotes.map((note) => {
                        const checked = selectedSourceKeys.has(makeSourceKey('saved-note', note.id));
                        const topicName =
                          overview?.topics.find((t) => t.id === note.topicId)?.shortName ||
                          note.topicId;
                        return (
                          <div
                            key={note.id}
                            className={`rp-source-row ${checked ? 'is-selected' : ''}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectSource('saved-note', note.id)}
                              aria-label={`勾选对话沉淀卡 ${note.title}`}
                            />
                            <span className="rp-src-pill src-note">对话沉淀卡</span>
                            <div
                              className="rp-source-row-main"
                              onClick={() => toggleSelectSource('saved-note', note.id)}
                            >
                              <div className="rp-source-row-title">
                                <strong>{note.title}</strong>
                                <span className="rp-hit-topic">{topicName}</span>
                              </div>
                              <small>
                                {note.sourceLabel} · {note.charCount.toLocaleString()} 字
                              </small>
                            </div>
                            <button
                              type="button"
                              className="rp-mini-btn danger"
                              aria-label={`删除对话沉淀卡 ${note.title}`}
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (!window.confirm(`确认删除对话沉淀卡「${note.title}」吗？`))
                                  return;
                                try {
                                  const res = await ideReq<{overview: KnowledgeOverview}>(
                                    `/knowledge/notes/${encodeURIComponent(note.id)}`,
                                    undefined,
                                    'DELETE',
                                  );
                                  onOverviewChange(res.overview);
                                } catch (err) {
                                  setError((err as Error).message);
                                }
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Persistent Cross-Group Selection Summary Bar */}
            <div className="rp-compile-summary-bar">
              <div className="rp-compile-summary-top">
                <div className="rp-compile-summary-info">
                  <span className="rp-preview-counter">
                    已跨分组勾选 <b>{selectedSourceDetails.length}</b> 项来源
                  </span>
                  {selectedSourceDetails.length > 0 ? (
                    <div className="rp-summary-breakdown">
                      {selectedCountByKind['book-chapter'] > 0 && (
                        <span className="rp-src-pill src-book">
                          专著章节 ×{selectedCountByKind['book-chapter']}
                        </span>
                      )}
                      {selectedCountByKind['builtin-card'] > 0 && (
                        <span className="rp-src-pill src-card">
                          专题卡 ×{selectedCountByKind['builtin-card']}
                        </span>
                      )}
                      {selectedCountByKind.document > 0 && (
                        <span className="rp-src-pill src-doc">
                          导入论文 ×{selectedCountByKind.document}
                        </span>
                      )}
                      {selectedCountByKind.synthesis > 0 && (
                        <span className="rp-src-pill src-synth">
                          汇总样本 ×{selectedCountByKind.synthesis}
                        </span>
                      )}
                      {selectedCountByKind['saved-note'] > 0 && (
                        <span className="rp-src-pill src-note">
                          对话沉淀卡 ×{selectedCountByKind['saved-note']}
                        </span>
                      )}
                      <button
                        type="button"
                        className="rp-mini-btn"
                        onClick={() => setShowSelectedDrawer((v) => !v)}
                      >
                        {showSelectedDrawer ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        <span>{showSelectedDrawer ? '收起已选' : '展开已选'}</span>
                      </button>
                      <button
                        type="button"
                        className="rp-mini-btn"
                        onClick={() => {
                          setSelectedSourceKeys(new Set());
                          setShowSelectedDrawer(false);
                        }}
                      >
                        一键清空
                      </button>
                    </div>
                  ) : (
                    <small className="rp-source-hint">
                      至少勾选 1 项来源（建议混选 2 项以上进行跨源对比汇总）
                    </small>
                  )}
                </div>

                <button
                  type="button"
                  className="primary"
                  disabled={estimatingBatch || selectedSourceDetails.length === 0}
                  onClick={() => void openBatchCompileConfirm()}
                  title="将当前跨分组勾选的所有知识库来源综合对比并编译为新知识库样本（消耗 Token，先弹出确认弹窗）"
                >
                  {estimatingBatch ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  <span>汇总编译为新知识库样本 ({selectedSourceDetails.length})</span>
                </button>
              </div>

              {showSelectedDrawer && selectedSourceDetails.length > 0 && (
                <div className="rp-selected-drawer">
                  {selectedSourceDetails.map((item) => {
                    const b = sourceKindBadge(item.kind);
                    return (
                      <span className={`rp-src-badge ${b.cls}`} key={item.key}>
                        <em>{b.label}</em>
                        <span title={item.meta ? `${item.title}（${item.meta}）` : item.title}>
                          {item.title}
                        </span>
                        <button
                          type="button"
                          className="rp-src-badge-del"
                          aria-label={`移除已选来源 ${item.title}`}
                          onClick={() => toggleSelectSource(item.kind, item.id)}
                        >
                          <X size={10} />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Generated Multi-Source Synthesis Samples */}
          {syntheses.length > 0 && (
            <div className="rp-doc-list">
              <div className="rp-section-head">
                <div>
                  <h4>已生成的汇总知识样本（{syntheses.length}）</h4>
                  <small>
                    已写入 SQLite FTS5 全文索引并保留多类型来源溯源徽章，勾选所属专题即可在检索与对话中命中引用。
                  </small>
                </div>
              </div>

              {syntheses.map((sample) => {
                const topicName =
                  overview?.topics.find((t) => t.id === sample.topicId)?.shortName ||
                  sample.topicId;
                const open = expandedSynthesisId === sample.id;
                const srcItems = getSampleSourceItems(sample);
                const isPickedForNext = selectedSourceKeys.has(
                  makeSourceKey('synthesis', sample.id),
                );
                return (
                  <article className="rp-doc-card is-synthesis-card" key={sample.id}>
                    <div className="rp-doc-top">
                      <div className="rp-doc-info">
                        <div className="rp-doc-title-row">
                          <span className="rp-layer-pill layer-synthesis">汇总知识样本</span>
                          <strong>{sample.title}</strong>
                          <span className="rp-hit-topic">{topicName}</span>
                          <span className="rp-cat-badge">{synthesisModeLabel(sample.mode)}</span>
                        </div>
                        <div className="rp-source-badges-row">
                          {srcItems.map((item) => {
                            const b = sourceKindBadge(item.kind);
                            return (
                              <span
                                className={`rp-src-badge ${b.cls}`}
                                key={`${item.kind}:${item.id}`}
                                title={item.meta ? `${item.title}（${item.meta}）` : item.title}
                              >
                                <em>{b.label}</em>
                                <span>{item.title}</span>
                              </span>
                            );
                          })}
                        </div>
                        <small>
                          综合 {srcItems.length} 项来源 · {sample.cards.length} 张对比卡片 · 模型：
                          {sample.model}
                        </small>
                      </div>
                      <div className="rp-doc-actions">
                        <button
                          type="button"
                          className={`rp-mini-btn ${isPickedForNext ? 'accent' : ''}`}
                          onClick={() => toggleSelectSource('synthesis', sample.id)}
                          title="将此汇总样本勾选加入下一次二次综合迭代"
                        >
                          <Check size={12} />
                          <span>{isPickedForNext ? '已选待再汇总' : '加入再汇总'}</span>
                        </button>
                        <button
                          type="button"
                          className="rp-mini-btn accent"
                          onClick={() => setExpandedSynthesisId(open ? null : sample.id)}
                        >
                          <Layers size={12} />
                          <span>
                            {open ? '收起汇总卡片' : `查看汇总样本 (${sample.cards.length})`}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="rp-mini-btn danger"
                          aria-label={`删除汇总样本 ${sample.title}`}
                          onClick={async () => {
                            if (!window.confirm(`确认删除汇总知识样本「${sample.title}」吗？`))
                              return;
                            try {
                              const res = await ideReq<{overview: KnowledgeOverview}>(
                                `/knowledge/syntheses/${encodeURIComponent(sample.id)}`,
                                undefined,
                                'DELETE',
                              );
                              onOverviewChange(res.overview);
                              onNotify(`已删除汇总知识样本「${sample.title}」。`);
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

          {/* Batch / Single Import Local Papers Form */}
          <div className="rp-section-card">
            <div className="rp-section-head">
              <div>
                <h4>批量导入本地论文 / 笔记（免费 0 Token）</h4>
                <small>
                  支持一次多选导入多篇 .pdf、.tex、.md、.txt；本地解析保留原文层，入库后即可在上方「已导入文献」勾选并与专著章节/专题卡混选汇总。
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
                  placeholder={
                    importFiles.length > 1 ? '批量导入自动使用各文件名' : '默认取文件名'
                  }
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
                多源汇总编译为新知识库样本（{batchEstimate.sources.length} 项来源）
              </h2>
              <button
                type="button"
                onClick={() => setBatchEstimate(null)}
                disabled={startingBatch}
                aria-label="关闭多源汇总确认弹窗"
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
                  参与来源总字数 {batchEstimate.totalRawChars.toLocaleString()} 字 → 抽取综合输入{' '}
                  {batchEstimate.totalInputChars.toLocaleString()} 字 · 预估输入约{' '}
                  <b>{batchEstimate.estimatedInputTokens.toLocaleString()}</b> Tokens + 输出约{' '}
                  <b>{batchEstimate.estimatedOutputTokens.toLocaleString()}</b> Tokens（合计约{' '}
                  <b>{batchEstimate.estimatedTotalTokens.toLocaleString()}</b> Tokens）
                </small>
              </div>
            </div>

            <div className="rp-batch-doc-table">
              <div className="rp-batch-doc-table-head">
                <span>参与汇总的来源清单（每条结论将强制标注对应专著页码 / 专题卡 / 论文出处）</span>
                <span>提取字数</span>
              </div>
              {batchEstimate.sources.map((src, idx) => {
                const b = sourceKindBadge(src.kind);
                return (
                  <div className="rp-batch-doc-row" key={`${src.kind}:${src.id}`}>
                    <span className="rp-batch-src-cell">
                      <b>#{idx + 1}</b>
                      <span className={`rp-src-pill ${b.cls}`}>{src.kindLabel || b.label}</span>
                      <span className="rp-batch-src-title">{src.title}</span>
                      {src.meta && <small>({src.meta})</small>}
                    </span>
                    <small>
                      {src.excerptChars.toLocaleString()} / {src.charCount.toLocaleString()} 字
                    </small>
                  </div>
                );
              })}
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
