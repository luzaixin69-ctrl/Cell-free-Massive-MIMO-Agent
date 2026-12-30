import {useEffect, useMemo, useState} from 'react';
import 'katex/dist/katex.min.css';
import {SymbolContext, SymbolMath} from './SymbolMath';
import {LocationLink, Meaning, SymbolTable} from './SymbolTable';
import type {MathSymbolItem, ProjectSymbolsReport, SymbolCategory} from '../server/symbols';
export type {MathSymbolItem, ProjectSymbolsReport, SymbolCategory, SymbolConflict, SymbolSource, SymbolLocation, UnitIssue} from '../server/symbols';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Languages,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sigma,
  Sparkles,
  X,
} from 'lucide-react';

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
  const [missingOnly, setMissingOnly] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [togglingInject, setTogglingInject] = useState(false);
  const [error, setError] = useState('');

  // Add / Edit modal state
  const [editing, setEditing] = useState<{
    id?: string;
    symbol: string;
    meaning: string;
    meaningZh: string;
    initialZh?: string;
    dimension: string;
    category: SymbolCategory;
    confirmed: boolean;
  } | null>(null);
  const [translatePrompt, setTranslatePrompt] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [deleting, setDeleting] = useState<MathSymbolItem>();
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
          meaningZh: editing.initialZh === editing.meaningZh ? undefined : editing.meaningZh,
          dimension: editing.dimension || undefined,
          category: editing.category,
          confirmed: editing.confirmed,
        },
        'PUT',
      );
      onReportChange(next);
      setEditing(null);
      if (!next.translation.missing) setMissingOnly(false);
      onNotify('已保存符号和释义。');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingItem(false);
    }
  };

  const handleDeleteItem = async (item: MathSymbolItem) => {
    if (!projectId) return;
    setDeleting(undefined);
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

  const translateMissing = async () => {
    if (!report || translating || !translatePrompt) return;
    setTranslatePrompt(false);
    setTranslating(true);
    setError('');
    try {
      const next = await ideReq<ProjectSymbolsReport>('/symbols/translate', {
        projectId, confirm: true, version: report.updatedAt,
      });
      onReportChange(next);
      setMissingOnly(false);
      onNotify('译文已缓存，仍有 ' + next.translation.missing + ' 条待翻译。');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTranslating(false);
    }
  };

  const filteredSymbols = useMemo(() => {
    const items = report?.symbols || [];
    const list = missingOnly && report?.translation.missing ? items.filter(item => !item.meaningZh) : items;
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.symbol.toLowerCase().includes(q) ||
        s.meaningZh?.toLowerCase().includes(q) ||
        s.meaning.toLowerCase().includes(q) ||
        (s.dimension || '').toLowerCase().includes(q),
    );
  }, [report, query, missingOnly]);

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
    <div className="research-panel-wrap sym-panel">
      <div className="rp-header">
        <div className="rp-title-row" title={projectName}>
          <Sigma size={17} />
          <h3>全局数学符号表</h3>
          <span className="rp-free-tag">本地扫描与词库 · 0 Token</span>
        </div>
        <div className="rp-header-actions">
          <button type="button" className="rp-mini-btn" onClick={() => setEditing({
            symbol: '', meaning: '', meaningZh: '', dimension: '', category: 'scalar', confirmed: true,
          })}>
            <Plus size={13} /> 新增符号
          </button>
          <button type="button" className="primary" disabled={scanning || translating} onClick={() => void handleScan()}>
            {scanning ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            {scanning ? '正在扫描…' : '一键扫描'}
          </button>
        </div>
      </div>

      <div className={`sym-inject-bar ${report?.injectIntoAgent ? 'is-on' : ''}`}>
        <div className="sym-inject-info" title="开启后，发送消息时会附带项目符号的原文和维度约定。">
          <Sparkles size={14} />
          <strong>注入对话上下文</strong>
          <span>约 {report?.estimatedInjectTokens ?? 0} tokens</span>
        </div>
        <button type="button" role="switch" aria-checked={Boolean(report?.injectIntoAgent)}
          className={`sym-switch-btn ${report?.injectIntoAgent ? 'is-on' : ''}`}
          disabled={togglingInject || !report || (!report.injectIntoAgent && !report.symbols.length)}
          onClick={() => void handleToggleInject()}>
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
          <div className="sym-summary">
            <span>已确认 <b>{report.summary.confirmedSymbols}</b> / {report.summary.totalSymbols}</span>
            <span>冲突 <b>{report.summary.conflictCount}</b></span>
            <span>量纲 <b>{report.summary.unitIssueCount}</b></span>
            {report.translation.missing ? (
              <span className="sym-translate-tools">
                <button className="rp-mini-btn" title="只看待翻译释义" aria-pressed={missingOnly}
                  onClick={() => {setMissingOnly(!missingOnly); setSubtab('list');}}>
                  待译 {report.translation.missing}
                </button>
                <button className="rp-mini-btn" disabled={translating || scanning} onClick={() => setTranslatePrompt(true)}
                  title="只翻译缺项，确认后将消耗 Token">
                  {translating ? <Loader2 className="spin" size={14} /> : <Languages size={14} />}
                  {translating ? '翻译中…' : '模型翻译'}
                </button>
              </span>
            ) : <span><Check size={14} /> 无待译项</span>}
          </div>
          <div className="rp-filter-bar">
            <div className="rp-subtabs">
              <button
                type="button"
                className={subtab === 'list' ? 'active' : ''}
                onClick={() => setSubtab('list')}
              >
                符号 <em className="tab-count">{filteredSymbols.length}</em>
              </button>
              <button
                type="button"
                className={subtab === 'alerts' ? 'active' : ''}
                onClick={() => setSubtab('alerts')}
              >
                告警 <em className="tab-count">{totalAlerts}</em>
              </button>
            </div>

            {subtab === 'list' && (
              <div className="sym-search-box">
                <Search size={13} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索符号、中英释义或维度"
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
                <SymbolTable items={filteredSymbols}
                  maxCount={report.symbols.reduce((max, item) => Math.max(max, item.occurrences), 0)}
                  jump={onJumpToLocation} notify={onNotify} remove={setDeleting}
                  edit={(item) => setEditing({
                    id: item.id, symbol: item.symbol, meaning: item.meaning,
                    meaningZh: item.zhSource === 'original' ? '' : item.meaningZh || '',
                    initialZh: item.zhSource === 'original' ? '' : item.meaningZh || '',
                    dimension: item.dimension || '', category: item.category, confirmed: item.confirmed,
                  })} />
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
                          <strong className="rp-acr-tag"><SymbolMath text={c.title} /></strong>
                        </div>
                      </div>
                      <p className="rp-issue-detail">
                        {c.kind === 'style_mix' ? <>
                          基符号 <SymbolMath kind="symbol" text={c.baseSymbol} />
                          {c.id.startsWith('style-bold-')
                            ? ' 使用了不同的粗体命令，请核对并统一。'
                            : ' 同时用于标量和向量或矩阵，请核对是否存在含义混淆。'}
                        </> : <SymbolMath text={c.detail} />}
                      </p>
                      <div className="sym-loc-list">
                        {c.locations.map((loc, idx) => (
                          <div className="sym-loc-item" key={`${loc.file}-${loc.line}-${idx}`}>
                            <LocationLink loc={loc} jump={onJumpToLocation} />
                            <div className="sym-loc-snippet">
                              {loc.meaning && <Meaning meaning={loc.meaning} meaningZh={loc.meaningZh} />}
                              <details><summary>查看上下文</summary><SymbolContext text={loc.snippet} /></details>
                            </div>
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
                          <strong className="rp-acr-tag"><SymbolMath text={u.title} /></strong>
                        </div>
                        <div className="sym-variant-pills">
                          {u.variants.map((v) => (
                            <span className="rp-cat-badge" key={v}>
                              <SymbolMath text={v} />
                            </span>
                          ))}
                        </div>
                      </div>
                      <p className="rp-issue-detail"><SymbolMath text={u.detail} /></p>
                      <div className="sym-loc-list">
                        {u.locations.map((loc, idx) => (
                          <div className="sym-loc-item" key={`${loc.file}-${loc.line}-${idx}`}>
                            <LocationLink loc={loc} jump={onJumpToLocation} />
                            <span className="rp-cat-badge"><SymbolMath text={loc.unit} /></span>
                            <details className="sym-loc-snippet"><summary>查看上下文</summary><SymbolContext text={loc.snippet} /></details>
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

      {translatePrompt && report && (
        <div className="modal-backdrop">
          <section className="ide-modal rp-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="sym-translate-title">
            <div className="modal-title"><h2 id="sym-translate-title">使用模型补译中文释义？</h2></div>
            <p>将向当前配置的模型发送 {report.translation.batchSize} 条待翻译的原文释义。公式用占位符替代，译文缓存到本项目。</p>
            <p className="modal-help">本次输入约 {report.translation.estimatedInputTokens} Token，输出另计，可能产生费用。也可取消后手动编辑译文。</p>
            <div className="modal-actions">
              <button autoFocus onClick={() => setTranslatePrompt(false)}>取消</button>
              <button className="primary" onClick={() => void translateMissing()}>确认翻译 {report.translation.batchSize} 条</button>
            </div>
          </section>
        </div>
      )}
      {deleting && (
        <div className="modal-backdrop">
          <section className="ide-modal rp-confirm-modal" role="dialog" aria-modal="true" aria-label="删除符号">
            <p>确认从项目符号表中删除 <SymbolMath kind="symbol" text={deleting.symbol} /> 及其译文？论文原文将保留。</p>
            <div className="modal-actions">
              <button autoFocus onClick={() => setDeleting(undefined)}>取消</button>
              <button className="danger" onClick={() => void handleDeleteItem(deleting)}>确认删除</button>
            </div>
          </section>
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
                  placeholder="例如：\mathbf{h}_{mk} 或 P_m^{\max}"
                />
              </label>

              <label>
                <span>实时 KaTeX 预览</span>
                <div className="sym-modal-preview">
                  {editing.symbol.trim() ? (
                    <SymbolMath kind="symbol" text={editing.symbol} />
                  ) : (
                    <small>输入符号后预览</small>
                  )}
                </div>
              </label>

              <label className="full-span">
                <span>原文释义（中英文均可）</span>
                <input
                  value={editing.meaning}
                  onChange={(e) => setEditing({...editing, meaning: e.target.value,
                    meaningZh: editing.meaningZh === editing.initialZh ? '' : editing.meaningZh})}
                  placeholder="例如：AP m 到用户 k 的等效下行信道向量"
                />
              </label>

              <label className="full-span">
                <span>中文译文（选填，留空使用本地词库）</span>
                <input value={editing.meaningZh} maxLength={480}
                  onChange={(e) => setEditing({...editing, meaningZh: e.target.value})}
                  placeholder="可手动补译或修订，原文将保留" />
              </label>

              <label>
                <span>维度 / 取值集合（可选）</span>
                <input
                  value={editing.dimension}
                  onChange={(e) => setEditing({...editing, dimension: e.target.value})}
                  placeholder="例如：\in \mathbb{C}^{N \times 1}"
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

            <div className="sym-edit-preview">
              {editing.meaningZh && <strong><SymbolMath text={editing.meaningZh} /></strong>}
              <div><SymbolMath text={editing.meaning} /></div>
              {editing.dimension && <SymbolMath kind="dimension" text={editing.dimension} />}
            </div>
            {error && <p role="alert">{error}</p>}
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
