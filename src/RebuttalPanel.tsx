import {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FileText,
  Loader2,
  MapPin,
  MessageSquareQuote,
  Plus,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {copyTextToClipboard} from './MarkdownMessage';
import ExportDialog from './ExportDialog';
import {groupByReviewer} from './reviewer-groups';
import type {RebuttalService} from '../server/rebuttal';

export type RebuttalStatus = 'todo' | 'draft' | 'done';

export type RebuttalLinkedLocation = {
  file: string;
  line: number;
  endLine: number;
  section?: string;
  snippet: string;
  score: number;
};

export type RebuttalItem = {
  id: string;
  roundId: string;
  projectId: string;
  reviewerLabel: string;
  commentIndex: string;
  sortOrder: number;
  originalComment: string;
  status: RebuttalStatus;
  manuscriptLocation: string;
  revisionSummary: string;
  responseDraft: string;
  linkedLocations: RebuttalLinkedLocation[];
  createdAt: string;
  updatedAt: string;
};

export type RebuttalRound = {
  id: string;
  projectId: string;
  title: string;
  journalName: string;
  manuscriptId: string;
  rawInput: string;
  createdAt: string;
  updatedAt: string;
  items: RebuttalItem[];
  stats: {
    total: number;
    todo: number;
    draft: number;
    done: number;
  };
};

type DraftEstimate = {
  itemId: string;
  reviewerLabel: string;
  commentIndex: string;
  linkedExcerptCount: number;
  knowledgeHitCount: number;
  hasRebuttalSkill: boolean;
  hasSymbols: boolean;
  inputChars: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedTotalTokens: number;
  modelReady: boolean;
  modelLabel: string;
  modelMessage: string;
  warningText: string;
};

async function ideReq<T = any>(path: string, body?: unknown, method?: string): Promise<T> {
  const r = await fetch('/api/ide' + path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}

function statusMeta(status: RebuttalStatus): {label: string; cls: string} {
  switch (status) {
    case 'done':
      return {label: '已完成', cls: 'st-done'};
    case 'draft':
      return {label: '草稿中', cls: 'st-draft'};
    case 'todo':
    default:
      return {label: '待处理', cls: 'st-todo'};
  }
}

type RegroupPreview = ReturnType<RebuttalService['previewRegroup']>;
type RegroupRow = RegroupPreview['rows'][number] & {remove?: boolean};

function RegroupDialog({preview, onCancel, onApplied}: {
  preview: RegroupPreview;
  onCancel: () => void;
  onApplied: (rounds: RebuttalRound[]) => void;
}) {
  const {round, version} = preview;
  const [rows, setRows] = useState<RegroupRow[]>(preview.rows);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const update = (index: number, patch: Partial<RegroupRow>) =>
    setRows((prev) => prev.map((row, i) => i === index ? {...row, ...patch} : row));
  const edits = rows.filter((row, i) => row.remove || row.reviewerLabel !== round.items[i].reviewerLabel ||
    row.originalComment !== round.items[i].originalComment);
  const kept = rows.filter((row) => !row.remove);
  const invalid = kept.some((row) => !row.reviewerLabel.trim() || !row.originalComment.trim());

  async function apply() {
    setSaving(true);
    try {
      const result = await ideReq<{rounds: RebuttalRound[]}>(`/rebuttal/rounds/${round.id}/regroup`, {
        projectId: round.projectId, version, confirm: true,
        edits: edits.map(({id, reviewerLabel, originalComment, remove}) => ({id, reviewerLabel, originalComment, remove})),
      });
      onApplied(result.rounds);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <section className="ide-modal reb-regroup" role="dialog" aria-modal="true" aria-labelledby="regroup-title">
        <div className="modal-title">
          <h2 id="regroup-title">重新分组预览 · {round.title}</h2>
          <button type="button" disabled={saving} onClick={onCancel} aria-label="关闭分组预览">×</button>
        </div>
        <p>仅为与导入原文唯一匹配的意见建议分组。可手动修改审稿人和正文，确认后保留原回复、进度、摘要和定位。</p>
        <div className="reb-regroup-list">
          {round.rawInput && <details><summary>查看导入原文</summary><pre>{round.rawInput}</pre></details>}
          {rows.map((row, i) => {
            const old = round.items[i];
            return (
              <fieldset key={row.id} disabled={saving}>
                <legend>{i + 1} · {old.reviewerLabel} · {old.commentIndex} · {statusMeta(old.status).label}</legend>
                {!row.matched && <strong>{row.headerOnly ? '仅含标题' : '原文或归属待核实'}，请手动核对</strong>}
                {row.canRemove && (
                  <label><input type="checkbox" checked={!!row.remove}
                    onChange={(e) => update(i, {remove: e.target.checked})} /> 移除此空标题条目</label>
                )}
                <div className="reb-regroup-fields">
                  <input aria-label={`第 ${i + 1} 条审稿人`} value={row.reviewerLabel} disabled={row.remove}
                    maxLength={60} onChange={(e) => update(i, {reviewerLabel: e.target.value})} />
                  <textarea aria-label={`第 ${i + 1} 条正文`} value={row.originalComment} disabled={row.remove}
                    rows={3} onChange={(e) => update(i, {originalComment: e.target.value})} />
                </div>
                {(row.reviewerLabel !== old.reviewerLabel || row.originalComment !== old.originalComment) && (
                  <div>
                    {row.originalComment !== old.originalComment && <pre>原文：{old.originalComment}</pre>}
                    <button type="button" className="rp-link-btn" onClick={() => update(i, {
                      reviewerLabel: old.reviewerLabel, originalComment: old.originalComment, remove: false,
                    })}>保留原条目</button>
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
        <div className="modal-help" aria-live="polite">
          {kept.length} 条 · {[...groupByReviewer(kept)].map(([name, items]) => `${name} (${items.length})`).join(' · ')}
          {kept.length !== rows.length && ` · 将移除 ${rows.length - kept.length} 条空标题`}
          {invalid && ' · 请填写审稿人及意见正文'}
          {error && <div role="alert">{error}</div>}
        </div>
        <div className="modal-actions">
          <button type="button" disabled={saving} onClick={onCancel}>取消</button>
          <button type="button" className="primary" disabled={saving || !edits.length || invalid} onClick={() => void apply()}>
            确认修改 {edits.length} 条
          </button>
        </div>
      </section>
    </div>
  );
}

export default function RebuttalPanel({
  projectId,
  rounds,
  onRoundsChange,
  onJumpToLocation,
  onOpenModelSettings,
  onNotify,
}: {
  projectId: string;
  rounds: RebuttalRound[];
  onRoundsChange: (next: RebuttalRound[]) => void;
  onJumpToLocation: (file: string, line: number) => void;
  onOpenModelSettings: () => void;
  onNotify: (msg: string) => void;
}) {
  const [activeRoundId, setActiveRoundId] = useState<string>('');
  const [reviewerFilter, setReviewerFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | RebuttalStatus>('all');
  const [error, setError] = useState('');

  // New round form
  const [showNewRound, setShowNewRound] = useState(false);
  const [newRoundTitle, setNewRoundTitle] = useState('Major Revision R1');
  const [newRoundJournal, setNewRoundJournal] = useState('IEEE Trans. Wireless Commun.');
  const [newRoundMsId, setNewRoundMsId] = useState('');

  // Paste & Smart Split box
  const [showPasteBox, setShowPasteBox] = useState(true);
  const [pasteText, setPasteText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [regroup, setRegroup] = useState<RegroupPreview | null>(null);

  // Manual add item box
  const [showAddItem, setShowAddItem] = useState(false);
  const [newItemReviewer, setNewItemReviewer] = useState('Reviewer 1');
  const [newItemIndex, setNewItemIndex] = useState('');
  const [newItemComment, setNewItemComment] = useState('');

  // Per-item local edit buffers (for responsive typing before saving)
  const [editBuffers, setEditBuffers] = useState<
    Record<string, {manuscriptLocation: string; revisionSummary: string; responseDraft: string}>
  >({});
  const [locatingId, setLocatingId] = useState<string | null>(null);
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // AI Draft Token Confirmation Modal
  const [draftEstimate, setDraftEstimate] = useState<DraftEstimate | null>(null);
  const [draftGuidance, setDraftGuidance] = useState('');
  const [estimatingItemId, setEstimatingItemId] = useState<string | null>(null);
  const [draftingItemId, setDraftingItemId] = useState<string | null>(null);

  // Export preview modal
  const [fileExport, setFileExport] = useState<{title: string; markdown: string} | null>(null);
  const [exportPreview, setExportPreview] = useState<{
    fileName: string;
    mimeType: string;
    content: string;
    format: 'tex' | 'md';
  } | null>(null);
  const [exportCopied, setExportCopied] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    void ideReq<{rounds: RebuttalRound[]}>(
      '/rebuttal/rounds?projectId=' + encodeURIComponent(projectId),
    )
      .then((res) => onRoundsChange(res.rounds || []))
      .catch(() => {});
  }, [projectId]);

  useEffect(() => {
    if (rounds.length === 0) {
      setActiveRoundId('');
      setShowPasteBox(true);
      return;
    }
    if (!activeRoundId || !rounds.some((r) => r.id === activeRoundId)) {
      setActiveRoundId(rounds[0].id);
      if (rounds[0].items.length > 0) setShowPasteBox(false);
    }
  }, [rounds, activeRoundId]);

  const activeRound = useMemo(
    () => rounds.find((r) => r.id === activeRoundId) || rounds[0] || null,
    [rounds, activeRoundId],
  );

  // Sync edit buffers whenever activeRound items update from server
  useEffect(() => {
    if (!activeRound) return;
    setEditBuffers((prev) => {
      const next = {...prev};
      for (const item of activeRound.items) {
        next[item.id] = {
          manuscriptLocation: item.manuscriptLocation,
          revisionSummary: item.revisionSummary,
          responseDraft: item.responseDraft,
        };
      }
      return next;
    });
  }, [activeRound]);

  const reviewers = useMemo(() => groupByReviewer(activeRound?.items || []), [activeRound]);

  useEffect(() => {
    if (!reviewers.has(reviewerFilter)) setReviewerFilter('all');
  }, [reviewers, reviewerFilter]);

  const visibleItems = useMemo(() => {
    if (!activeRound) return [];
    const items = reviewerFilter === 'all' ? activeRound.items : reviewers.get(reviewerFilter) || [];
    return items.filter((it) => statusFilter === 'all' || it.status === statusFilter);
  }, [activeRound, reviewers, reviewerFilter, statusFilter]);

  async function previewRegroup() {
    if (!activeRound) return;
    if (activeRound.items.some((item) => {
      const buf = editBuffers[item.id];
      return buf && (buf.manuscriptLocation !== item.manuscriptLocation ||
        buf.responseDraft !== item.responseDraft || buf.revisionSummary !== item.revisionSummary);
    })) {
      setError('请先保存修改，再重新分组。');
      return;
    }
    setError('');
    try {
      setRegroup(await ideReq<RegroupPreview>(`/rebuttal/rounds/${activeRound.id}/regroup`, {projectId}));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const handleCreateRound = async () => {
    if (!projectId || !newRoundTitle.trim()) return;
    setError('');
    try {
      const res = await ideReq<{round: RebuttalRound; rounds: RebuttalRound[]}>(
        '/rebuttal/rounds',
        {
          projectId,
          title: newRoundTitle.trim(),
          journalName: newRoundJournal.trim(),
          manuscriptId: newRoundMsId.trim(),
        },
      );
      onRoundsChange(res.rounds);
      setActiveRoundId(res.round.id);
      setShowNewRound(false);
      setShowPasteBox(true);
      onNotify(`已创建返修轮次「${res.round.title}」。`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleDeleteRound = async () => {
    if (!projectId || !activeRound) return;
    if (!window.confirm(`确认删除返修轮次「${activeRound.title}」及其全部审稿意见吗？`)) return;
    setError('');
    try {
      const res = await ideReq<{rounds: RebuttalRound[]}>(
        `/rebuttal/rounds/${encodeURIComponent(activeRound.id)}?projectId=${encodeURIComponent(projectId)}`,
        undefined,
        'DELETE',
      );
      onRoundsChange(res.rounds);
      onNotify(`已删除返修轮次「${activeRound.title}」。`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleSmartParse = async () => {
    if (!projectId || !pasteText.trim()) return;
    setParsing(true);
    setError('');
    try {
      const res = await ideReq<{
        round: RebuttalRound;
        createdCount: number;
        rounds: RebuttalRound[];
      }>('/rebuttal/parse', {
        projectId,
        roundId: activeRound?.id,
        roundTitle: activeRound ? undefined : 'Major Revision R1',
        rawText: pasteText,
        autoLocate: true,
      });
      onRoundsChange(res.rounds);
      setActiveRoundId(res.round.id);
      setPasteText('');
      setShowPasteBox(false);
      setReviewerFilter('all');
      setStatusFilter('all');
      onNotify(`已本地 0 Token 智能拆条：共识别 ${res.createdCount} 条审稿意见并自动关联原稿段落。`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setParsing(false);
    }
  };

  const handleAddManualItem = async () => {
    if (!projectId || !activeRound || !newItemComment.trim()) return;
    setError('');
    try {
      const res = await ideReq<{rounds: RebuttalRound[]}>('/rebuttal/items', {
        projectId,
        roundId: activeRound.id,
        reviewerLabel: newItemReviewer.trim() || 'Reviewer 1',
        commentIndex: newItemIndex.trim() || undefined,
        originalComment: newItemComment.trim(),
      });
      onRoundsChange(res.rounds);
      setNewItemComment('');
      setNewItemIndex('');
      setShowAddItem(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const updateItemServer = async (
    itemId: string,
    patch: Partial<
      Pick<
        RebuttalItem,
        'status' | 'manuscriptLocation' | 'revisionSummary' | 'responseDraft' | 'originalComment'
      >
    >,
  ) => {
    if (!projectId) return;
    setSavingItemId(itemId);
    setError('');
    try {
      const res = await ideReq<{rounds: RebuttalRound[]}>(
        `/rebuttal/items/${encodeURIComponent(itemId)}`,
        {projectId, ...patch},
        'PUT',
      );
      onRoundsChange(res.rounds);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingItemId(null);
    }
  };

  const handleLocate = async (itemId: string) => {
    if (!projectId) return;
    setLocatingId(itemId);
    setError('');
    try {
      const res = await ideReq<{item: RebuttalItem; rounds: RebuttalRound[]}>(
        `/rebuttal/items/${encodeURIComponent(itemId)}/locate`,
        {projectId},
      );
      onRoundsChange(res.rounds);
      onNotify(
        res.item.linkedLocations.length > 0
          ? `已定位到 ${res.item.linkedLocations.length} 处相关原稿段落。`
          : '未在当前项目 .tex 文件中匹配到明显相关段落，可手动填写修改位置。',
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLocatingId(null);
    }
  };

  const handleOpenDraftEstimate = async (item: RebuttalItem) => {
    if (!projectId) return;
    // Persist any unsaved buffer fields first so AI draft sees the latest revisionSummary/location
    const buf = editBuffers[item.id];
    if (
      buf &&
      (buf.manuscriptLocation !== item.manuscriptLocation ||
        buf.revisionSummary !== item.revisionSummary ||
        buf.responseDraft !== item.responseDraft)
    ) {
      await updateItemServer(item.id, buf);
    }
    setEstimatingItemId(item.id);
    setError('');
    try {
      const est = await ideReq<DraftEstimate>(
        `/rebuttal/items/${encodeURIComponent(item.id)}/draft-estimate?projectId=${encodeURIComponent(projectId)}`,
      );
      setDraftGuidance('');
      setDraftEstimate(est);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEstimatingItemId(null);
    }
  };

  const handleConfirmDraft = async () => {
    if (!projectId || !draftEstimate) return;
    const itemId = draftEstimate.itemId;
    setDraftingItemId(itemId);
    setError('');
    try {
      const res = await ideReq<{item: RebuttalItem; rounds: RebuttalRound[]}>(
        `/rebuttal/items/${encodeURIComponent(itemId)}/draft`,
        {
          projectId,
          confirm: true,
          userGuidance: draftGuidance.trim() || undefined,
        },
      );
      onRoundsChange(res.rounds);
      setDraftEstimate(null);
      onNotify(`已为 ${res.item.reviewerLabel} · ${res.item.commentIndex} 生成英文 IEEE 回复草稿。`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDraftingItemId(null);
    }
  };

  const handleCancelDraft = async () => {
    if (!draftingItemId) return;
    try {
      await ideReq(`/rebuttal/items/${encodeURIComponent(draftingItemId)}/draft-cancel`, {
        projectId,
      });
    } catch {
      // ignore
    }
  };

  /** Hands the round's Markdown to the shared md/docx/pdf exporter. */
  const openFileExport = async () => {
    if (!activeRound) return;
    setError('');
    try {
      const res = await ideReq<{fileName: string; mimeType: string; content: string}>(
        `/rebuttal/rounds/${encodeURIComponent(activeRound.id)}/export?projectId=${encodeURIComponent(
          projectId,
        )}&format=md`,
      );
      setFileExport({
        title: `审稿回复 ${activeRound.title || activeRound.id}`,
        markdown: res.content,
      });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const handleExport = async (format: 'tex' | 'md') => {
    if (!projectId || !activeRound) return;
    setError('');
    try {
      const res = await ideReq<{fileName: string; mimeType: string; content: string}>(
        `/rebuttal/rounds/${encodeURIComponent(activeRound.id)}/export?projectId=${encodeURIComponent(projectId)}&format=${format}`,
      );
      setExportCopied(false);
      setExportPreview({...res, format});
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const triggerDownload = (fileName: string, mimeType: string, content: string) => {
    const blob = new Blob([content], {type: mimeType});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(`已下载 ${fileName}（未改动原论文目录）。`);
  };

  if (!projectId) {
    return (
      <div className="research-panel-wrap">
        <div className="rp-empty-card">
          <MessageSquareQuote size={18} />
          <div>
            <strong>请先打开一个本地论文项目</strong>
            <p>打开项目后，可粘贴审稿意见自动拆条、定位原稿段落、AI 起草英文回复并导出 Response_to_Reviewers.tex。</p>
          </div>
        </div>
      </div>
    );
  }

  const donePct =
    activeRound && activeRound.stats.total > 0
      ? Math.round((activeRound.stats.done / activeRound.stats.total) * 100)
      : 0;

  return (
    <div className="research-panel-wrap">
      <div className="rp-header">
        <div className="rp-title-block">
          <div className="rp-title-row">
            <MessageSquareQuote size={16} />
            <h3>IEEE 审稿回复（Rebuttal）</h3>
            {activeRound && (
              <span className="rp-status-pill ok">
                已完成 {activeRound.stats.done} / {activeRound.stats.total}
              </span>
            )}
          </div>
          <p className="rp-subtitle">
            本地 0 Token 智能拆条与原稿行号定位；AI 起草先展示 Token 预估并遵循 IEEE Rebuttal 规范；导出文件绝不静默写入原论文目录。
          </p>
        </div>

        <div className="rp-header-actions">
          <button
            type="button"
            className="rp-mini-btn"
            onClick={() => setShowPasteBox((v) => !v)}
          >
            <Scissors size={12} />
            <span>{showPasteBox ? '收起拆条' : '粘贴拆条'}</span>
          </button>
          {activeRound && activeRound.items.length > 0 && (
            <>
              <button
                type="button"
                className="rp-mini-btn accent"
                onClick={() => void handleExport('tex')}
                title="预览、复制或下载标准 IEEE Response_to_Reviewers.tex"
              >
                <FileCode2 size={12} />
                <span>导出 .tex</span>
              </button>
              <button
                type="button"
                className="rp-mini-btn"
                onClick={() => void handleExport('md')}
                title="预览、复制或下载 Markdown 审稿回复"
              >
                <FileText size={12} />
                <span>导出 .md</span>
              </button>
              <button
                type="button"
                className="rp-mini-btn"
                onClick={() => void openFileExport()}
                title="生成 Word (.docx) 或 PDF 文件并下载"
              >
                <Download size={12} />
                <span>生成 Word / PDF</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Round selector & progress strip */}
      <div className="reb-round-bar">
        <div className="reb-round-left">
          {rounds.length > 0 ? (
            <select
              aria-label="选择返修轮次"
              value={activeRound?.id || ''}
              onChange={(e) => {
                setActiveRoundId(e.target.value);
                setReviewerFilter('all');
                setStatusFilter('all');
              }}
            >
              {rounds.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}（{r.stats.done}/{r.stats.total}）
                </option>
              ))}
            </select>
          ) : (
            <span className="reb-round-empty">尚无返修轮次，可直接粘贴审稿意见自动创建</span>
          )}
          <button
            type="button"
            className="rp-mini-btn"
            onClick={() => setShowNewRound((v) => !v)}
          >
            <Plus size={12} />
            <span>新建轮次</span>
          </button>
          {activeRound && (
            <button
              type="button"
              className="rp-mini-btn danger"
              title="删除当前返修轮次"
              aria-label="删除当前返修轮次"
              onClick={() => void handleDeleteRound()}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>

        {activeRound && activeRound.stats.total > 0 && (
          <div className="reb-progress-wrap">
            <div className="rp-progress-track reb-progress-track">
              <div className="rp-progress-fill" style={{width: `${donePct}%`}} />
            </div>
            <small>
              待处理 {activeRound.stats.todo} · 草稿 {activeRound.stats.draft} · 完成{' '}
              {activeRound.stats.done}
            </small>
          </div>
        )}
      </div>

      {showNewRound && (
        <div className="rp-section-card">
          <div className="rp-import-grid">
            <label>
              <span>返修轮次名称</span>
              <input
                value={newRoundTitle}
                onChange={(e) => setNewRoundTitle(e.target.value)}
                placeholder="例如：Major Revision R1"
              />
            </label>
            <label>
              <span>投稿期刊（可选）</span>
              <input
                value={newRoundJournal}
                onChange={(e) => setNewRoundJournal(e.target.value)}
                placeholder="例如：IEEE TWC"
              />
            </label>
            <label className="full-span">
              <span>稿件编号 Manuscript ID（可选）</span>
              <input
                value={newRoundMsId}
                onChange={(e) => setNewRoundMsId(e.target.value)}
                placeholder="例如：TWC-2026-01234"
              />
            </label>
          </div>
          <div className="rp-import-actions">
            <button type="button" className="rp-mini-btn" onClick={() => setShowNewRound(false)}>
              取消
            </button>
            <button
              type="button"
              className="primary"
              disabled={!newRoundTitle.trim()}
              onClick={() => void handleCreateRound()}
            >
              创建轮次
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rp-alert error" role="alert">
          <AlertTriangle size={15} />
          <span>{error}</span>
          <button type="button" className="icon-inline-clear" onClick={() => setError('')}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* Smart Paste & Split Card */}
      {showPasteBox && (
        <div className="rp-section-card">
          <div className="rp-section-head">
            <div>
              <h4>粘贴审稿意见一键智能拆条（0 Token）</h4>
              <small>
                自动识别 Reviewer: 1 / Reviewer #2 / Associate Editor 及 Comment 1、Q1、1.、(1)、Major Comment 等结构，并自动检索当前项目 .tex 相关行号。
              </small>
            </div>
            <span className="rp-free-tag">0 Token</span>
          </div>
          <textarea
            className="reb-paste-textarea"
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={`粘贴完整审稿邮件，例如：\nReviewer 1:\nMajor Comment 1: Please clarify the coupled phase shift constraint in Section II-D...\nComment 2: How does the proposed AO algorithm scale with M and K?\n\nReviewer 2:\n1. Please compare with fixed-position antennas (FPA)...`}
            aria-label="粘贴审稿人意见原文"
          />
          <div className="rp-import-actions">
            {activeRound && activeRound.items.length > 0 && (
              <button
                type="button"
                className="rp-mini-btn"
                onClick={() => setShowPasteBox(false)}
              >
                收起
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={parsing || !pasteText.trim()}
              onClick={() => void handleSmartParse()}
            >
              {parsing ? <Loader2 size={14} className="spin" /> : <Scissors size={14} />}
              <span>{parsing ? '正在拆条并定位原稿…' : '一键智能拆条'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Filters & Add Item */}
      {activeRound && (
        <div className="rp-filter-bar">
          <div className="rp-card-filter-pills">
            <button
              type="button"
              className={`rp-filter-pill ${reviewerFilter === 'all' ? 'active' : ''}`}
              onClick={() => setReviewerFilter('all')}
            >
              全部审稿人 ({activeRound.items.length})
            </button>
            {[...reviewers].map(([rev, items]) => (
              <button
                key={rev}
                type="button"
                className={`rp-filter-pill ${reviewerFilter === rev ? 'active' : ''}`}
                onClick={() => setReviewerFilter(rev)}
              >
                {rev} ({items.length})
              </button>
            ))}
          </div>

          <div className="reb-filter-right">
            {activeRound.items.length > 0 && (
              <button type="button" className="rp-mini-btn" onClick={() => void previewRegroup()}
                disabled={Boolean(parsing || savingItemId || draftingItemId || locatingId)}>
                重新分组
              </button>
            )}
            <div className="rp-seg-group">
              {(
                [
                  {id: 'all', label: '全部'},
                  {id: 'todo', label: '待处理'},
                  {id: 'draft', label: '草稿中'},
                  {id: 'done', label: '已完成'},
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className={statusFilter === st.id ? 'active' : ''}
                  onClick={() => setStatusFilter(st.id)}
                >
                  {st.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="rp-mini-btn"
              onClick={() => setShowAddItem((v) => !v)}
            >
              <Plus size={12} />
              <span>加一条</span>
            </button>
          </div>
        </div>
      )}

      {showAddItem && activeRound && (
        <div className="rp-section-card">
          <div className="rp-import-grid">
            <label>
              <span>审稿人</span>
              <input
                value={newItemReviewer}
                onChange={(e) => setNewItemReviewer(e.target.value)}
                placeholder="Reviewer 1 / Associate Editor"
              />
            </label>
            <label>
              <span>条目编号（可选）</span>
              <input
                value={newItemIndex}
                onChange={(e) => setNewItemIndex(e.target.value)}
                placeholder="留空自动编号，如 Comment 3"
              />
            </label>
            <label className="full-span">
              <span>审稿意见原文</span>
              <textarea
                rows={3}
                value={newItemComment}
                onChange={(e) => setNewItemComment(e.target.value)}
                placeholder="输入单条审稿人意见…"
              />
            </label>
          </div>
          <div className="rp-import-actions">
            <button type="button" className="rp-mini-btn" onClick={() => setShowAddItem(false)}>
              取消
            </button>
            <button
              type="button"
              className="primary"
              disabled={!newItemComment.trim()}
              onClick={() => void handleAddManualItem()}
            >
              添加条目
            </button>
          </div>
        </div>
      )}

      {/* Rebuttal Item Cards */}
      {activeRound && visibleItems.length > 0 ? (
        <div className="reb-item-list">
          {visibleItems.map((item) => {
            const buf = editBuffers[item.id] || {
              manuscriptLocation: item.manuscriptLocation,
              revisionSummary: item.revisionSummary,
              responseDraft: item.responseDraft,
            };
            const isDirty =
              buf.manuscriptLocation !== item.manuscriptLocation ||
              buf.revisionSummary !== item.revisionSummary ||
              buf.responseDraft !== item.responseDraft;
            const st = statusMeta(item.status);
            return (
              <article className={`reb-item-card ${st.cls}`} key={item.id}>
                <div className="reb-item-head">
                  <div className="reb-item-tags">
                    <span className="rp-domain-pill abstract">{item.reviewerLabel}</span>
                    <strong className="reb-comment-idx">{item.commentIndex}</strong>
                  </div>
                  <div className="reb-item-actions">
                    <select
                      aria-label={`状态 ${item.reviewerLabel} ${item.commentIndex}`}
                      className={`reb-status-select ${st.cls}`}
                      value={item.status}
                      onChange={(e) =>
                        void updateItemServer(item.id, {status: e.target.value as RebuttalStatus})
                      }
                    >
                      <option value="todo">待处理</option>
                      <option value="draft">草稿中</option>
                      <option value="done">已完成</option>
                    </select>
                    <button
                      type="button"
                      className="rp-mini-btn"
                      disabled={locatingId === item.id}
                      onClick={() => void handleLocate(item.id)}
                      title="本地 0 Token 检索当前项目 .tex 相关段落"
                    >
                      {locatingId === item.id ? (
                        <Loader2 size={12} className="spin" />
                      ) : (
                        <MapPin size={12} />
                      )}
                      <span>定位原稿</span>
                    </button>
                    <button
                      type="button"
                      className="rp-mini-btn accent"
                      disabled={estimatingItemId === item.id || draftingItemId === item.id}
                      onClick={() => void handleOpenDraftEstimate(item)}
                      title="先计算 Token 预估并确认后，由 AI 起草英文 IEEE Point-to-Point 回复"
                    >
                      {estimatingItemId === item.id || draftingItemId === item.id ? (
                        <Loader2 size={12} className="spin" />
                      ) : (
                        <Sparkles size={12} />
                      )}
                      <span>AI 起草英文回复</span>
                    </button>
                    <button
                      type="button"
                      className="rp-mini-btn danger"
                      aria-label={`删除 ${item.reviewerLabel} ${item.commentIndex}`}
                      onClick={async () => {
                        if (!window.confirm('确认删除此条审稿意见吗？')) return;
                        try {
                          const res = await ideReq<{rounds: RebuttalRound[]}>(
                            `/rebuttal/items/${encodeURIComponent(item.id)}?projectId=${encodeURIComponent(projectId)}`,
                            undefined,
                            'DELETE',
                          );
                          onRoundsChange(res.rounds);
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <blockquote className="reb-comment-quote">{item.originalComment}</blockquote>

                {item.linkedLocations.length > 0 && (
                  <div className="reb-linked-row">
                    <span className="reb-linked-label">原稿定位：</span>
                    {item.linkedLocations.map((loc, idx) => (
                      <button
                        type="button"
                        key={`${loc.file}-${loc.line}-${idx}`}
                        className="rp-loc-btn"
                        title={`${loc.section || loc.file}\n${loc.snippet}`}
                        onClick={() => onJumpToLocation(loc.file, loc.line)}
                      >
                        {loc.file}:L{loc.line}
                        {loc.section ? ` · ${loc.section.slice(0, 26)}` : ''}
                      </button>
                    ))}
                  </div>
                )}

                <div className="reb-edit-fields">
                  <label>
                    <span>修改位置（如 Section III-B, Eq. (12)）</span>
                    <input
                      value={buf.manuscriptLocation}
                      onChange={(e) =>
                        setEditBuffers((prev) => ({
                          ...prev,
                          [item.id]: {...buf, manuscriptLocation: e.target.value},
                        }))
                      }
                      onBlur={() => {
                        if (buf.manuscriptLocation !== item.manuscriptLocation) {
                          void updateItemServer(item.id, {
                            manuscriptLocation: buf.manuscriptLocation,
                          });
                        }
                      }}
                      placeholder="例如：Section II-D, Eq. (6), Page 4"
                    />
                  </label>

                  <label>
                    <span>改动摘要 / 标蓝修订段落（将导出至 Response_to_Reviewers.tex）</span>
                    <textarea
                      rows={2}
                      value={buf.revisionSummary}
                      onChange={(e) =>
                        setEditBuffers((prev) => ({
                          ...prev,
                          [item.id]: {...buf, revisionSummary: e.target.value},
                        }))
                      }
                      onBlur={() => {
                        if (buf.revisionSummary !== item.revisionSummary) {
                          void updateItemServer(item.id, {revisionSummary: buf.revisionSummary});
                        }
                      }}
                      placeholder="记录你在原稿中实际修改/新增的段落或仿真结论…"
                    />
                  </label>

                  <label>
                    <div className="reb-field-head">
                      <span>英文 Point-to-Point 回复正文</span>
                      <div className="reb-field-tools">
                        {buf.responseDraft.trim() && (
                          <button
                            type="button"
                            className="rp-link-btn"
                            onClick={async () => {
                              const ok = await copyTextToClipboard(buf.responseDraft);
                              if (ok) {
                                setCopiedId(item.id);
                                window.setTimeout(() => setCopiedId(null), 1600);
                              }
                            }}
                          >
                            {copiedId === item.id ? <Check size={11} /> : <Copy size={11} />}
                            <span>{copiedId === item.id ? '已复制' : '复制回复'}</span>
                          </button>
                        )}
                        {isDirty && (
                          <button
                            type="button"
                            className="rp-mini-btn accent"
                            disabled={savingItemId === item.id}
                            onClick={() => void updateItemServer(item.id, buf)}
                          >
                            {savingItemId === item.id ? '保存中…' : '保存更改'}
                          </button>
                        )}
                      </div>
                    </div>
                    <textarea
                      rows={4}
                      value={buf.responseDraft}
                      onChange={(e) =>
                        setEditBuffers((prev) => ({
                          ...prev,
                          [item.id]: {...buf, responseDraft: e.target.value},
                        }))
                      }
                      onBlur={() => {
                        if (buf.responseDraft !== item.responseDraft) {
                          void updateItemServer(item.id, {responseDraft: buf.responseDraft});
                        }
                      }}
                      placeholder="可手动撰写，或点击上方「AI 起草英文回复」生成规范的 IEEE 审稿回复草稿…"
                    />
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      ) : activeRound ? (
        <div className="rp-empty-card">
          <MessageSquareQuote size={17} />
          <div>
            <strong>当前筛选条件下暂无审稿意见</strong>
            <p>可在上方粘贴整段审稿邮件一键拆条，或点击「加一条」手动录入。</p>
          </div>
        </div>
      ) : null}

      {regroup && regroup.round.projectId === projectId && regroup.round.id === activeRound?.id && (
        <RegroupDialog preview={regroup} onCancel={() => setRegroup(null)} onApplied={(next) => {
          onRoundsChange(next);
          setRegroup(null);
          setReviewerFilter('all');
          setStatusFilter('all');
          onNotify('已保存审稿意见分组。');
        }} />
      )}

      {/* AI Draft Token Estimate & Confirmation Modal */}
      {draftEstimate && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!draftingItemId) setDraftEstimate(null);
          }}
        >
          <section
            className="ide-modal rp-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reb-draft-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <h2 id="reb-draft-confirm-title">
                确认 AI 起草英文回复（{draftEstimate.reviewerLabel} · {draftEstimate.commentIndex}）
              </h2>
              <button
                type="button"
                onClick={() => setDraftEstimate(null)}
                disabled={Boolean(draftingItemId)}
                aria-label="关闭起草确认弹窗"
              >
                ×
              </button>
            </div>

            <div className="rp-token-warning-box">
              <Cpu size={16} />
              <div>
                <strong>Token 预估与上下文来源确认</strong>
                <p>{draftEstimate.warningText}</p>
                <small>
                  输入约 <b>{draftEstimate.estimatedInputTokens.toLocaleString()}</b> Tokens + 输出约{' '}
                  <b>{draftEstimate.estimatedOutputTokens.toLocaleString()}</b> Tokens（合计约{' '}
                  <b>{draftEstimate.estimatedTotalTokens.toLocaleString()}</b> Tokens）
                </small>
              </div>
            </div>

            <div className="reb-ctx-pills">
              <span className="rp-engine-pill">原稿相关片段 ×{draftEstimate.linkedExcerptCount}</span>
              <span className="rp-engine-pill">知识库命中 ×{draftEstimate.knowledgeHitCount}</span>
              {draftEstimate.hasRebuttalSkill && (
                <span className="rp-engine-pill">已加载 IEEE Rebuttal SKILL</span>
              )}
              {draftEstimate.hasSymbols && (
                <span className="rp-engine-pill">已加载全局符号表</span>
              )}
            </div>

            <label className="reb-guidance-field">
              <span>补充起草要点（可选，如已新增的仿真实验结论或澄清方向）</span>
              <textarea
                rows={3}
                value={draftGuidance}
                disabled={Boolean(draftingItemId)}
                onChange={(e) => setDraftGuidance(e.target.value)}
                placeholder="例如：强调我们在 Section II-D 补充了耦合相移证明，并在 Fig. 6 新增了与 FPA 的对比曲线。"
              />
            </label>

            {!draftEstimate.modelReady && (
              <div className="rp-alert error">
                <AlertTriangle size={15} />
                <span>
                  当前尚未配置或登录模型（{draftEstimate.modelMessage}），请先前往设置配置模型。
                </span>
                <button
                  type="button"
                  className="rp-mini-btn"
                  onClick={() => {
                    setDraftEstimate(null);
                    onOpenModelSettings();
                  }}
                >
                  前往设置模型
                </button>
              </div>
            )}

            <div className="modal-actions">
              {draftingItemId ? (
                <button
                  type="button"
                  className="danger"
                  onClick={() => void handleCancelDraft()}
                >
                  <Square size={12} />
                  <span>取消起草</span>
                </button>
              ) : (
                <button type="button" onClick={() => setDraftEstimate(null)}>
                  取消
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={Boolean(draftingItemId) || !draftEstimate.modelReady}
                onClick={() => void handleConfirmDraft()}
              >
                {draftingItemId ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                <span>
                  {draftingItemId
                    ? '正在起草英文回复…'
                    : `确认调用模型（${draftEstimate.modelLabel}）起草`}
                </span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Export Preview Modal (Download or Copy — never touches user paper directory) */}
      {exportPreview && (
        <div className="modal-backdrop" onClick={() => setExportPreview(null)}>
          <section
            className="ide-modal rp-confirm-modal reb-export-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reb-export-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <h2 id="reb-export-title">导出预览：{exportPreview.fileName}</h2>
              <button
                type="button"
                onClick={() => setExportPreview(null)}
                aria-label="关闭导出预览弹窗"
              >
                ×
              </button>
            </div>

            <p className="reb-export-note">
              仅生成独立审稿回复文件供下载或复制，不会静默写入或修改你的原论文目录。
            </p>

            <pre className="reb-export-pre">{exportPreview.content}</pre>

            <div className="modal-actions">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboard(exportPreview.content);
                  if (ok) {
                    setExportCopied(true);
                    onNotify(`已复制 ${exportPreview.fileName} 源码到剪贴板。`);
                  }
                }}
              >
                {exportCopied ? <Check size={14} /> : <Copy size={14} />}
                <span>{exportCopied ? '已复制源码' : '一键复制源码'}</span>
              </button>
              <button
                type="button"
                className="primary"
                onClick={() =>
                  triggerDownload(
                    exportPreview.fileName,
                    exportPreview.mimeType,
                    exportPreview.content,
                  )
                }
              >
                <Download size={14} />
                <span>下载 {exportPreview.fileName}</span>
              </button>
            </div>
          </section>
        </div>
      )}

      <ExportDialog
        open={Boolean(fileExport)}
        defaultTitle={fileExport?.title ?? '审稿回复'}
        markdown={fileExport?.markdown ?? ''}
        subtitle="由 Cell-free 科研工作台导出 · 审稿回复草稿"
        onClose={() => setFileExport(null)}
        onNotify={onNotify}
      />
    </div>
  );
}
