import {useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  FileCode2,
  Languages,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import MarkdownMessage from './MarkdownMessage';

export type SkillLang = 'zh' | 'en';

export type ResearchSkill = {
  id: string;
  name: string;
  nameEn?: string;
  description: string;
  descriptionEn?: string;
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
  const [showImport, setShowImport] = useState(false);
  const [importName, setImportName] = useState('');
  const [importDesc, setImportDesc] = useState('');
  const [importContent, setImportContent] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  const [translateEst, setTranslateEst] = useState<TranslateEstimate | null>(null);
  const [translating, setTranslating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedSkill = skills.find((s) => s.id === selectedId) || null;
  const enabledCount = skills.filter((s) => s.enabled).length;

  useEffect(() => {
    if (skills.length === 0) {
      void ideReq<{skills: ResearchSkill[]}>('/skills')
        .then((d) => onSkillsChange(d.skills))
        .catch((e) => setError((e as Error).message));
    }
  }, []);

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
          ? `已启用「${skill.name}」，将作为写作/审查文本规范注入 Agent 对话。`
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
      if (selectedId === skill.id) setSelectedId(null);
      onNotify(`已删除自定义 SKILL「${skill.name}」。`);
    } catch (e) {
      setError((e as Error).message);
    }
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
        content: importContent,
        fileName: importFileName || undefined,
        enabled: true,
      });
      onSkillsChange(res.skills);
      setImportName('');
      setImportDesc('');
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

  return (
    <div className="research-panel-wrap">
      <div className="rp-header">
        <div className="rp-title-block">
          <div className="rp-title-row">
            <Sparkles size={16} />
            <h3>科研 Skills（已启用 {enabledCount}）</h3>
          </div>
          <p className="rp-subtitle">
            启用的 SKILL 自动注入对话/写作/润色提示词；原文受保护绝不被翻译覆盖，且不授予任何宿主执行权限。
          </p>
        </div>
        <div className="rp-header-actions">
          {selectedSkill ? (
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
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
              <span>导入 SKILL</span>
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

      {showImport && !selectedSkill && (
        <div className="rp-section-card">
          <div className="rp-section-head">
            <div>
              <h4>导入自定义 SKILL（SKILL.md / .md / .txt 或直接粘贴）</h4>
              <small>保存后原文永久锁定不可被翻译覆盖，可随时切换查看原文与双语译文。</small>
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
                placeholder="例如：IEEE Response Letter 写作规范"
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
              </div>
              <p>
                {viewMode === 'en' && selectedSkill.descriptionEn
                  ? selectedSkill.descriptionEn
                  : selectedSkill.description}
              </p>
              <div className="rp-skill-submeta">
                {selectedSkill.fileName && (
                  <span>
                    <FileCode2 size={12} /> {selectedSkill.fileName}
                  </span>
                )}
                <span>
                  原文语言：{selectedSkill.originalLanguage === 'zh' ? '中文' : 'English'}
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

          {/* Original / 中文 / English 3-way switcher */}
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
            <span className="rp-original-guard">
              <ShieldCheck size={12} /> 原文不可覆盖
            </span>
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
                <h4>
                  暂无{viewMode === 'zh' ? '中文' : 'English'}译文
                </h4>
                <p>
                  该导入 SKILL 当前仅包含{selectedSkill.originalLanguage === 'zh' ? '中文' : '英文'}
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
        </div>
      ) : (
        <div className="rp-skill-list">
          {skills.map((skill) => (
            <article
              key={skill.id}
              className={`rp-skill-card ${skill.enabled ? 'is-enabled' : ''}`}
            >
              <div
                className="rp-skill-card-main"
                role="button"
                tabIndex={0}
                onClick={() => {
                  setSelectedId(skill.id);
                  setViewMode('original');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(skill.id);
                    setViewMode('original');
                  }
                }}
              >
                <div className="rp-skill-title-row">
                  <strong>{skill.name}</strong>
                  <span className={`rp-source-badge ${skill.source}`}>{skill.sourceBadge}</span>
                  {(skill.translations.zh || skill.originalLanguage === 'zh') &&
                    (skill.translations.en || skill.originalLanguage === 'en') && (
                      <span className="rp-bilingual-badge">中 / EN</span>
                    )}
                </div>
                <p>{skill.description}</p>
              </div>

              <div className="rp-skill-card-actions">
                <button
                  type="button"
                  className={`rp-enable-pill ${skill.enabled ? 'on' : 'off'}`}
                  onClick={() => void toggleEnabled(skill)}
                  aria-pressed={skill.enabled}
                >
                  {skill.enabled ? '已启用' : '启用'}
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
          ))}

          <div className="rp-security-footer">
            <ShieldCheck size={14} />
            <span>
              安全边界：所有 SKILL 仅作为文本写作与审查规范注入提示词，绝不授予额外系统权限、绝不绕过只读模式与人工审批。
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
