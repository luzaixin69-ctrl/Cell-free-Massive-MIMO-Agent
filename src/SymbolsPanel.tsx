import {useEffect, useMemo, useState} from 'react';
import katex from 'katex';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sigma,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

export type SymbolCategory = 'scalar' | 'vector' | 'matrix' | 'set' | 'operator' | 'macro' | 'other';
export type SymbolSource = 'table' | 'prose' | 'macro' | 'manual';

export type SymbolLocation = {
  file: string;
  line: number;
  snippet: string;
  meaning?: string;
  rawSymbol?: string;
};

export type MathSymbolItem = {
  id: string;
  symbol: string;
  canonicalKey: string;
  meaning: string;
  dimension?: string;
  category: SymbolCategory;
  source: SymbolSource;
  confirmed: boolean;
  occurrences: number;
  firstFile?: string;
  firstLine?: number;
  definitions: SymbolLocation[];
  references: SymbolLocation[];
  updatedAt: string;
};

export type SymbolConflict = {
  id: string;
  kind: 'homonym' | 'style_mix';
  severity: 'warning' | 'error';
  baseSymbol: string;
  title: string;
  detail: string;
  variants: string[];
  locations: SymbolLocation[];
};

export type UnitIssue = {
  id: string;
  family: 'power-db' | 'frequency' | 'rate-unit' | 'linear-power';
  severity: 'warning' | 'info';
  title: string;
  detail: string;
  variants: string[];
  locations: Array<{file: string; line: number; unit: string; snippet: string}>;
};

export type ProjectSymbolsReport = {
  projectId: string;
  projectRoot: string;
  mainTex?: string;
  scannedFiles: string[];
  symbols: MathSymbolItem[];
  conflicts: SymbolConflict[];
  unitIssues: UnitIssue[];
  injectIntoAgent: boolean;
  estimatedInjectTokens: number;
  summary: {
    totalSymbols: number;
    confirmedSymbols: number;
    tableSymbols: number;
    conflictCount: number;
    unitIssueCount: number;
  };
  scannedAt?: string;
  updatedAt?: string;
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

function KatexSymbol({latex}: {latex: string}) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex, {
        displayMode: false,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
    } catch {
      return '';
    }
  }, [latex]);

  if (!html) return <code className="sym-raw-fallback">{latex}</code>;
  return (
    <span
      className="sym-katex-preview"
      title={latex}
      dangerouslySetInnerHTML={{__html: html}}
    />
  );
}

function sourceLabel(src: SymbolSource): string {
  switch (src) {
    case 'table':
      return 'Notation 表';
    case 'manual':
      return '手动维护';
    case 'macro':
      return 'LaTeX 宏';
    case 'prose':
    default:
      return '正文抽取';
  }
}

