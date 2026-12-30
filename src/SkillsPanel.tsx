import {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Edit3,
  FileCode2,
  Files,
  Languages,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import MarkdownMessage from './MarkdownMessage';

export type SkillLoaderSettings = {
  mode: 'auto' | 'manual';
  maxAutoSkills: number;
  promptLang: 'zh' | 'en' | 'original';
};

export type SkillCatalogueEntry = {
  id: string;
  handle: string;
  name: string;
  nameEn?: string;
  trigger: string;
  triggerEn: string;
  enabled: boolean;
  source: 'builtin' | 'user';
  estimatedTokens: number;
  l1Tokens: number;
  references: {id: string; title: string; summary: string; tokens: number}[];
};

type LoaderPreview = {
  mode: 'auto' | 'manual';
  l1Tokens: number;
  totalTokens: number;
  loaded: {id: string; handle: string; name: string; tokens: number; trigger: string; score?: number; matched?: string[]}[];
  skipped: {id: string; handle: string; name: string; reason: string}[];
};

export type SkillLang = 'zh' | 'en';

export type ResearchSkill = {
  id: string;
  name: string;
  nameEn?: string;
  description: string;
  descriptionEn?: string;
  category?: string;
  tags?: string[];
  source: 'builtin' | 'user';
  sourceBadge: string;
  fileName?: string;
  enabled: boolean;
  originalLanguage: SkillLang;
  originalContent: string;
  translations: {
    zh?: {text: string; generatedAt: string; model: string; builtin?: boolean};
    en?: {text: string; generatedAt: string; model: string; builtin?: boolean};
  };
  charCount?: number;
  estimatedTokens?: number;
  createdAt: string;
  updatedAt: string;
};

type TranslateEstimate = {
  skillId: string;
  targetLang: SkillLang;
  charCount: number;
  estimatedTokens: number;
  alreadyCached: boolean;
  modelReady: boolean;
  modelLabel: string;
  modelMessage: string;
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

function estimateTokensClient(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const rest = Math.max(0, text.length - cjk);
  return Math.max(1, Math.ceil(cjk * 1.4 + rest / 4));
}

function getDisplayedText(skill: ResearchSkill, viewMode: 'original' | 'zh' | 'en'): string | null {
  if (viewMode === 'original') return skill.originalContent;
  if (skill.translations[viewMode]?.text) return skill.translations[viewMode]!.text;
  if (skill.originalLanguage === viewMode) return skill.originalContent;
  return null;
}

export default function SkillsPanel({
  skills,
  onSkillsChange,
  onOpenModelSettings,
  onNotify,
}: {
  skills: ResearchSkill[];
  onSkillsChange: (next: ResearchSkill[]) => void;
  onOpenModelSettings: () => void;
  onNotify: (msg: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'original' | 'zh' | 'en'>('original');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [showImport, setShowImport] = useState(false);
  const [importName, setImportName] = useState('');
  const [importDesc, setImportDesc] = useState('');
  const [importCategory, setImportCategory] = useState('自定义');
  const [importTags, setImportTags] = useState('');
  const [importContent, setImportContent] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importing, setImporting] = useState(false);

  // Edit mode for user skills
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editCategory, setEditCategory] = useState('自定义');
  const [editTags, setEditTags] = useState('');
  const [editContent, setEditContent] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [copied, setCopied] = useState(false);

  const [error, setError] = useState('');
  const [loader, setLoader] = useState<SkillLoaderSettings | null>(null);
  const [catalogue, setCatalogue] = useState<SkillCatalogueEntry[]>([]);
  const [previewQuery, setPreviewQuery] = useState('');
  const [preview, setPreview] = useState<LoaderPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [translateEst, setTranslateEst] = useState<TranslateEstimate | null>(null);
  const [translating, setTranslating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedSkill = skills.find((s) => s.id === selectedId) || null;
  const enabledSkills = useMemo(() => skills.filter((s) => s.enabled), [skills]);
  const enabledCount = enabledSkills.length;
  const enabledTotalTokens = useMemo(
    () =>
      enabledSkills.reduce(
        (sum, s) => sum + (s.estimatedTokens ?? estimateTokensClient(s.originalContent)),
        0,
      ),
    [enabledSkills],
  );

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of skills) {
      if (s.category) set.add(s.category);
    }
    return ['all', 'enabled', ...set];
  }, [skills]);

  const filteredSkills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return skills.filter((s) => {
      if (categoryFilter === 'enabled' && !s.enabled) return false;
      if (categoryFilter !== 'all' && categoryFilter !== 'enabled' && s.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        s.name,
        s.nameEn || '',
        s.description,
        s.descriptionEn || '',
        s.category || '',
        ...(s.tags || []),
        s.sourceBadge,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [skills, searchQuery, categoryFilter]);

  useEffect(() => {
    if (skills.length === 0) {
      void ideReq<{skills: ResearchSkill[]}>('/skills')
        .then((d) => onSkillsChange(d.skills))
        .catch((e) => setError((e as Error).message));
    }
    void ideReq<{settings: SkillLoaderSettings; catalogue: SkillCatalogueEntry[]}>('/skills/loader')
      .then((d) => {
        setLoader(d.settings);
        setCatalogue(d.catalogue);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  const patchLoader = async (patch: Partial<SkillLoaderSettings>) => {
    setError('');
    try {
      const d = await ideReq<{settings: SkillLoaderSettings; catalogue: SkillCatalogueEntry[]}>(
        '/skills/loader',
        {...loader, ...patch},
        'PUT',
      );
      setLoader(d.settings);
      setCatalogue(d.catalogue);
      onNotify(
        d.settings.mode === 'auto'
          ? '已切换为自动匹配：按当前任务按需加载 SKILL 正文。'
          : '已切换为手动模式：只注入你手动启用的 SKILL。',
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const runPreview = async () => {
    setPreviewBusy(true);
    setError('');
    try {
      setPreview(await ideReq<LoaderPreview>('/skills/preview', {query: previewQuery}));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPreviewBusy(false);
    }
  };

  const l1TotalTokens = catalogue.reduce((sum, c) => sum + c.l1Tokens, 0);

  // Fetch translation estimate when user switches to a missing target language
  useEffect(() => {
    setTranslateEst(null);
    if (!selectedSkill) return;
    if (viewMode === 'original') return;
    const hasCached = Boolean(selectedSkill.translations[viewMode]?.text);
    const sameAsOriginal = selectedSkill.originalLanguage === viewMode;
    if (hasCached || sameAsOriginal) return;

    let cancelled = false;
    void ideReq<TranslateEstimate>(
      `/skills/${encodeURIComponent(selectedSkill.id)}/translate-estimate?targetLang=${viewMode}`,
    )
      .then((est) => {
        if (!cancelled) setTranslateEst(est);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedSkill?.id, viewMode, selectedSkill?.updatedAt]);

  const openSkillDetail = (skill: ResearchSkill) => {
    setSelectedId(skill.id);
    setViewMode('original');
    setEditing(false);
    setError('');
  };

  const startEditSkill = (skill: ResearchSkill) => {
    setEditName(skill.name);
    setEditDesc(skill.description);
    setEditCategory(skill.category || '自定义');
    setEditTags((skill.tags || []).join(', '));
    setEditContent(skill.originalContent);
    setEditing(true);
    setError('');
  };

  const toggleEnabled = async (skill: ResearchSkill) => {
    setError('');
    try {
      const res = await ideReq<{skills: ResearchSkill[]}>(
        `/skills/${encodeURIComponent(skill.id)}/enabled`,
        {enabled: !skill.enabled},
        'PUT',
      );
      onSkillsChange(res.skills);
      onNotify(
        !skill.enabled
          ? `已强制常驻「${skill.name}」，每轮都会注入正文（不再依赖自动匹配）。`
          : `已停用「${skill.name}」。`,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const deleteSkill = async (skill: ResearchSkill) => {
    if (!window.confirm(`确认删除自定义 SKILL「${skill.name}」吗？`)) return;
    setError('');
    try {
      const res = await ideReq<{skills: ResearchSkill[]}>(
        `/skills/${encodeURIComponent(skill.id)}`,
        undefined,
        'DELETE',
      );
      onSkillsChange(res.skills);
      if (selectedId === skill.id) {
        setSelectedId(null);
        setEditing(false);
      }
      onNotify(`已删除自定义 SKILL「${skill.name}」。`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleDuplicate = async (skill: ResearchSkill) => {
    setDuplicating(true);
    setError('');
    try {
      const res = await ideReq<{skill: ResearchSkill; skills: ResearchSkill[]}>(
        `/skills/${encodeURIComponent(skill.id)}/duplicate`,
        {},
      );
      onSkillsChange(res.skills);
      setSelectedId(res.skill.id);
      setViewMode('original');
      setEditing(true);
      setEditName(res.skill.name);
      setEditDesc(res.skill.description);
      setEditCategory(res.skill.category || '自定义');
      setEditTags((res.skill.tags || []).join(', '));
      setEditContent(res.skill.originalContent);
      onNotify(`已复制「${skill.name}」为可编辑副本「${res.skill.name}」，可按课题组习惯自由微调。`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDuplicating(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!selectedSkill) return;
    if (!editName.trim() || !editContent.trim()) {
      setError('SKILL 名称与正文内容不能为空。');
      return;
    }
    setSavingEdit(true);
    setError('');
    try {
      const res = await ideReq<{skill: ResearchSkill; skills: ResearchSkill[]}>(
        `/skills/${encodeURIComponent(selectedSkill.id)}`,
        {
          name: editName.trim(),
          description: editDesc.trim(),
          category: editCategory.trim() || '自定义',
          tags: editTags,
          content: editContent,
        },
        'PUT',
      );
      onSkillsChange(res.skills);
      setEditing(false);
      setViewMode('original');
      onNotify(`已保存对「${res.skill.name}」的修改。`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCopyDisplayed = async (skill: ResearchSkill) => {
    const text = getDisplayedText(skill, viewMode);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      onNotify('已复制当前视图的 SKILL 正文到剪贴板。');
    } catch {
      setError('复制失败，请检查浏览器剪贴板权限。');
    }
  };

  const handleExportMd = (skill: ResearchSkill) => {
    const text = getDisplayedText(skill, viewMode) || skill.originalContent;
    const suffix = viewMode === 'original' ? '' : `.${viewMode}`;
    const safeBase = (skill.fileName || skill.name)
      .replace(/\.md$/i, '')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .slice(0, 80);
    const fileName = `${safeBase}${suffix}.md`;
    const blob = new Blob([text], {type: 'text/markdown;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(`已导出 Markdown 文件：${fileName}`);
  };

  const handleFilePick = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      setImportFileName(file.name);
      setImportContent(text);
      if (!importName.trim()) {
        setImportName(file.name.replace(/\.(skill\.)?(md|txt)$/i, ''));
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleCreateSkill = async () => {
    if (!importContent.trim()) {
      setError('请上传本地 SKILL.md / .md / .txt 文件或粘贴 SKILL 文本。');
      return;
    }
    setImporting(true);
    setError('');
    try {
      const res = await ideReq<{skill: ResearchSkill; skills: ResearchSkill[]}>('/skills', {
        name: importName.trim() || undefined,
        description: importDesc.trim() || undefined,
        category: importCategory.trim() || '自定义',
        tags: importTags || undefined,
        content: importContent,
        fileName: importFileName || undefined,
        enabled: true,
      });
      onSkillsChange(res.skills);
      setImportName('');
      setImportDesc('');
      setImportCategory('自定义');
      setImportTags('');
      setImportContent('');
      setImportFileName('');
      if (fileRef.current) fileRef.current.value = '';
      setShowImport(false);
      setSelectedId(res.skill.id);
      setViewMode('original');
      onNotify(`已导入自定义 SKILL「${res.skill.name}」（原文已受保护保存并自动启用）。`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const handleTranslate = async (targetLang: SkillLang) => {
    if (!selectedSkill) return;
    setTranslating(true);
    setError('');
    try {
      const res = await ideReq<{skill: ResearchSkill; skills: ResearchSkill[]}>(
        `/skills/${encodeURIComponent(selectedSkill.id)}/translate`,
        {targetLang, confirm: true},
      );
      onSkillsChange(res.skills);
      onNotify(
        `已生成并缓存${targetLang === 'zh' ? '中文' : 'English'}译文；原始文本保持完全未改动。`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTranslating(false);
    }
  };

  const displayedText = selectedSkill ? getDisplayedText(selectedSkill, viewMode) : null;

  return (
    <div className="research-panel-wrap">
      <div className="rp-header">
        <div className="rp-title-block">
          <div className="rp-title-row">
            <Sparkles size={16} />
            <h3>科研 Skills（强制启用 {enabledCount} / {skills.length}）</h3>
          </div>
          <p className="rp-subtitle">
            渐进式三级加载：L1 目录常驻约 <b>{l1TotalTokens.toLocaleString()}</b> Token，L2 正文按任务匹配加载，
            L3 参考资料仅在正文指示时加载。手动强制启用的 {enabledCount} 项每轮固定注入约{' '}
            <b>{enabledTotalTokens.toLocaleString()}</b> Token。
          </p>
        </div>
        <div className="rp-header-actions">
          {selectedSkill ? (
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                setEditing(false);
                setError('');
              }}
            >
              <ArrowLeft size={14} />
              <span>返回列表</span>
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              onClick={() => {
                setShowImport((v) => !v);
                setError('');
              }}
            >
              <Plus size={14} />
              <span>导入 / 新建 SKILL</span>
            </button>
          )}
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

      {!selectedSkill && loader && (
        <section className="skill-loader-box">
          <div className="slb-head">
            <div>
              <strong>加载策略</strong>
              <p>
                自动模式下，模型只看到每个 SKILL 的一句话触发描述；命中当前任务时才把正文读进上下文。
              </p>
            </div>
            <div className="slb-mode">
              <button
                type="button"
                className={loader.mode === 'auto' ? 'active' : ''}
                onClick={() => void patchLoader({mode: 'auto'})}
              >
                自动匹配
              </button>
              <button
                type="button"
                className={loader.mode === 'manual' ? 'active' : ''}
                onClick={() => void patchLoader({mode: 'manual'})}
              >
                仅手动
              </button>
            </div>
          </div>

          <div className="slb-controls">
            <label>
              <span>每轮自动加载上限</span>
              <select
                value={loader.maxAutoSkills}
                disabled={loader.mode !== 'auto'}
                onChange={(e) => void patchLoader({maxAutoSkills: Number(e.target.value)})}
              >
                {[0, 1, 2, 3, 4, 5].map((v) => (
                  <option key={v} value={v}>
                    {v} 个
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>注入正文语言</span>
              <select
                value={loader.promptLang}
                onChange={(e) =>
                  void patchLoader({promptLang: e.target.value as SkillLoaderSettings['promptLang']})
                }
              >
                <option value="original">原文（中文）</option>
                <option value="zh">中文</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>

          <div className="slb-preview">
            <input
              value={previewQuery}
              placeholder="输入一句任务，预览本轮会加载哪些 SKILL 与 Token 开销"
              onChange={(e) => setPreviewQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void runPreview();
                }
              }}
            />
            <button type="button" disabled={previewBusy} onClick={() => void runPreview()}>
              {previewBusy ? <Loader2 size={13} className="spin" /> : <Search size={13} />}
              <span>预览</span>
            </button>
          </div>

          {preview && (
            <div className="slb-preview-result">
              <p>
                L1 目录 <b>{preview.l1Tokens}</b> + 正文{' '}
                <b>{(preview.totalTokens - preview.l1Tokens).toLocaleString()}</b> = 本轮共{' '}
                <b>{preview.totalTokens.toLocaleString()}</b> Token
              </p>
              <ul>
                {preview.loaded.length === 0 && <li className="muted">没有命中任何 SKILL，只付 L1 目录的钱。</li>}
                {preview.loaded.map((e) => (
                  <li key={e.id}>
                    <CheckCircle2 size={12} />
                    <code>{e.handle}</code>
                    <span>
                      {e.trigger === 'manual-on' ? '手动启用' : `自动匹配（分 ${e.score ?? 0}）`}
                      {e.matched && e.matched.length > 0 ? ` · 命中 ${e.matched.slice(0, 3).join('、')}` : ''}
                    </span>
                    <em>{e.tokens.toLocaleString()} token</em>
                  </li>
                ))}
                {preview.skipped.map((e) => (
                  <li key={e.id} className="muted">
                    <X size={12} />
                    <code>{e.handle}</code>
                    <span>{e.reason}</span>
                    <em>0 token</em>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <details className="slb-catalogue">
            <summary>L1 目录内容（模型每轮都能看到这些触发描述）</summary>
            <ul>
              {catalogue.map((c) => (
                <li key={c.id}>
                  <code>{c.handle}</code>
                  <span>{c.trigger}</span>
                  <em>
                    L1 {c.l1Tokens} / L2 {c.estimatedTokens.toLocaleString()} token
                    {c.references.length > 0 && ` / L3 ×${c.references.length}`}
                  </em>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      {showImport && !selectedSkill && (
        <div className="rp-section-card">
          <div className="rp-section-head">
            <div>
              <h4>导入或新建自定义 SKILL（SKILL.md / .md / .txt）</h4>
              <small>保存后原文永久锁定不可被翻译覆盖，随时可编辑、导出或按需生成双语译文。</small>
            </div>
            <button
              type="button"
              className="icon-inline-clear"
              onClick={() => setShowImport(false)}
            >
              <X size={14} />
            </button>
          </div>

          <div className="rp-import-grid">
            <label>
              <span>从本机选择文件（可选）</span>
              <input
                ref={fileRef}
                type="file"
                accept=".md,.txt,.markdown"
                onChange={(e) => void handleFilePick(e.target.files?.[0] || null)}
              />
            </label>
            <label>
              <span>SKILL 名称（可选，默认提取标题/文件名）</span>
              <input
                value={importName}
                onChange={(e) => setImportName(e.target.value)}
                placeholder="例如：课题组 IEEE TWC 润色规范"
              />
            </label>
            <label>
              <span>分类</span>
              <select value={importCategory} onChange={(e) => setImportCategory(e.target.value)}>
                <option value="自定义">自定义</option>
                <option value="写作润色">写作润色</option>
                <option value="技术自查">技术自查</option>
                <option value="审稿回复">审稿回复</option>
                <option value="LaTeX 排版">LaTeX 排版</option>
                <option value="仿真分析">仿真分析</option>
              </select>
            </label>
            <label>
              <span>适用场景标签（逗号分隔，可选）</span>
              <input
                value={importTags}
                onChange={(e) => setImportTags(e.target.value)}
                placeholder="例如：SWIPT, 公式检查, 审稿回复"
              />
            </label>
            <label className="full-span">
              <span>简要说明（可选）</span>
              <input
                value={importDesc}
                onChange={(e) => setImportDesc(e.target.value)}
                placeholder="一句话概括该 SKILL 适用的写作或审查场景"
              />
            </label>
            <label className="full-span">
              <span>SKILL 原始内容</span>
              <textarea
                className="rp-skill-textarea"
                value={importContent}
                onChange={(e) => setImportContent(e.target.value)}
                placeholder="在此粘贴 SKILL.md 内容，或通过上方文件选择器导入…"
              />
            </label>
          </div>

          <div className="rp-import-actions">
            <button type="button" onClick={() => setShowImport(false)}>
              取消
            </button>
            <button
              type="button"
              className="primary"
              disabled={importing || !importContent.trim()}
              onClick={() => void handleCreateSkill()}
            >
              {importing ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
              <span>保存并启用 SKILL</span>
            </button>
          </div>
        </div>
      )}

      {selectedSkill ? (
        <div className="rp-skill-detail">
          <div className="rp-skill-detail-head">
            <div className="rp-skill-detail-meta">
              <div className="rp-skill-title-row">
                <strong>
                  {viewMode === 'en' && selectedSkill.nameEn
                    ? selectedSkill.nameEn
                    : selectedSkill.name}
                </strong>
                <span className={`rp-source-badge ${selectedSkill.source}`}>
                  {selectedSkill.sourceBadge}
                </span>
                {selectedSkill.category && (
                  <span className="rp-hit-topic">{selectedSkill.category}</span>
                )}
              </div>
              <p>
                {viewMode === 'en' && selectedSkill.descriptionEn
                  ? selectedSkill.descriptionEn
                  : selectedSkill.description}
              </p>
              {selectedSkill.tags && selectedSkill.tags.length > 0 && (
                <div className="rp-tag-row">
                  {selectedSkill.tags.map((tag) => (
                    <span className="rp-skill-tag" key={tag}>
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
              <div className="rp-skill-submeta">
                {selectedSkill.fileName && (
                  <span>
                    <FileCode2 size={12} /> {selectedSkill.fileName}
                  </span>
                )}
                <span>
                  原文：{selectedSkill.originalLanguage === 'zh' ? '中文' : 'English'}
                </span>
                <span>
                  <Cpu size={12} /> 约{' '}
                  <b>
                    {(
                      selectedSkill.estimatedTokens ??
                      estimateTokensClient(selectedSkill.originalContent)
                    ).toLocaleString()}
                  </b>{' '}
                  Tokens（
                  {(selectedSkill.charCount ?? selectedSkill.originalContent.length).toLocaleString()}{' '}
                  字）
                </span>
              </div>
            </div>

            <div className="rp-skill-detail-controls">
              <button
                type="button"
                className={`rp-enable-pill ${selectedSkill.enabled ? 'on' : 'off'}`}
                onClick={() => void toggleEnabled(selectedSkill)}
              >
                <CheckCircle2 size={13} />
                <span>{selectedSkill.enabled ? '已启用' : '未启用'}</span>
              </button>
              <button
                type="button"
                className="rp-mini-btn accent"
                disabled={duplicating}
                onClick={() => void handleDuplicate(selectedSkill)}
                title="克隆一份用户可自由编辑的副本，方便按课题组习惯微调"
              >
                {duplicating ? <Loader2 size={12} className="spin" /> : <Files size={12} />}
                <span>复制为可编辑副本</span>
              </button>
              {selectedSkill.source === 'user' && !editing && (
                <button
                  type="button"
                  className="rp-mini-btn"
                  onClick={() => startEditSkill(selectedSkill)}
                >
                  <Edit3 size={12} />
                  <span>编辑</span>
                </button>
              )}
              {selectedSkill.source === 'user' && (
                <button
                  type="button"
                  className="rp-mini-btn danger"
                  onClick={() => void deleteSkill(selectedSkill)}
                >
                  <Trash2 size={12} /> 删除
                </button>
              )}
            </div>
          </div>

          {editing && selectedSkill.source === 'user' ? (
            <div className="rp-section-card">
              <div className="rp-section-head">
                <div>
                  <h4>编辑自定义 SKILL</h4>
                  <small>保存后会更新原文正文并重新计算预估 Token 占用。</small>
                </div>
              </div>
              <div className="rp-import-grid">
                <label>
                  <span>名称</span>
                  <input value={editName} onChange={(e) => setEditName(e.target.value)} />
                </label>
                <label>
                  <span>分类</span>
                  <input value={editCategory} onChange={(e) => setEditCategory(e.target.value)} />
                </label>
                <label className="full-span">
                  <span>适用场景标签（逗号分隔）</span>
                  <input value={editTags} onChange={(e) => setEditTags(e.target.value)} />
                </label>
                <label className="full-span">
                  <span>简要说明</span>
                  <input value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
                </label>
                <label className="full-span">
                  <span>SKILL 正文（Markdown）</span>
                  <textarea
                    className="rp-skill-textarea rp-skill-textarea-lg"
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                  />
                </label>
              </div>
              <div className="rp-import-actions">
                <button type="button" disabled={savingEdit} onClick={() => setEditing(false)}>
                  取消编辑
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={savingEdit || !editName.trim() || !editContent.trim()}
                  onClick={() => void handleSaveEdit()}
                >
                  {savingEdit ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                  <span>保存修改</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Original / 中文 / English 3-way switcher + Copy / Export actions */}
              <div className="rp-lang-bar">
                <div className="rp-lang-label">
                  <Languages size={14} />
                  <span>语言视图</span>
                </div>
                <div className="rp-seg-group" role="tablist" aria-label="SKILL 语言切换">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'original'}
                    className={viewMode === 'original' ? 'active' : ''}
                    onClick={() => setViewMode('original')}
                  >
                    原文
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'zh'}
                    className={viewMode === 'zh' ? 'active' : ''}
                    onClick={() => setViewMode('zh')}
                  >
                    中文
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'en'}
                    className={viewMode === 'en' ? 'active' : ''}
                    onClick={() => setViewMode('en')}
                  >
                    English
                  </button>
                </div>

                <div className="rp-lang-tools">
                  {displayedText && (
                    <>
                      <button
                        type="button"
                        className="rp-mini-btn"
                        onClick={() => void handleCopyDisplayed(selectedSkill)}
                        title="一键复制当前语言正文"
                      >
                        {copied ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copied ? '已复制' : '复制正文'}</span>
                      </button>
                      <button
                        type="button"
                        className="rp-mini-btn"
                        onClick={() => handleExportMd(selectedSkill)}
                        title="导出当前语言正文为 .md 文件"
                      >
                        <Download size={12} />
                        <span>导出 .md</span>
                      </button>
                    </>
                  )}
                  <span className="rp-original-guard">
                    <ShieldCheck size={12} /> 原文不可覆盖
                  </span>
                </div>
              </div>

              <div className="rp-skill-body">
                {viewMode === 'original' ? (
                  <>
                    <div className="rp-view-banner">
                      当前显示：<strong>原文</strong>（受保护原始文本，任何翻译均单独缓存，绝不覆盖此内容）
                    </div>
                    <div className="rp-markdown-box">
                      <MarkdownMessage text={selectedSkill.originalContent} />
                    </div>
                  </>
                ) : selectedSkill.translations[viewMode]?.text ? (
                  <>
                    <div className="rp-view-banner">
                      当前显示：<strong>{viewMode === 'zh' ? '中文版' : 'English'}</strong>（
                      {selectedSkill.translations[viewMode]?.builtin
                        ? '内置双语原稿'
                        : `模型缓存译文 · ${selectedSkill.translations[viewMode]?.model}`}
                      ，随时可切回「原文」）
                    </div>
                    <div className="rp-markdown-box">
                      <MarkdownMessage text={selectedSkill.translations[viewMode]!.text} />
                    </div>
                  </>
                ) : selectedSkill.originalLanguage === viewMode ? (
                  <>
                    <div className="rp-view-banner">
                      当前显示：<strong>原文内容</strong>（该 SKILL 原文即为
                      {viewMode === 'zh' ? '中文' : 'English'}）
                    </div>
                    <div className="rp-markdown-box">
                      <MarkdownMessage text={selectedSkill.originalContent} />
                    </div>
                  </>
                ) : (
                  <div className="rp-untranslated-box">
                    <Languages size={22} />
                    <h4>暂无{viewMode === 'zh' ? '中文' : 'English'}译文</h4>
                    <p>
                      该导入 SKILL 当前仅包含
                      {selectedSkill.originalLanguage === 'zh' ? '中文' : '英文'}
                      原文；系统绝不假装已翻译，也绝不会覆盖你的原文。
                    </p>
                    {translateEst && (
                      <div className="rp-translate-est">
                        <Cpu size={14} />
                        <span>
                          预估消耗：约 <b>{translateEst.estimatedTokens.toLocaleString()}</b> Tokens（
                          {translateEst.charCount.toLocaleString()} 字符 · 模型：{translateEst.modelLabel}）
                        </span>
                      </div>
                    )}
                    {translateEst && !translateEst.modelReady ? (
                      <div className="rp-alert error">
                        <AlertTriangle size={14} />
                        <span>{translateEst.modelMessage}</span>
                        <button
                          type="button"
                          className="rp-mini-btn"
                          onClick={onOpenModelSettings}
                        >
                          配置模型
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="primary"
                        disabled={translating}
                        onClick={() => void handleTranslate(viewMode)}
                      >
                        {translating ? (
                          <Loader2 size={14} className="spin" />
                        ) : (
                          <Languages size={14} />
                        )}
                        <span>
                          {translating
                            ? '正在调用模型翻译并缓存…'
                            : `调用当前模型翻译为${viewMode === 'zh' ? '中文' : 'English'}并缓存（消耗少量 Token）`}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          {/* Search & Category Filter */}
          <div className="rp-skill-filter-wrap">
            <div className="rp-search-bar rp-search-compact">
              <Search size={14} className="rp-search-icon" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索 SKILL 名称、场景标签或关键词…"
                aria-label="搜索 SKILL"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="icon-inline-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="清空搜索"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="rp-seg-group rp-cat-pills">
              {categoryOptions.map((cat) => (
                <button
                  type="button"
                  key={cat}
                  className={categoryFilter === cat ? 'active' : ''}
                  onClick={() => setCategoryFilter(cat)}
                >
                  {cat === 'all' ? `全部 (${skills.length})` : cat === 'enabled' ? `已启用 (${enabledCount})` : cat}
                </button>
              ))}
            </div>
          </div>

          <div className="rp-skill-list">
            {filteredSkills.length === 0 ? (
              <div className="rp-empty-card">
                <Search size={16} />
                <div>
                  <strong>未找到匹配的 SKILL</strong>
                  <p>尝试清空关键词或切换全部分类，也可点击右上角新建课题组专属 SKILL。</p>
                </div>
              </div>
            ) : (
              filteredSkills.map((skill) => {
                const chars = skill.charCount ?? skill.originalContent.length;
                const tokens = skill.estimatedTokens ?? estimateTokensClient(skill.originalContent);
                return (
                  <article
                    key={skill.id}
                    className={`rp-skill-card ${skill.enabled ? 'is-enabled' : ''}`}
                  >
                    <div
                      className="rp-skill-card-main"
                      role="button"
                      tabIndex={0}
                      onClick={() => openSkillDetail(skill)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openSkillDetail(skill);
                        }
                      }}
                    >
                      <div className="rp-skill-title-row">
                        <strong>{skill.name}</strong>
                        <span className={`rp-source-badge ${skill.source}`}>
                          {skill.sourceBadge}
                        </span>
                        {skill.category && (
                          <span className="rp-hit-topic">{skill.category}</span>
                        )}
                        {(skill.translations.zh || skill.originalLanguage === 'zh') &&
                          (skill.translations.en || skill.originalLanguage === 'en') && (
                            <span className="rp-bilingual-badge">中 / EN</span>
                          )}
                      </div>
                      <p>{skill.description}</p>
                      <div className="rp-skill-card-meta">
                        <div className="rp-tag-row">
                          {(skill.tags || []).map((tag) => (
                            <span className="rp-skill-tag" key={tag}>
                              #{tag}
                            </span>
                          ))}
                        </div>
                        <span className="rp-token-badge">
                          <Cpu size={11} /> ~{tokens.toLocaleString()} tok · {chars.toLocaleString()} 字
                        </span>
                      </div>
                    </div>

                    <div className="rp-skill-card-actions">
                      <button
                        type="button"
                        className={`rp-enable-pill ${skill.enabled ? 'on' : 'off'}`}
                        onClick={() => void toggleEnabled(skill)}
                        aria-pressed={skill.enabled}
                        title={
                          skill.enabled
                            ? '每轮固定注入正文（跳过自动匹配）'
                            : '不强制注入；自动模式下按任务匹配时才加载'
                        }
                      >
                        {skill.enabled ? '常驻启用' : '强制启用'}
                      </button>
                      <button
                        type="button"
                        className="rp-mini-btn"
                        title="复制为可编辑副本"
                        aria-label={`复制 SKILL ${skill.name} 为可编辑副本`}
                        onClick={() => void handleDuplicate(skill)}
                      >
                        <Files size={12} />
                      </button>
                      {skill.source === 'user' && (
                        <button
                          type="button"
                          className="rp-mini-btn danger"
                          aria-label={`删除 SKILL ${skill.name}`}
                          onClick={() => void deleteSkill(skill)}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}

            <div className="rp-security-footer">
              <ShieldCheck size={14} />
              <span>
                安全边界：所有 SKILL 仅作为文本写作与审查规范注入提示词，绝不授予额外系统权限、绝不绕过只读模式与人工审批。
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
