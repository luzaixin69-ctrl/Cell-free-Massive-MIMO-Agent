import {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileDiff,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';

export type AcronymDomain = 'abstract' | 'body';
export type AcronymIssueKind =
  | 'repeated_expansion'
  | 'undefined_or_forward'
  | 'ambiguous_expansion';

export type AcronymFix = {
  file: string;
  line: number;
  startOffset: number;
  endOffset: number;
  originalText: string;
  replacementText: string;
  description: string;
};

export type AcronymIssue = {
  id: string;
  kind: AcronymIssueKind;
  severity: 'error' | 'warning' | 'info';
  domain: AcronymDomain;
  acronym: string;
  title: string;
  detail: string;
  file: string;
  line: number;
  col: number;
  snippet: string;
  suggestion: string;
  fixable: boolean;
  fix?: AcronymFix;
  candidates?: Array<{fullName: string; domain: AcronymDomain; file: string; line: number}>;
};

export type AcronymScanReport = {
  projectRoot: string;
  mainTex: string;
  scannedFiles: string[];
  fileVersions: Record<string, string>;
  hasAbstract: boolean;
  definitions: Array<{
    acronym: string;
    fullName: string;
    domain: AcronymDomain;
    file: string;
    line: number;
    isPlural: boolean;
  }>;
  issues: AcronymIssue[];
  summary: {
    total: number;
    fixable: number;
    byKind: Record<AcronymIssueKind, number>;
    byDomain: Record<AcronymDomain, number>;
  };
  scannedAt: string;
};

type AcronymFixPreview = {
  proposalId: string;
  projectId: string;
  files: Array<{
    file: string;
    beforeVersion: string;
    editCount: number;
    addedLines: number;
    removedLines: number;
    unifiedDiff: string;
  }>;
  appliedIssueIds: string[];
  skippedIssueIds: string[];
};

async function ideJson<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch('/api/ide' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}

function kindLabel(kind: AcronymIssueKind): string {
  switch (kind) {
    case 'repeated_expansion':
      return '同域重复展开';
    case 'undefined_or_forward':
      return '先用/未定义';
    case 'ambiguous_expansion':
      return '候选同缩写多义';
  }
}

function DiffLinesView({diff}: {diff: string}) {
  const lines = (diff || '').split('\n');
  return (
    <pre className="unified-diff">
      {lines.map((line, i) => {
        const cls =
          line.startsWith('+++') || line.startsWith('---')
            ? 'ud-file'
            : line.startsWith('@@')
              ? 'ud-hunk'
              : line.startsWith('+')
                ? 'ud-add'
                : line.startsWith('-')
                  ? 'ud-del'
                  : 'ud-ctx';
        return (
          <span className={cls} key={i}>
            {line}
            {'\n'}
          </span>
        );
      })}
    </pre>
  );
}

export default function AcronymsPanel({
  projectId,
  projectName,
  report,
  onReportChange,
  onJumpToLocation,
  onNotify,
}: {
  projectId: string;
  projectName?: string;
  report?: AcronymScanReport;
  onReportChange: (next?: AcronymScanReport) => void;
  onJumpToLocation: (file: string, line: number) => void;
  onNotify: (msg: string) => void;
}) {
  const [scanning, setScanning] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [error, setError] = useState('');
  const [domainFilter, setDomainFilter] = useState<'all' | AcronymDomain>('all');
  const [kindFilter, setKindFilter] = useState<'all' | AcronymIssueKind>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<AcronymFixPreview | null>(null);
  const [lastSnapshot, setLastSnapshot] = useState<{id: string; files: string[]} | null>(null);
  const [showDefs, setShowDefs] = useState(false);

  const runScan = async () => {
    if (!projectId) return;
    setScanning(true);
    setError('');
    setPreview(null);
    try {
      const next = await ideJson<AcronymScanReport>('/acronyms/scan', {projectId});
      onReportChange(next);
      // Pre-select all fixable issues by default for quick 1-click diff preview
      setSelectedIds(new Set(next.issues.filter((i) => i.fixable).map((i) => i.id)));
      onNotify(
        `TeX 缩写扫描完成：共扫描 ${next.scannedFiles.length} 个文件，识别 ${next.definitions.length} 个定义，发现 ${next.summary.total} 处问题（${next.summary.fixable} 处可一键修复）。`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setScanning(false);
    }
  };

  const filteredIssues = useMemo(() => {
    if (!report) return [];
    return report.issues.filter((i) => {
      if (domainFilter !== 'all' && i.domain !== domainFilter) return false;
      if (kindFilter !== 'all' && i.kind !== kindFilter) return false;
      return true;
    });
  }, [report, domainFilter, kindFilter]);

  const fixableIssues = useMemo(
    () => (report?.issues || []).filter((i) => i.fixable && i.fix),
    [report],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePreviewDiff = async () => {
    if (!report || !projectId) return;
    const chosen = report.issues
      .filter((i) => selectedIds.has(i.id) && i.fixable && i.fix)
      .map((i) => ({issueId: i.id, fix: i.fix!}));
    if (chosen.length === 0) {
      setError('请先勾选至少一条支持一键修复的缩写问题。');
      return;
    }
    setPreviewing(true);
    setError('');
    try {
      const res = await ideJson<AcronymFixPreview>('/acronyms/preview-fix', {
        projectId,
        fileVersions: report.fileVersions,
        fixes: chosen,
      });
      setPreview(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPreviewing(false);
    }
  };

  const handleApplyFix = async () => {
    if (!preview || !projectId) return;
    setApplying(true);
    setError('');
    try {
      const res = await ideJson<{
        ok: true;
        snapshotId: string;
        updatedFiles: Array<{file: string; version: string}>;
      }>('/acronyms/apply-fix', {
        projectId,
        proposalId: preview.proposalId,
        confirm: true,
      });
      setLastSnapshot({
        id: res.snapshotId,
        files: res.updatedFiles.map((f) => f.file),
      });
      setPreview(null);
      onNotify(
        `已安全写回 ${res.updatedFiles.length} 个 TeX 文件并自动备份快照（可随时撤销）。`,
      );
      await runScan();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setApplying(false);
    }
  };

  const handleRevert = async () => {
    if (!lastSnapshot || !projectId) return;
    setReverting(true);
    setError('');
    try {
      const res = await ideJson<{
        ok: true;
        revertedFiles: Array<{file: string; version: string}>;
      }>('/acronyms/revert', {
        projectId,
        snapshotId: lastSnapshot.id,
        confirm: true,
      });
      setLastSnapshot(null);
      onNotify(`已从快照撤销修改，恢复 ${res.revertedFiles.length} 个文件至修改前版本。`);
      await runScan();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReverting(false);
    }
  };

  return (
    <div className="research-panel-wrap">
      <div className="rp-header">
        <div className="rp-title-block">
          <div className="rp-title-row">
            <FileCheck2 size={16} />
            <h3>TeX 缩写检查与一键修复</h3>
          </div>
          <p className="rp-subtitle">
            摘要域与正文域独立检查；跳过注释、数学环境与宏命令，所有修改须先红绿 diff 预览并由你确认后才写盘。
          </p>
        </div>
        <div className="rp-header-actions">
          <button
            type="button"
            className="primary"
            disabled={!projectId || scanning}
            onClick={() => void runScan()}
          >
            {scanning ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
            <span>{report ? '重新扫描' : '一键扫描缩写'}</span>
          </button>
        </div>
      </div>

      {!projectId && (
        <div className="rp-empty-card">
          <AlertTriangle size={18} />
          <div>
            <strong>请先打开包含 .tex 论文的本地项目</strong>
            <p>打开项目后即可扫描主文件及 \input/\include 关联文件，自动区分 Abstract 与正文域。</p>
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

      {lastSnapshot && (
        <div className="rp-alert ok">
          <ShieldCheck size={15} />
          <span>
            上次修改已保存快照（{lastSnapshot.files.join('、')}），如需回退可一键恢复。
          </span>
          <button
            type="button"
            className="rp-mini-btn"
            disabled={reverting}
            onClick={() => void handleRevert()}
          >
            {reverting ? <Loader2 size={12} className="spin" /> : <RotateCcw size={12} />}
            <span>撤销上次修改</span>
          </button>
        </div>
      )}

      {report && (
        <>
          <div className="rp-kpi-strip">
            <div className="rp-kpi">
              <small>检测问题</small>
              <strong>{report.summary.total}</strong>
            </div>
            <div className="rp-kpi">
              <small>可一键修复</small>
              <strong className="accent">{report.summary.fixable}</strong>
            </div>
            <div className="rp-kpi">
              <small>摘要域 / 正文域</small>
              <strong>
                {report.summary.byDomain.abstract} / {report.summary.byDomain.body}
              </strong>
            </div>
            <div className="rp-kpi">
              <small>已识别定义</small>
              <strong>{report.definitions.length}</strong>
            </div>
          </div>

          <div className="rp-meta-line">
            <span>
              主文件：<code>{report.mainTex}</code>（共扫描 {report.scannedFiles.length} 个 .tex）
            </span>
            <button
              type="button"
              className="rp-link-btn"
              onClick={() => setShowDefs((v) => !v)}
            >
              {showDefs ? '收起定义表' : `查看已定义缩写 (${report.definitions.length})`}
            </button>
          </div>

          {showDefs && (
            <div className="rp-defs-box">
              {report.definitions.length === 0 ? (
                <div className="rp-muted-hint">未检测到显式“全称 (ACR)”定义。</div>
              ) : (
                <div className="rp-defs-grid">
                  {report.definitions.map((d, idx) => (
                    <button
                      type="button"
                      key={`${d.domain}-${d.acronym}-${d.line}-${idx}`}
                      className="rp-def-chip"
                      onClick={() => onJumpToLocation(d.file, d.line)}
                      title={`点击跳转到 ${d.file} 第 ${d.line} 行`}
                    >
                      <span className={`rp-domain-pill ${d.domain}`}>
                        {d.domain === 'abstract' ? '摘要' : '正文'}
                      </span>
                      <b>{d.acronym}</b>
                      <span className="rp-def-full">{d.fullName}</span>
                      <small>L{d.line}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {preview ? (
            <div className="rp-diff-modal-card">
              <div className="rp-diff-head">
                <div className="rp-diff-title">
                  <FileDiff size={15} />
                  <strong>
                    修改差异预览（涉及 {preview.files.length} 个文件，应用 {preview.appliedIssueIds.length} 项修复）
                  </strong>
                </div>
                <button
                  type="button"
                  className="icon-inline-clear"
                  onClick={() => setPreview(null)}
                  aria-label="关闭差异预览"
                >
                  <X size={15} />
                </button>
              </div>
              <p className="rp-diff-note">
                写盘前会校验文件哈希防止覆盖外部修改，并自动将原文件备份到应用快照目录以便随时撤销。
              </p>
              <div className="rp-diff-files">
                {preview.files.map((f) => (
                  <div className="rp-diff-file" key={f.file}>
                    <div className="rp-diff-file-bar">
                      <code>{f.file}</code>
                      <span>
                        {f.editCount} 处修改 · <em className="stat-add">+{f.addedLines}</em>{' '}
                        <em className="stat-del">-{f.removedLines}</em>
                      </span>
                    </div>
                    <DiffLinesView diff={f.unifiedDiff} />
                  </div>
                ))}
              </div>
              <div className="rp-diff-actions">
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => setPreview(null)}
                >
                  返回问题列表
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={applying}
                  onClick={() => void handleApplyFix()}
                >
                  {applying ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                  <span>确认差异并写回文件</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="rp-filter-bar">
                <div className="rp-seg-group">
                  {(['all', 'abstract', 'body'] as const).map((d) => (
                    <button
                      type="button"
                      key={d}
                      className={domainFilter === d ? 'active' : ''}
                      onClick={() => setDomainFilter(d)}
                    >
                      {d === 'all' ? '全部域' : d === 'abstract' ? '摘要域' : '正文域'}
                    </button>
                  ))}
                </div>
                <div className="rp-seg-group">
                  {(
                    [
                      ['all', '全部类型'],
                      ['repeated_expansion', '重复展开'],
                      ['undefined_or_forward', '先用/未定义'],
                      ['ambiguous_expansion', '候选多义'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      type="button"
                      key={k}
                      className={kindFilter === k ? 'active' : ''}
                      onClick={() => setKindFilter(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {fixableIssues.length > 0 && (
                <div className="rp-batch-bar">
                  <div className="rp-batch-left">
                    <button
                      type="button"
                      className="rp-mini-btn"
                      onClick={() => setSelectedIds(new Set(fixableIssues.map((i) => i.id)))}
                    >
                      全选可修复 ({fixableIssues.length})
                    </button>
                    <button
                      type="button"
                      className="rp-mini-btn"
                      onClick={() => setSelectedIds(new Set())}
                    >
                      清空勾选
                    </button>
                  </div>
                  <button
                    type="button"
                    className="primary"
                    disabled={previewing || selectedIds.size === 0}
                    onClick={() => void handlePreviewDiff()}
                  >
                    {previewing ? <Loader2 size={14} className="spin" /> : <FileDiff size={14} />}
                    <span>生成红绿 Diff 预览 ({selectedIds.size})</span>
                  </button>
                </div>
              )}

              {filteredIssues.length === 0 ? (
                <div className="rp-empty-card ok">
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>当前筛选条件下未发现缩写规范问题</strong>
                    <p>
                      {report.summary.total === 0
                        ? `项目「${projectName || ''}」的摘要域与正文域缩写定义规范一致，正常反复复用已定义缩写不会误报。`
                        : '切换上方筛选条件可查看其他类型或域的问题。'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rp-issue-list">
                  {filteredIssues.map((issue) => {
                    const checked = selectedIds.has(issue.id);
                    return (
                      <article
                        key={issue.id}
                        className={`rp-issue-card kind-${issue.kind}${checked ? ' is-selected' : ''}`}
                      >
                        <div className="rp-issue-head">
                          <label className="rp-issue-check">
                            <input
                              type="checkbox"
                              disabled={!issue.fixable}
                              checked={checked}
                              onChange={() => toggleSelect(issue.id)}
                            />
                            <span className={`rp-domain-pill ${issue.domain}`}>
                              {issue.domain === 'abstract' ? '摘要域' : '正文域'}
                            </span>
                            <span className={`rp-kind-pill ${issue.kind}`}>
                              {kindLabel(issue.kind)}
                            </span>
                            <strong className="rp-acr-tag">{issue.acronym}</strong>
                          </label>
                          <button
                            type="button"
                            className="rp-loc-btn"
                            onClick={() => onJumpToLocation(issue.file, issue.line)}
                            title="点击跳转到编辑器对应行"
                          >
                            <span>
                              {issue.file}:L{issue.line}
                            </span>
                            <ExternalLink size={12} />
                          </button>
                        </div>

                        <p className="rp-issue-detail">{issue.detail}</p>

                        {issue.snippet && (
                          <div className="rp-issue-snippet">
                            <code>{issue.snippet}</code>
                          </div>
                        )}

                        {issue.candidates && issue.candidates.length > 0 && (
                          <div className="rp-candidates">
                            {issue.candidates.map((c, idx) => (
                              <button
                                type="button"
                                key={idx}
                                className="rp-cand-item"
                                onClick={() => onJumpToLocation(c.file, c.line)}
                              >
                                <span>
                                  [{c.domain === 'abstract' ? '摘要' : '正文'}] {c.fullName}
                                </span>
                                <small>
                                  {c.file}:L{c.line}
                                </small>
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="rp-issue-foot">
                          <span className="rp-suggestion">{issue.suggestion}</span>
                          {issue.fix ? (
                            <span className="rp-fix-preview-pill">
                              <code>{issue.fix.originalText}</code> →{' '}
                              <code>{issue.fix.replacementText}</code>
                            </span>
                          ) : (
                            <span className="rp-manual-tag">需人工确认</span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </>
      )}

      {!report && projectId && (
        <div className="rp-empty-card">
          <FileCheck2 size={18} />
          <div>
            <strong>准备就绪：点击右上角「一键扫描缩写」</strong>
            <p>
              将自动解析当前项目（{projectName}）的主 .tex 及 \input/\include
              关联文件，分别校验 Abstract 与正文的缩写定义规范。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
