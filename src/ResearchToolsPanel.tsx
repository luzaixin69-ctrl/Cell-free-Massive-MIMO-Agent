import {useEffect, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSearch,
  FileText,
  Image as ImageIcon,
  Info,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';

export type ResearchTab = 'editor' | 'audit' | 'compile' | 'figures' | 'polish';

export type AuditIssue = {
  id: string;
  severity: 'error' | 'warning' | 'info';
  category: 'acronym' | 'crossref' | 'bibtex' | 'pdf' | 'privacy';
  title: string;
  detail: string;
  file?: string;
  line?: number;
  snippet?: string;
};

export type AuditReport = {
  projectRoot: string;
  mainTex: string;
  texFiles: string[];
  bibFiles: string[];
  pdfFiles: {
    file: string;
    pages?: number;
    pdfVersion?: string;
    pageSizeInches?: {width: number; height: number};
    encrypted?: boolean;
    fileSizeBytes: number;
    fonts: {name: string; type: string; embedded: boolean}[];
    unembeddedCount: number;
    type3Count: number;
  }[];
  epsFiles: string[];
  summary: {
    total: number;
    error: number;
    warning: number;
    info: number;
    byCategory: Record<'acronym' | 'crossref' | 'bibtex' | 'pdf' | 'privacy', number>;
  };
  issues: AuditIssue[];
  tools: {pdfinfo: boolean; pdffonts: boolean};
  generatedAt: string;
};

export type CompileResult = {
  buildId: string;
  ok: boolean;
  mainTex: string;
  engine: string;
  durationMs: number;
  isolatedDir: string;
  pdfUrl?: string;
  pdfFileName?: string;
  pdfInfo?: {pages?: number; pdfVersion?: string; fileSizeBytes: number};
  diagnostics: {severity: 'error' | 'warning' | 'overfull'; file?: string; line?: number; message: string}[];
  counts: {errors: number; warnings: number; overfull: number};
  logTail: string;
  fullLog: string;
  completedAt: string;
};

export type FigureCandidate = {
  path: string;
  name: string;
  sizeBytes: number;
  existingPdf?: {path: string; sizeBytes: number; widthIn?: number; heightIn?: number; pdfVersion?: string};
  existingEps?: string;
};

export type MatlabExportResult = {
  jobId: string;
  ok: boolean;
  matlabAvailable: boolean;
  matlabPath?: string;
  template: 'ieee-single' | 'ieee-double';
  widthIn: number;
  heightIn: number;
  fontSize: number;
  isolatedDir: string;
  durationMs: number;
  results: {
    sourceFig: string;
    outputPdfName: string;
    pdfUrl: string;
    isolatedPath: string;
    ok: boolean;
    error?: string;
    before?: {path: string; widthIn?: number; heightIn?: number; fileSizeBytes: number};
    after?: {
      widthIn?: number;
      heightIn?: number;
      pdfVersion?: string;
      fileSizeBytes: number;
      fontCount: number;
      allEmbedded: boolean;
      fonts: string[];
    };
  }[];
  log: string;
  error?: string;
  completedAt: string;
};

type DiffPart = {value: string; added?: boolean; removed?: boolean};

async function ideApi<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch('/api/ide' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}

const CAT_LABELS: Record<'all' | AuditIssue['category'], string> = {
  all: '全部',
  acronym: '缩写异常',
  crossref: '图表与引用',
  bibtex: 'BibTeX',
  pdf: 'PDF 与字体',
  privacy: '盲审隐私',
};

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function ResearchToolsPanel({
  activeTab,
  projectId,
  projectName,
  activeFile,
  modelLoggedIn,
  onJumpToLocation,
  onApplyTextToEditor,
  onOpenMainTex,
  onOpenModelModal,
  onNotify,
  auditReport,
  setAuditReport,
  compileResult,
  setCompileResult,
}: {
  activeTab: Exclude<ResearchTab, 'editor'>;
  projectId: string;
  projectName?: string;
  activeFile?: {path: string; content: string};
  modelLoggedIn: boolean;
  onJumpToLocation: (file: string, line?: number, returnTab?: Exclude<ResearchTab, 'editor'>) => void;
  onApplyTextToEditor: (nextText: string) => void;
  onOpenMainTex: (texPath: string) => void;
  onOpenModelModal: () => void;
  onNotify: (msg: string) => void;
  auditReport?: AuditReport;
  setAuditReport: (r: AuditReport | undefined) => void;
  compileResult?: CompileResult;
  setCompileResult: (r: CompileResult | undefined) => void;
}) {
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditFilter, setAuditFilter] = useState<'all' | AuditIssue['category']>('all');
  const [auditError, setAuditError] = useState('');

  const [compileBusy, setCompileBusy] = useState(false);
  const [compileError, setCompileError] = useState('');
  const [compileSubTab, setCompileSubTab] = useState<'preview' | 'diagnostics' | 'log'>('preview');
  const [selectedMainTex, setSelectedMainTex] = useState('');

  const [figLoading, setFigLoading] = useState(false);
  const [matlabAvailable, setMatlabAvailable] = useState<boolean | null>(null);
  const [matlabPath, setMatlabPath] = useState<string | null>(null);
  const [figures, setFigures] = useState<FigureCandidate[]>([]);
  const [selectedFigs, setSelectedFigs] = useState<Set<string>>(new Set());
  const [template, setTemplate] = useState<'ieee-single' | 'ieee-double'>('ieee-single');
  const [heightIn, setHeightIn] = useState('2.65');
  const [fontSize, setFontSize] = useState('8');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportResult, setExportResult] = useState<MatlabExportResult>();
  const [previewExportUrl, setPreviewExportUrl] = useState('');
  const [figError, setFigError] = useState('');

  // Protected replace & polish state
  const [replaceFrom, setReplaceFrom] = useState('');
  const [replaceTo, setReplaceTo] = useState('');
  const [replaceScope, setReplaceScope] = useState<'body' | 'math' | 'all'>('body');
  const [replacePreview, setReplacePreview] = useState<{text: string; count: number; diff: DiffPart[]}>();
  const [replaceBusy, setReplaceBusy] = useState(false);
  const [polishLevel, setPolishLevel] = useState<'light' | 'medium' | 'deep'>('light');
  const [polishInput, setPolishInput] = useState('');
  const [polishUseEditor, setPolishUseEditor] = useState(true);
  const [polishBusy, setPolishBusy] = useState(false);
  const [polishPreview, setPolishPreview] = useState<{text: string; diff: DiffPart[]; lockedCount: number}>();
  const [polishError, setPolishError] = useState('');

  useEffect(() => {
    setAuditError('');
    setCompileError('');
    setExportResult(undefined);
    setPreviewExportUrl('');
    setFigError('');
    setReplacePreview(undefined);
    setPolishPreview(undefined);
    setSelectedMainTex('');
  }, [projectId]);

  useEffect(() => {
    if (activeTab === 'figures' && projectId) {
      void loadFigures();
    }
  }, [activeTab, projectId]);

  const runAudit = async () => {
    if (!projectId) return;
    setAuditBusy(true);
    setAuditError('');
    try {
      const report = await ideApi<AuditReport>('/research/audit', {
        projectId,
        mainTex: selectedMainTex || undefined,
      });
      setAuditReport(report);
      if (report.mainTex && !selectedMainTex) setSelectedMainTex(report.mainTex);
      onNotify(`论文体检完成：共发现 ${report.summary.total} 项（错误 ${report.summary.error}，警告 ${report.summary.warning}）。`);
    } catch (e) {
      setAuditError((e as Error).message);
    } finally {
      setAuditBusy(false);
    }
  };

  const runCompile = async () => {
    if (!projectId) return;
    setCompileBusy(true);
    setCompileError('');
    try {
      const res = await ideApi<CompileResult>('/research/compile', {
        projectId,
        mainTex: selectedMainTex || auditReport?.mainTex || undefined,
      });
      setCompileResult(res);
      setCompileSubTab(res.pdfUrl ? 'preview' : 'diagnostics');
      onNotify(
        res.ok
          ? `隔离编译成功（${(res.durationMs / 1000).toFixed(1)}s，${res.pdfInfo?.pages ?? '?'} 页），原目录零污染。`
          : `编译结束（错误 ${res.counts.errors}，警告 ${res.counts.warnings}），请查看诊断日志。`,
      );
    } catch (e) {
      setCompileError((e as Error).message);
    } finally {
      setCompileBusy(false);
    }
  };

  const loadFigures = async () => {
    if (!projectId) return;
    setFigLoading(true);
    setFigError('');
    try {
      const data = await ideApi<{matlabAvailable: boolean; matlabPath: string | null; figures: FigureCandidate[]}>(
        `/research/figures?projectId=${encodeURIComponent(projectId)}`,
      );
      setMatlabAvailable(data.matlabAvailable);
      setMatlabPath(data.matlabPath);
      setFigures(data.figures);
      setSelectedFigs((prev) => {
        if (prev.size > 0) return prev;
        return new Set(data.figures.slice(0, 1).map((f) => f.path));
      });
    } catch (e) {
      setFigError((e as Error).message);
    } finally {
      setFigLoading(false);
    }
  };

  const runMatlabExport = async () => {
    if (!projectId || !selectedFigs.size) return;
    setExportBusy(true);
    setFigError('');
    try {
      const res = await ideApi<MatlabExportResult>('/research/figures/export', {
        projectId,
        files: [...selectedFigs],
        template,
        heightIn: Number(heightIn) || undefined,
        fontSize: Number(fontSize) || undefined,
      });
      setExportResult(res);
      const firstOk = res.results.find((r) => r.ok);
      if (firstOk) setPreviewExportUrl(firstOk.pdfUrl);
      if (res.error) setFigError(res.error);
      else onNotify(`MATLAB 矢量 PDF 导出完成：${res.results.filter((r) => r.ok).length}/${res.results.length} 成功，已存入隔离目录。`);
    } catch (e) {
      setFigError((e as Error).message);
    } finally {
      setExportBusy(false);
    }
  };

  const runReplacePreview = async () => {
    if (!activeFile) {
      setPolishError('请先在左侧文件树打开一个 .tex 文件，再执行受保护替换。');
      return;
    }
    setReplaceBusy(true);
    setPolishError('');
    try {
      const res = await ideApi<{text: string; count: number; diff: DiffPart[]}>('/research/replace-preview', {
        text: activeFile.content,
        from: replaceFrom,
        to: replaceTo,
        scope: replaceScope,
      });
      setReplacePreview(res);
      onNotify(`受保护替换扫描完成：匹配 ${res.count} 处（已自动跳过命令、引用、标签、路径与注释）。`);
    } catch (e) {
      setPolishError((e as Error).message);
    } finally {
      setReplaceBusy(false);
    }
  };

  const runPolishPreview = async () => {
    const sourceText = polishUseEditor ? activeFile?.content || '' : polishInput;
    if (!sourceText.trim()) {
      setPolishError(polishUseEditor ? '请先打开 .tex 文件，或切换为“粘贴段落润色”。' : '请输入待润色的英文或中文学术段落。');
      return;
    }
    setPolishBusy(true);
    setPolishError('');
    setPolishPreview(undefined);
    try {
      const res = await ideApi<{text: string; diff: DiffPart[]; lockedCount: number}>('/research/polish-preview', {
        text: sourceText,
        level: polishLevel,
      });
      setPolishPreview(res);
      onNotify(`分级润色保护校验通过（已锁定 ${res.lockedCount} 个公式/引用/限定词），请核对红绿差异。`);
    } catch (e) {
      setPolishError((e as Error).message);
    } finally {
      setPolishBusy(false);
    }
  };

  if (!projectId) {
    return (
      <div className="tool-empty-state">
        <Wrench size={28} />
        <h3>请先打开一个本地科研项目</h3>
        <p>打开包含论文 .tex、.bib 或 MATLAB .fig 的本地文件夹后，即可使用深度体检、LaTeX 隔离编译、MATLAB 出图规范化与受保护替换。</p>
      </div>
    );
  }

  if (activeTab === 'audit') {
    const filteredIssues = (auditReport?.issues || []).filter(
      (i) => auditFilter === 'all' || i.category === auditFilter,
    );
    return (
      <div className="tool-panel">
        <div className="tool-header">
          <div>
            <h3>
              <FileSearch size={17} /> 论文一键深度体检
            </h3>
            <p className="tool-sub">
              只读扫描 <b>{projectName}</b> 的缩写、图表引用、BibTeX、PDF 字体嵌入与 EPS 盲审隐私，绝不改动原稿。
            </p>
          </div>
          <button className="primary" onClick={runAudit} disabled={auditBusy}>
            <RefreshCw size={15} className={auditBusy ? 'spin' : ''} />
            {auditBusy ? '体检扫描中…' : auditReport ? '重新体检' : '一键深度体检'}
          </button>
        </div>

        {auditError && <div className="tool-alert error">{auditError}</div>}

        {auditReport ? (
          <>
            <div className="kpi-grid">
              <div className="kpi-card error">
                <span>严重问题</span>
                <strong>{auditReport.summary.error}</strong>
              </div>
              <div className="kpi-card warning">
                <span>待核查警告</span>
                <strong>{auditReport.summary.warning}</strong>
              </div>
              <div className="kpi-card info">
                <span>优化提示</span>
                <strong>{auditReport.summary.info}</strong>
              </div>
              <div className="kpi-card neutral">
                <span>主文档 / PDF</span>
                <strong>
                  {auditReport.texFiles.length} tex · {auditReport.pdfFiles.length} pdf
                </strong>
              </div>
            </div>

            <div className="filter-pills">
              {(['all', 'acronym', 'crossref', 'bibtex', 'pdf', 'privacy'] as const).map((cat) => {
                const count =
                  cat === 'all' ? auditReport.summary.total : auditReport.summary.byCategory[cat];
                return (
                  <button
                    key={cat}
                    className={auditFilter === cat ? 'pill active' : 'pill'}
                    onClick={() => setAuditFilter(cat)}
                  >
                    {CAT_LABELS[cat]} <span>{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="issue-list">
              {filteredIssues.length ? (
                filteredIssues.map((item) => {
                  const canJump =
                    !!item.file && /\.(tex|bib|cls|sty|md|txt|m|py|ts|js)$/i.test(item.file);
                  return (
                    <article
                      key={item.id}
                      className={`issue-card sev-${item.severity} ${canJump ? 'clickable' : ''}`}
                      onClick={() => canJump && onJumpToLocation(item.file!, item.line, 'audit')}
                    >
                      <div className="issue-top">
                        <span className={`sev-badge ${item.severity}`}>
                          {item.severity === 'error' ? (
                            <XCircle size={13} />
                          ) : item.severity === 'warning' ? (
                            <AlertTriangle size={13} />
                          ) : (
                            <Info size={13} />
                          )}
                          {item.severity === 'error' ? '错误' : item.severity === 'warning' ? '警告' : '提示'}
                        </span>
                        <span className="cat-tag">{CAT_LABELS[item.category]}</span>
                        {item.file && (
                          <span className="issue-loc">
                            {item.file}
                            {item.line ? ` : L${item.line}` : ''}
                          </span>
                        )}
                      </div>
                      <h4>{item.title}</h4>
                      <p>{item.detail}</p>
                      {item.snippet && <code className="issue-snippet">{item.snippet}</code>}
                      {canJump && (
                        <div className="issue-jump-hint">点击定位到编辑器对应行 →</div>
                      )}
                    </article>
                  );
                })
              ) : (
                <div className="tool-ok-box">
                  <CheckCircle2 size={20} /> 当前分类未发现异常。
                </div>
              )}
            </div>

            {auditReport.pdfFiles.length > 0 && (
              <details className="pdf-summary-box" open={auditFilter === 'pdf'}>
                <summary>
                  PDF 版本与字体嵌入明细（{auditReport.pdfFiles.length} 个文件 · pdfinfo/pdffonts）
                </summary>
                <div className="table-wrap">
                  <table className="compact-table">
                    <thead>
                      <tr>
                        <th>文件</th>
                        <th>PDF</th>
                        <th>页数 / 尺寸 (in)</th>
                        <th>字体嵌入</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditReport.pdfFiles.map((pdf) => (
                        <tr key={pdf.file}>
                          <td title={pdf.file}>{pdf.file}</td>
                          <td>v{pdf.pdfVersion || '?'}</td>
                          <td>
                            {pdf.pages ?? '?'}p
                            {pdf.pageSizeInches
                              ? ` · ${pdf.pageSizeInches.width}×${pdf.pageSizeInches.height}"`
                              : ''}
                          </td>
                          <td className={pdf.unembeddedCount > 0 ? 'text-error' : 'text-ok'}>
                            {pdf.fonts.length} 字体 ·{' '}
                            {pdf.unembeddedCount === 0
                              ? '全部嵌入'
                              : `${pdf.unembeddedCount} 未嵌入`}
                            {pdf.type3Count > 0 ? ` · ${pdf.type3Count} Type3` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </>
        ) : (
          <div className="tool-guide">
            <ShieldCheck size={22} />
            <div>
              <b>五维自动化论文体检</b>
              <ul>
                <li>缩写规范：检测正文重复展开、前向引用与未定义常用通信缩写。</li>
                <li>图表与交叉引用：定位未引用的 Table / Figure / Proposition 标签与断链引用。</li>
                <li>BibTeX 校验：核查缺失必填字段、重复键与从未引用的孤立条目。</li>
                <li>PDF 字体与版本：调用本机 pdfinfo / pdffonts 核对字体全嵌入与 Type 3 位图字体。</li>
                <li>盲审隐私检测：扫描 .eps 头部 %%Title 是否泄露本机路径或隐私目录。</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (activeTab === 'compile') {
    const texOptions = auditReport?.texFiles || (activeFile?.path.endsWith('.tex') ? [activeFile.path] : []);
    return (
      <div className="tool-panel">
        <div className="tool-header">
          <div>
            <h3>
              <FileText size={17} /> LaTeX 隔离编译与 PDF 预览
            </h3>
            <p className="tool-sub">
              复制工程至独立构建目录并运行本机 TeX Live，<b>原论文目录零写入、零污染</b>。
            </p>
          </div>
          <div className="tool-actions-inline">
            {texOptions.length > 1 && (
              <select
                aria-label="主 TeX 文件"
                value={selectedMainTex || auditReport?.mainTex || ''}
                onChange={(e) => setSelectedMainTex(e.target.value)}
              >
                {texOptions.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
            <button className="primary" onClick={runCompile} disabled={compileBusy}>
              <Play size={14} />
              {compileBusy ? '隔离编译中…' : '一键隔离编译'}
            </button>
          </div>
        </div>

        {compileError && <div className="tool-alert error">{compileError}</div>}

        {compileResult ? (
          <>
            <div className={`compile-banner ${compileResult.ok ? 'ok' : 'warn'}`}>
              <div>
                <strong>{compileResult.ok ? '隔离编译成功' : '编译存在错误'}</strong>
                <span>
                  {compileResult.mainTex} · {compileResult.engine} ·{' '}
                  {(compileResult.durationMs / 1000).toFixed(1)}s
                  {compileResult.pdfInfo
                    ? ` · ${compileResult.pdfInfo.pages ?? '?'} 页 · PDF ${compileResult.pdfInfo.pdfVersion || ''} · ${fmtBytes(compileResult.pdfInfo.fileSizeBytes)}`
                    : ''}
                </span>
              </div>
              {compileResult.pdfUrl && (
                <a
                  className="mini-link"
                  href={compileResult.pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  新窗口预览 <ExternalLink size={13} />
                </a>
              )}
            </div>

            <div className="subtab-bar">
              <button
                className={compileSubTab === 'preview' ? 'active' : ''}
                onClick={() => setCompileSubTab('preview')}
                disabled={!compileResult.pdfUrl}
              >
                PDF 预览
              </button>
              <button
                className={compileSubTab === 'diagnostics' ? 'active' : ''}
                onClick={() => setCompileSubTab('diagnostics')}
              >
                警告与 Overfull ({compileResult.diagnostics.length})
              </button>
              <button
                className={compileSubTab === 'log' ? 'active' : ''}
                onClick={() => setCompileSubTab('log')}
              >
                编译日志
              </button>
              <span className="diag-counts">
                错误 {compileResult.counts.errors} · 警告 {compileResult.counts.warnings} · Overfull{' '}
                {compileResult.counts.overfull}
              </span>
            </div>

            {compileSubTab === 'preview' && compileResult.pdfUrl && (
              <div className="pdf-preview-frame">
                <iframe src={compileResult.pdfUrl} title="隔离编译 PDF 预览" />
              </div>
            )}

            {compileSubTab === 'diagnostics' && (
              <div className="issue-list">
                {compileResult.diagnostics.length ? (
                  compileResult.diagnostics.map((d, i) => (
                    <article
                      key={i}
                      className={`issue-card sev-${d.severity === 'error' ? 'error' : d.severity === 'overfull' ? 'info' : 'warning'} ${d.file && d.line ? 'clickable' : ''}`}
                      onClick={() =>
                        d.file && d.line && onJumpToLocation(d.file, d.line, 'compile')
                      }
                    >
                      <div className="issue-top">
                        <span
                          className={`sev-badge ${d.severity === 'error' ? 'error' : d.severity === 'overfull' ? 'info' : 'warning'}`}
                        >
                          {d.severity === 'error'
                            ? '错误'
                            : d.severity === 'overfull'
                              ? 'Overfull'
                              : '警告'}
                        </span>
                        {d.file && (
                          <span className="issue-loc">
                            {d.file}
                            {d.line ? ` : L${d.line}` : ''}
                          </span>
                        )}
                      </div>
                      <p>{d.message}</p>
                    </article>
                  ))
                ) : (
                  <div className="tool-ok-box">
                    <CheckCircle2 size={18} /> 无编译错误或警告。
                  </div>
                )}
              </div>
            )}

            {compileSubTab === 'log' && (
              <div className="compile-log-wrap">
                <small>隔离构建目录：{compileResult.isolatedDir}</small>
                <pre className="compile-log">{compileResult.logTail || compileResult.fullLog}</pre>
              </div>
            )}
          </>
        ) : (
          <div className="tool-guide">
            <FileText size={22} />
            <div>
              <b>安全隔离构建流程</b>
              <p>
                点击“一键隔离编译”后，系统会自动将当前项目的 .tex / .bib / .cls / figures 复制到应用私有 <code>data/ide/research/builds</code> 目录并调用 <code>latexmk -pdf</code>（或 pdflatex + bibtex）生成 PDF 与诊断列表。原始目录不会产生任何 .aux / .log 文件。
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (activeTab === 'figures') {
    return (
      <div className="tool-panel">
        <div className="tool-header">
          <div>
            <h3>
              <ImageIcon size={17} /> MATLAB R2023a 一键出图规范化
            </h3>
            <p className="tool-sub">
              按 IEEE 单栏（3.5 in）或双栏（7.16 in）规范批量导出矢量 PDF 到独立目录，<b>绝不覆盖原图</b>。
            </p>
          </div>
          <button onClick={loadFigures} disabled={figLoading}>
            <RefreshCw size={14} className={figLoading ? 'spin' : ''} /> 刷新 .fig
          </button>
        </div>

        {matlabAvailable === false && (
          <div className="tool-alert warning">
            本机未检测到 MATLAB 可执行文件（可配置后端环境变量 <code>MATLAB_BIN</code>）；已优雅降级，无法执行批处理导出。
          </div>
        )}
        {matlabAvailable === true && (
          <div className="tool-alert ok">
            已检测到本机 MATLAB（只读复制 .fig 后通过 <code>-batch</code> 静默导出矢量 PDF）。
          </div>
        )}
        {figError && <div className="tool-alert error">{figError}</div>}

        <div className="matlab-controls">
          <div className="template-group">
            <button
              className={template === 'ieee-single' ? 'tpl-btn active' : 'tpl-btn'}
              onClick={() => {
                setTemplate('ieee-single');
                setHeightIn('2.65');
                setFontSize('8');
              }}
            >
              <b>IEEE 单栏</b>
              <small>宽 3.50 in · 8 pt</small>
            </button>
            <button
              className={template === 'ieee-double' ? 'tpl-btn active' : 'tpl-btn'}
              onClick={() => {
                setTemplate('ieee-double');
                setHeightIn('3.20');
                setFontSize('9');
              }}
            >
              <b>IEEE 双栏</b>
              <small>宽 7.16 in · 9 pt</small>
            </button>
          </div>
          <div className="param-row">
            <label>
              高度 (in)
              <input
                type="number"
                step="0.1"
                min="1.5"
                max="9"
                value={heightIn}
                onChange={(e) => setHeightIn(e.target.value)}
              />
            </label>
            <label>
              字号 (pt)
              <input
                type="number"
                step="1"
                min="6"
                max="14"
                value={fontSize}
                onChange={(e) => setFontSize(e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={exportBusy || !selectedFigs.size || matlabAvailable === false}
              onClick={runMatlabExport}
            >
              <Play size={14} />
              {exportBusy ? 'MATLAB 导出中…' : `导出已选 (${selectedFigs.size})`}
            </button>
          </div>
        </div>

        <div className="fig-selector-head">
          <span>项目内 .fig 文件（{figures.length}）</span>
          <div>
            <button
              className="text-btn"
              onClick={() => setSelectedFigs(new Set(figures.map((f) => f.path)))}
              disabled={!figures.length}
            >
              全选
            </button>
            <button
              className="text-btn"
              onClick={() => setSelectedFigs(new Set())}
              disabled={!selectedFigs.size}
            >
              清空
            </button>
          </div>
        </div>

        <div className="fig-list">
          {figLoading ? (
            <p className="muted-center">正在扫描项目 .fig 文件…</p>
          ) : figures.length ? (
            figures.map((f) => {
              const checked = selectedFigs.has(f.path);
              return (
                <label key={f.path} className={`fig-row ${checked ? 'selected' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelectedFigs((prev) => {
                        const next = new Set(prev);
                        if (next.has(f.path)) next.delete(f.path);
                        else next.add(f.path);
                        return next;
                      })
                    }
                  />
                  <div className="fig-meta">
                    <b>{f.path}</b>
                    <small>
                      .fig {fmtBytes(f.sizeBytes)}
                      {f.existingPdf?.widthIn
                        ? ` · 现有 PDF: ${f.existingPdf.widthIn}×${f.existingPdf.heightIn} in`
                        : ''}
                    </small>
                  </div>
                </label>
              );
            })
          ) : (
            <p className="muted-center">当前项目中未发现 .fig 文件。</p>
          )}
        </div>

        {exportResult && exportResult.results.length > 0 && (
          <div className="export-results">
            <div className="export-summary-bar">
              <b>
                导出完成（{(exportResult.durationMs / 1000).toFixed(1)}s · 目标{' '}
                {exportResult.widthIn}×{exportResult.heightIn} in · Times New Roman{' '}
                {exportResult.fontSize}pt）
              </b>
              <small>独立输出目录：{exportResult.isolatedDir}</small>
            </div>
            <div className="table-wrap">
              <table className="compact-table">
                <thead>
                  <tr>
                    <th>源文件</th>
                    <th>导出前尺寸</th>
                    <th>导出后尺寸 / 字体</th>
                    <th>预览</th>
                  </tr>
                </thead>
                <tbody>
                  {exportResult.results.map((r) => (
                    <tr key={r.outputPdfName}>
                      <td>{r.sourceFig}</td>
                      <td>
                        {r.before?.widthIn
                          ? `${r.before.widthIn}×${r.before.heightIn}" (${fmtBytes(r.before.fileSizeBytes)})`
                          : '无原 PDF'}
                      </td>
                      <td>
                        {r.ok && r.after ? (
                          <>
                            <b>
                              {r.after.widthIn}×{r.after.heightIn}"
                            </b>{' '}
                            · {r.after.allEmbedded ? '字体全嵌入' : '含未嵌入字体'}
                            {r.after.fonts.length > 0 && (
                              <div className="font-chips">{r.after.fonts.slice(0, 3).join(', ')}</div>
                            )}
                          </>
                        ) : (
                          <span className="text-error">{r.error || '失败'}</span>
                        )}
                      </td>
                      <td>
                        {r.ok && (
                          <div className="inline-btns">
                            <button
                              className="text-btn"
                              onClick={() => setPreviewExportUrl(r.pdfUrl)}
                            >
                              预览
                            </button>
                            <a href={r.pdfUrl} target="_blank" rel="noreferrer">
                              打开 ↗
                            </a>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {previewExportUrl && (
              <div className="pdf-preview-frame compact">
                <iframe src={previewExportUrl} title="导出矢量 PDF 预览" />
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // activeTab === 'polish'
  return (
    <div className="tool-panel">
      <div className="tool-header">
        <div>
          <h3>
            <Sparkles size={17} /> 受保护替换与分级学术润色
          </h3>
          <p className="tool-sub">
            所有改动先生成红绿差异预览，仅写入编辑器缓冲区，必须由你二次确认才会保存磁盘。
          </p>
        </div>
        {!activeFile && auditReport?.mainTex && (
          <button onClick={() => onOpenMainTex(auditReport.mainTex)}>
            打开 {auditReport.mainTex}
          </button>
        )}
      </div>

      {polishError && <div className="tool-alert error">{polishError}</div>}

      <section className="subcard">
        <h4>1. 受保护术语与符号替换</h4>
        <p className="subcard-desc">
          精确区分正文与数学模式（含 <code>$...$</code>、<code>align</code>、<code>IEEEeqnarray</code>），自动跳过 <code>\cite</code>、<code>\label</code>、<code>\ref</code>、路径与注释。
        </p>
        <div className="replace-grid">
          <label>
            原术语
            <input
              value={replaceFrom}
              onChange={(e) => setReplaceFrom(e.target.value)}
              placeholder="例如 cell-free 或 AP"
            />
          </label>
          <label>
            替换为
            <input
              value={replaceTo}
              onChange={(e) => setReplaceTo(e.target.value)}
              placeholder="例如 Cell-Free"
            />
          </label>
          <label>
            替换范围
            <select
              value={replaceScope}
              onChange={(e) => setReplaceScope(e.target.value as 'body' | 'math' | 'all')}
            >
              <option value="body">仅正文（跳过公式）</option>
              <option value="math">仅数学模式</option>
              <option value="all">正文与数学</option>
            </select>
          </label>
        </div>
        <div className="subcard-actions">
          <button
            className="primary"
            disabled={replaceBusy || !activeFile || !replaceFrom}
            onClick={runReplacePreview}
          >
            {replaceBusy ? '生成差异中…' : '预览受保护替换'}
          </button>
          <small>{activeFile ? `目标文件：${activeFile.path}` : '请先在文件树打开一个 .tex 文件'}</small>
        </div>

        {replacePreview && (
          <div className="diff-box">
            <div className="diff-box-head">
              <span>匹配 {replacePreview.count} 处 · 红绿差异预览</span>
              <div className="inline-btns">
                <button onClick={() => setReplacePreview(undefined)}>取消</button>
                <button
                  className="primary"
                  disabled={replacePreview.count === 0}
                  onClick={() => {
                    onApplyTextToEditor(replacePreview.text);
                    setReplacePreview(undefined);
                    onNotify('已填入编辑器缓冲，原文件尚未改动；请检查差异后决定是否保存。');
                  }}
                >
                  填入编辑器缓冲
                </button>
              </div>
            </div>
            <RedGreenDiff changes={replacePreview.diff} />
          </div>
        )}
      </section>

      <section className="subcard">
        <h4>2. 分级学术润色（公式 / 引用 / 限定词锁定校验）</h4>
        <p className="subcard-desc">
          发送前自动用不可变占位符锁定公式、引用、数字单位（dB/GHz/bps/Hz）及技术限定词（only/convex/at least 等），返回后强制校验数量与顺序完全一致。
        </p>
        <div className="polish-mode-row">
          <label className="radio-pill">
            <input
              type="radio"
              checked={polishUseEditor}
              onChange={() => setPolishUseEditor(true)}
            />
            当前打开文件 {activeFile ? `(${activeFile.path})` : ''}
          </label>
          <label className="radio-pill">
            <input
              type="radio"
              checked={!polishUseEditor}
              onChange={() => setPolishUseEditor(false)}
            />
            粘贴指定段落（推荐润色摘要/引言）
          </label>
        </div>
        {!polishUseEditor && (
          <textarea
            className="polish-textarea"
            value={polishInput}
            onChange={(e) => setPolishInput(e.target.value)}
            placeholder="粘贴需要润色的 LaTeX 段落（例如摘要或引言段落）…"
          />
        )}
        <div className="subcard-actions">
          <select
            aria-label="润色等级"
            value={polishLevel}
            onChange={(e) => setPolishLevel(e.target.value as 'light' | 'medium' | 'deep')}
          >
            <option value="light">轻度 · 仅修正语法与拼写</option>
            <option value="medium">中度 · 改善句子连贯性</option>
            <option value="deep">深度 · IEEE 学术表达升级</option>
          </select>
          {modelLoggedIn ? (
            <button
              className="primary"
              disabled={polishBusy || (polishUseEditor ? !activeFile : !polishInput.trim())}
              onClick={runPolishPreview}
            >
              {polishBusy ? '润色并校验中…' : '生成润色差异'}
            </button>
          ) : (
            <button onClick={onOpenModelModal}>先连接 Codex / OpenAI API</button>
          )}
        </div>

        {polishPreview && (
          <div className="diff-box">
            <div className="diff-box-head">
              <span>保护校验通过（锁定 {polishPreview.lockedCount} 项）· 红绿差异</span>
              <div className="inline-btns">
                <button onClick={() => setPolishPreview(undefined)}>关闭</button>
                {polishUseEditor && activeFile && (
                  <button
                    className="primary"
                    onClick={() => {
                      onApplyTextToEditor(polishPreview.text);
                      setPolishPreview(undefined);
                      onNotify('润色结果已填入编辑器缓冲，原文件未自动写入。');
                    }}
                  >
                    填入编辑器缓冲
                  </button>
                )}
              </div>
            </div>
            <RedGreenDiff changes={polishPreview.diff} />
          </div>
        )}
      </section>
    </div>
  );
}

function RedGreenDiff({changes}: {changes: DiffPart[]}) {
  const hasChange = changes.some((c) => c.added || c.removed);
  if (!hasChange) return <pre className="rg-diff">无变更内容。</pre>;
  // Show changed chunks with brief surrounding context so huge .tex files stay readable
  const display: (DiffPart & {collapsed?: boolean})[] = [];
  changes.forEach((c, idx) => {
    if (c.added || c.removed) {
      display.push(c);
    } else {
      const lines = c.value.split('\n');
      if (lines.length <= 6) {
        display.push(c);
      } else {
        const keepHead = idx > 0 ? lines.slice(0, 2).join('\n') + '\n' : '';
        const keepTail = idx < changes.length - 1 ? '\n' + lines.slice(-2).join('\n') : '';
        if (keepHead) display.push({value: keepHead});
        display.push({value: `··· 省略 ${lines.length - 4} 行未改动内容 ···\n`, collapsed: true});
        if (keepTail) display.push({value: keepTail});
      }
    }
  });
  return (
    <pre className="rg-diff">
      {display.map((c, i) => (
        <span
          key={i}
          className={
            c.added ? 'rg-add' : c.removed ? 'rg-del' : c.collapsed ? 'rg-fold' : 'rg-ctx'
          }
        >
          {c.value}
        </span>
      ))}
    </pre>
  );
}
