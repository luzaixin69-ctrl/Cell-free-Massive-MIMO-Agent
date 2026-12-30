import {useEffect, useState} from 'react';
import {AlertTriangle, Check, Download, FileText, Loader2, X} from 'lucide-react';

export type ExportFormat = 'md' | 'html' | 'docx' | 'pdf';

export type PdfEngineProbe = {
  chromium: {available: boolean; executable?: string; detail: string};
  xelatex: {available: boolean; executable?: string; detail: string};
  pdflatex: {available: boolean; executable?: string; detail: string};
  preferred: 'chromium' | 'xelatex' | 'html-fallback';
};

export type ExportResult = {
  fileName: string;
  mimeType: string;
  base64: string;
  byteLength: number;
  engine: string;
  note?: string;
  degraded?: boolean;
};

const FORMATS: Array<{id: ExportFormat; label: string; hint: string}> = [
  {id: 'md', label: 'Markdown', hint: '原样导出，公式保留 LaTeX 源码'},
  {id: 'docx', label: 'Word (.docx)', hint: '纯 JS 生成，公式转 KaTeX 图片，无需安装 Word'},
  {id: 'pdf', label: 'PDF', hint: '优先用本机浏览器渲染，公式与中文完整'},
  {id: 'html', label: 'HTML', hint: '自包含单文件，可离线打开或浏览器打印'},
];

async function ideReq<T = any>(path: string, body?: unknown, method?: string): Promise<T> {
  const r = await fetch('/api/ide' + path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '导出失败');
  return data;
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], {type: mimeType});
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export default function ExportDialog({
  open,
  defaultTitle,
  markdown,
  subtitle,
  onClose,
  onNotify,
}: {
  open: boolean;
  defaultTitle: string;
  markdown: string;
  subtitle?: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}) {
  const [title, setTitle] = useState(defaultTitle);
  const [format, setFormat] = useState<ExportFormat>('md');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [engines, setEngines] = useState<PdfEngineProbe | null>(null);
  const [last, setLast] = useState<ExportResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle);
    setError('');
    setLast(null);
    void ideReq<PdfEngineProbe>('/export/engines')
      .then(setEngines)
      .catch(() => setEngines(null));
  }, [open, defaultTitle]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const doExport = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await ideReq<ExportResult>('/export', {
        title: title.trim() || defaultTitle,
        markdown,
        subtitle,
        format,
      });
      // Browser download only — the server never writes into the user's filesystem.
      const blob = base64ToBlob(result.base64, result.mimeType);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setLast(result);
      onNotify(
        result.degraded
          ? `已降级导出 ${result.fileName}（${result.engine}）`
          : `已下载 ${result.fileName}（${formatBytes(result.byteLength)}，${result.engine}）`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pdfPathLabel = !engines
    ? '正在检测本机可用的 PDF 引擎…'
    : engines.preferred === 'chromium'
      ? `将使用 headless Chromium（${engines.chromium.executable}）渲染，公式走 KaTeX，中文正常。`
      : engines.preferred === 'xelatex'
        ? `未找到可用浏览器，将使用本机 TeX Live 的 xelatex（${engines.xelatex.executable}）。`
        : '本机既无可用浏览器也无 xelatex，PDF 将降级为自包含 HTML，请用浏览器「打印 → 另存为 PDF」。';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal export-modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h3>
            <FileText size={16} /> 生成文件并下载
          </h3>
          <button className="icon-mini" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </header>

        <div className="export-body">
          <label className="export-field">
            <span>文件标题</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="导出内容的标题"
            />
            <small>最终文件名为「标题 + 时间戳」，非法字符会自动替换。</small>
          </label>

          <div className="export-formats">
            {FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={'export-format' + (format === f.id ? ' active' : '')}
                onClick={() => setFormat(f.id)}
              >
                <strong>{f.label}</strong>
                <span>{f.hint}</span>
              </button>
            ))}
          </div>

          {format === 'pdf' && (
            <div className={'export-engine' + (engines?.preferred === 'html-fallback' ? ' warn' : '')}>
              <AlertTriangle size={13} />
              <div>
                <p>{pdfPathLabel}</p>
                {engines && (
                  <ul>
                    <li>headless Chromium：{engines.chromium.detail}</li>
                    <li>xelatex：{engines.xelatex.detail}</li>
                    <li>pdflatex：{engines.pdflatex.detail}</li>
                  </ul>
                )}
              </div>
            </div>
          )}

          {format === 'docx' && (
            <div className="export-engine">
              <AlertTriangle size={13} />
              <div>
                <p>
                  .docx 由纯 JS 的 <code>docx</code> 库生成，<b>不依赖本机安装的 Word</b>。
                  若本机有 Chrome / Edge，公式会渲染成图片插入；否则降级为等宽 LaTeX 源码。
                </p>
              </div>
            </div>
          )}

          <div className="export-preview">
            <span>将导出 {markdown.length.toLocaleString()} 字符</span>
            {subtitle && <span>附注：{subtitle}</span>}
          </div>

          {error && (
            <div className="export-error">
              <AlertTriangle size={13} /> {error}
            </div>
          )}

          {last && (
            <div className={'export-result' + (last.degraded ? ' warn' : '')}>
              <Check size={13} />
              <div>
                <strong>{last.fileName}</strong>
                <span>
                  {formatBytes(last.byteLength)} · {last.engine}
                </span>
                {last.note && <p>{last.note}</p>}
              </div>
            </div>
          )}
        </div>

        <footer className="modal-foot">
          <button onClick={onClose}>关闭</button>
          <button className="primary" disabled={busy || !markdown.trim()} onClick={() => void doExport()}>
            {busy ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
            <span>{busy ? '正在生成…' : '生成并下载'}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