export default function SymbolsPanel({
  projectId,
  projectName,
  report,
  onReportChange,
  onJumpToLocation,
  onNotify,
}: {
  projectId: string;
  projectName?: string;
  report?: ProjectSymbolsReport;
  onReportChange: (next?: ProjectSymbolsReport) => void;
  onJumpToLocation: (file: string, line: number) => void;
  onNotify: (msg: string) => void;
}) {
  const [subtab, setSubtab] = useState<'list' | 'alerts'>('list');
  const [query, setQuery] = useState('');
  const [scanning, setScanning] = useState(false);
  const [togglingInject, setTogglingInject] = useState(false);
  const [error, setError] = useState('');

  // Add / Edit modal state
  const [editing, setEditing] = useState<{
    id?: string;
    symbol: string;
    meaning: string;
    dimension: string;
    category: SymbolCategory;
    confirmed: boolean;
  } | null>(null);
  const [savingItem, setSavingItem] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    if (report && report.projectId === projectId) return;
    void ideReq<ProjectSymbolsReport>('/symbols?projectId=' + encodeURIComponent(projectId))
      .then((data) => onReportChange(data))
      .catch(() => {});
  }, [projectId]);

  const handleScan = async () => {
    if (!projectId) return;
    setScanning(true);
    setError('');
    try {
      const next = await ideReq<ProjectSymbolsReport>('/symbols/scan', {projectId});
      onReportChange(next);
      onNotify(
        `符号表扫描完成（0 Token）：抽取 ${next.summary.totalSymbols} 个符号，发现 ${next.summary.conflictCount} 处冲突预警、${next.summary.unitIssueCount} 项量纲核查。`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setScanning(false);
    }
  };

  const handleToggleInject = async () => {
    if (!projectId || !report || togglingInject) return;
    setTogglingInject(true);
    setError('');
    try {
      const next = await ideReq<ProjectSymbolsReport>(
        '/symbols/inject',
        {projectId, injectIntoAgent: !report.injectIntoAgent},
        'PUT',
      );
      onReportChange(next);
      onNotify(
        next.injectIntoAgent
          ? `已开启符号表对话注入（约 ${next.estimatedInjectTokens} tokens）：AI 撰写公式与段落时将严格遵守本表符号。`
          : '已关闭符号表对话注入。',
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTogglingInject(false);
    }
  };

  const handleSaveItem = async () => {
    if (!projectId || !editing) return;
    setSavingItem(true);
    setError('');
    try {
      const next = await ideReq<ProjectSymbolsReport>(
        '/symbols/item',
        {
          projectId,
          id: editing.id,
          symbol: editing.symbol,
          meaning: editing.meaning,
          dimension: editing.dimension || undefined,
          category: editing.category,
          confirmed: editing.confirmed,
        },
        'PUT',
      );
      onReportChange(next);
      setEditing(null);
      onNotify(`已保存符号「${editing.symbol}」至项目符号表。`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingItem(false);
    }
  };

  const handleDeleteItem = async (item: MathSymbolItem) => {
    if (!projectId) return;
    if (!window.confirm(`确认从符号表中移除「${item.symbol}」吗？`)) return;
    setError('');
    try {
      const next = await ideReq<ProjectSymbolsReport>(
        `/symbols/item/${encodeURIComponent(item.id)}?projectId=${encodeURIComponent(projectId)}`,
        undefined,
        'DELETE',
      );
      onReportChange(next);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const filteredSymbols = useMemo(() => {
    const list = report?.symbols || [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.symbol.toLowerCase().includes(q) ||
        s.meaning.toLowerCase().includes(q) ||
        (s.dimension || '').toLowerCase().includes(q),
    );
  }, [report?.symbols, query]);

  const totalAlerts = (report?.conflicts.length || 0) + (report?.unitIssues.length || 0);

  if (!projectId) {
    return (
      <div className="research-panel-wrap">
        <div className="rp-empty-card">
          <Sigma size={18} />
          <div>
            <strong>请先打开一个本地论文项目</strong>
            <p>打开包含 .tex 文件的项目后，即可 0 Token 自动抽取全局数学符号表并进行冲突与量纲核查。</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="research-panel-wrap">
      <div className="rp-header">
        <div className="rp-title-block">
          <div className="rp-title-row">
            <Sigma size={16} />
            <h3>全局数学符号表</h3>
            <span className="rp-free-tag">0 Token 本地扫描</span>
          </div>
          <p className="rp-subtitle">
            自动抽取 {projectName || '当前项目'} 的 Notation 表格、正文定义与 LaTeX 宏，核查一符多义与 dB/Hz/bps 量纲一致，支持按需注入 AI 对话。
          </p>
        </div>

        <div className="rp-header-actions">
          <button
            type="button"
            className="rp-mini-btn"
            onClick={() =>
              setEditing({
                symbol: '',
                meaning: '',
                dimension: '',
                category: 'scalar',
                confirmed: true,
              })
            }
          >
            <Plus size={13} />
            <span>新增符号</span>
          </button>
          <button
            type="button"
            className="primary"
            disabled={scanning}
            onClick={() => void handleScan()}
          >
            {scanning ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            <span>{scanning ? '正在扫描…' : '一键扫描'}</span>
          </button>
        </div>
      </div>

      {/* Inject into Agent Context Toggle Strip */}
      <div className={`sym-inject-bar ${report?.injectIntoAgent ? 'is-on' : ''}`}>
        <div className="sym-inject-info">
          <Sparkles size={14} />
          <div>
            <strong>注入对话上下文（约 {report?.estimatedInjectTokens ?? 0} tokens）</strong>
            <small>
              {report?.injectIntoAgent
                ? '已开启：发送消息时将把已确认的符号与维度约定自动注入系统提示词，确保 AI 推导严格遵循本文符号。'
                : '默认关闭：开启后 AI 撰写公式、算法与段落将自动遵守本表符号规范。'}
            </small>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(report?.injectIntoAgent)}
          className={`sym-switch-btn ${report?.injectIntoAgent ? 'is-on' : ''}`}
          disabled={togglingInject || !report || report.symbols.length === 0}
          onClick={() => void handleToggleInject()}
        >
          <span className="sym-switch-knob" />
          <span>{report?.injectIntoAgent ? '已注入' : '未注入'}</span>
        </button>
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

      {report && (report.symbols.length > 0 || report.scannedAt) ? (
        <>
          <div className="rp-kpi-strip">
            <div className="rp-kpi">
              <small>抽取符号</small>
              <strong>{report.summary.totalSymbols}</strong>
            </div>
            <div className="rp-kpi">
              <small>已确认 / 表内</small>
              <strong className="accent">{report.summary.confirmedSymbols}</strong>
            </div>
            <div className="rp-kpi">
              <small>冲突预警</small>
              <strong className={report.summary.conflictCount > 0 ? 'warn-text' : ''}>
                {report.summary.conflictCount}
              </strong>
            </div>
            <div className="rp-kpi">
              <small>量纲核查</small>
              <strong className={report.summary.unitIssueCount > 0 ? 'warn-text' : ''}>
                {report.summary.unitIssueCount}
              </strong>
            </div>
          </div>

          <div className="rp-filter-bar">
            <div className="rp-subtabs">
              <button
                type="button"
                className={subtab === 'list' ? 'active' : ''}
                onClick={() => setSubtab('list')}
              >
                符号表清单 <em className="tab-count">{report.symbols.length}</em>
              </button>
              <button
                type="button"
                className={subtab === 'alerts' ? 'active' : ''}
                onClick={() => setSubtab('alerts')}
              >
                冲突与量纲告警 <em className="tab-count">{totalAlerts}</em>
              </button>
            </div>

            {subtab === 'list' && (
              <div className="sym-search-box">
                <Search size={13} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="按符号、含义或维度检索…"
                  aria-label="搜索数学符号"
                />
                {query && (
                  <button
                    type="button"
                    className="icon-inline-clear"
                    onClick={() => setQuery('')}
                    aria-label="清空符号检索"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            )}
          </div>

          {subtab === 'list' ? (
            <div className="sym-list">
              {filteredSymbols.length === 0 ? (
                <div className="rp-empty-card">
                  <Search size={16} />
                  <div>
                    <strong>没有匹配的符号</strong>
                    <p>尝试更换关键词，或点击右上角「新增符号」手动添加。</p>
                  </div>
                </div>
              ) : (
                filteredSymbols.map((item) => (
                  <article className="sym-row-card" key={item.id}>
                    <div className="sym-formula-col">
                      <KatexSymbol latex={item.symbol} />
                      <code className="sym-latex-code" title="LaTeX 源码">
                        {item.symbol}
                      </code>
                    </div>
                    <div className="sym-main-col">
                      <div className="sym-meaning-line">
                        <span className="sym-meaning-text">{item.meaning}</span>
                        {item.dimension && (
                          <span className="sym-dim-pill">
                            <KatexSymbol latex={item.dimension} />
                          </span>
                        )}
                      </div>
                      <div className="sym-meta-row">
                        <span className={`sym-src-tag src-${item.source}`}>
                          {sourceLabel(item.source)}
                        </span>
                        {item.confirmed && (
                          <span className="sym-confirmed-tag">
                            <Check size={10} /> 已确认
                          </span>
                        )}
                        <span className="sym-occ-tag">出现 {item.occurrences} 次</span>
                        {item.firstFile && item.firstLine && (
                          <button
                            type="button"
                            className="rp-loc-btn"
                            onClick={() => onJumpToLocation(item.firstFile!, item.firstLine!)}
                            title={`跳转到首次定义：${item.firstFile} 第 ${item.firstLine} 行`}
                          >
                            {item.firstFile}:L{item.firstLine}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="sym-actions-col">
                      <button
                        type="button"
                        className="rp-mini-btn"
                        aria-label={`编辑符号 ${item.symbol}`}
                        title="编辑含义与维度"
                        onClick={() =>
                          setEditing({
                            id: item.id,
                            symbol: item.symbol,
                            meaning: item.meaning,
                            dimension: item.dimension || '',
                            category: item.category,
                            confirmed: item.confirmed,
                          })
                        }
                      >
                        <Edit3 size={12} />
                      </button>
                      <button
                        type="button"
                        className="rp-mini-btn danger"
                        aria-label={`删除符号 ${item.symbol}`}
                        title="删除条目"
                        onClick={() => void handleDeleteItem(item)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>
          ) : (
            <div className="rp-issue-list">
              {totalAlerts === 0 ? (
                <div className="rp-empty-card ok">
                  <CheckCircle2 size={17} />
                  <div>
                    <strong>未发现明显的符号冲突或量纲混写</strong>
                    <p>
                      已扫描 {report.scannedFiles.length} 个 .tex 文件（主文件：{report.mainTex || '未知'}），符号定义与通信单位整体一致。
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {report.conflicts.map((c) => (
                    <article className="rp-issue-card" key={c.id}>
                      <div className="rp-issue-head">
                        <div className="rp-issue-check">
                          <span
                            className={`rp-kind-pill ${
                              c.kind === 'homonym' ? 'ambiguous_expansion' : 'repeated_expansion'
                            }`}
                          >
                            {c.kind === 'homonym' ? '一符多义预警' : '样式混用候选'}
                          </span>
                          <strong className="rp-acr-tag">{c.title}</strong>
                        </div>
                      </div>
                      <p className="rp-issue-detail">{c.detail}</p>
                      <div className="sym-loc-list">
                        {c.locations.map((loc, idx) => (
                          <div className="sym-loc-item" key={`${loc.file}-${loc.line}-${idx}`}>
                            <button
                              type="button"
                              className="rp-loc-btn"
                              onClick={() => onJumpToLocation(loc.file, loc.line)}
                            >
                              {loc.file}:L{loc.line}
                            </button>
                            <span className="sym-loc-snippet" title={loc.snippet}>
                              {loc.meaning ? `「${loc.meaning}」 ` : ''}
                              {loc.snippet}
                            </span>
                          </div>
                        ))}
                      </div>
                    </article>
                  ))}

                  {report.unitIssues.map((u) => (
                    <article className="rp-issue-card" key={u.id}>
                      <div className="rp-issue-head">
                        <div className="rp-issue-check">
                          <span
                            className={`rp-kind-pill ${
                              u.severity === 'warning'
                                ? 'repeated_expansion'
                                : 'undefined_or_forward'
                            }`}
                          >
                            量纲与单位
                          </span>
                          <strong className="rp-acr-tag">{u.title}</strong>
                        </div>
                        <div className="sym-variant-pills">
                          {u.variants.map((v) => (
                            <span className="rp-cat-badge" key={v}>
                              {v}
                            </span>
                          ))}
                        </div>
                      </div>
                      <p className="rp-issue-detail">{u.detail}</p>
                      <div className="sym-loc-list">
                        {u.locations.map((loc, idx) => (
                          <div className="sym-loc-item" key={`${loc.file}-${loc.line}-${idx}`}>
                            <button
                              type="button"
                              className="rp-loc-btn"
                              onClick={() => onJumpToLocation(loc.file, loc.line)}
                            >
                              {loc.file}:L{loc.line}
                            </button>
                            <span className="rp-cat-badge">{loc.unit}</span>
                            <span className="sym-loc-snippet" title={loc.snippet}>
                              {loc.snippet}
                            </span>
                          </div>
                        ))}
                      </div>
                    </article>
                  ))}
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="rp-empty-card">
          <Sigma size={18} />
          <div>
            <strong>尚未扫描当前项目数学符号</strong>
            <p>
              点击右上角「一键扫描」，纯本地 0 Token 解析 .tex 中的 Notation 符号表、where/let 定义与通信量纲单位。
            </p>
          </div>
        </div>
      )}

      {/* Add / Edit Symbol Modal */}
      {editing && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!savingItem) setEditing(null);
          }}
        >
          <section
            className="ide-modal rp-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sym-edit-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <h2 id="sym-edit-title">{editing.id ? '编辑数学符号' : '新增自定义符号'}</h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                disabled={savingItem}
                aria-label="关闭编辑符号弹窗"
              >
                ×
              </button>
            </div>

            <div className="rp-import-grid" style={{marginTop: 14}}>
              <label>
                <span>LaTeX 符号</span>
                <input
                  value={editing.symbol}
                  onChange={(e) => setEditing({...editing, symbol: e.target.value})}
                  placeholder="例如：\\mathbf{h}_{mk} 或 P_m^{\\max}"
                />
              </label>

              <label>
                <span>实时 KaTeX 预览</span>
                <div className="sym-modal-preview">
                  {editing.symbol.trim() ? (
                    <KatexSymbol latex={editing.symbol} />
                  ) : (
                    <small>输入符号后预览</small>
                  )}
                </div>
              </label>

              <label className="full-span">
                <span>物理 / 数学含义（中英文均可）</span>
                <input
                  value={editing.meaning}
                  onChange={(e) => setEditing({...editing, meaning: e.target.value})}
                  placeholder="例如：AP m 到用户 k 的等效下行信道向量"
                />
              </label>

              <label>
                <span>维度 / 取值集合（可选）</span>
                <input
                  value={editing.dimension}
                  onChange={(e) => setEditing({...editing, dimension: e.target.value})}
                  placeholder="例如：\\in \\mathbb{C}^{N \\times 1}"
                />
              </label>

              <label>
                <span>类型</span>
                <select
                  value={editing.category}
                  onChange={(e) =>
                    setEditing({...editing, category: e.target.value as SymbolCategory})
                  }
                >
                  <option value="scalar">标量 (scalar)</option>
                  <option value="vector">向量 (vector)</option>
                  <option value="matrix">矩阵 (matrix)</option>
                  <option value="set">集合 (set)</option>
                  <option value="operator">算子 (operator)</option>
                  <option value="macro">LaTeX 宏 (macro)</option>
                  <option value="other">其他</option>
                </select>
              </label>

              <label className="full-span sym-check-row">
                <input
                  type="checkbox"
                  checked={editing.confirmed}
                  onChange={(e) => setEditing({...editing, confirmed: e.target.checked})}
                />
                <span>标记为「已确认」（开启对话注入时优先注入已确认符号）</span>
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" onClick={() => setEditing(null)} disabled={savingItem}>
                取消
              </button>
              <button
                type="button"
                className="primary"
                disabled={savingItem || !editing.symbol.trim() || !editing.meaning.trim()}
                onClick={() => void handleSaveItem()}
              >
                {savingItem ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                <span>保存符号</span>
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
