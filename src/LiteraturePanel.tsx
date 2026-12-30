import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileDown,
  Globe,
  Loader2,
  Quote,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';

export type LiteratureSource = 'arxiv' | 'crossref' | 'semanticscholar';

export type LiteratureItem = {
  id: string;
  source: LiteratureSource;
  title: string;
  authors: {name: string}[];
  abstract?: string;
  year?: number;
  venue?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  month?: number;
  doi?: string;
  arxivId?: string;
  citationCount?: number;
  url: string;
  pdfUrl?: string;
  type?: string;
};

export type SourceStatus = {
  source: LiteratureSource;
  ok: boolean;
  count: number;
  ms: number;
  error?: string;
  rateLimited?: boolean;
  endpoint: string;
};

export type LiteratureSettings = {
  enabled: boolean;
  sources: LiteratureSource[];
  confirmBeforeSummary: boolean;
  timeoutMs: number;
};

export type PendingImportEntry = {
  key: string;
  title: string;
  bibtex: string;
  url: string;
  addedAt: string;
};

const SOURCE_LABEL: Record<LiteratureSource, string> = {
  arxiv: 'arXiv',
  crossref: 'Crossref',
  semanticscholar: 'Semantic Scholar',
};

const SOURCE_NOTE: Record<LiteratureSource, string> = {
  arxiv: '预印本全文摘要，通信方向覆盖最全',
  crossref: '正式发表信息（期刊、卷期页、DOI），用于校验和补全 BibTeX',
  semanticscholar: '被引数；无 API key 时限流严重，仅作补充',
};

const PENDING_KEY = 'research-workbench.literature.pending';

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

function loadPending(): PendingImportEntry[] {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePending(list: PendingImportEntry[]) {
  try {
    window.localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(0, 200)));
  } catch {
    // Quota or private mode: the list simply does not persist.
  }
}

function authorLine(item: LiteratureItem): string {
  const names = item.authors.map((a) => a.name).filter(Boolean);
  if (names.length === 0) return '作者未知';
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 3).join(', ')} et al.`;
}

function estimateSummaryTokens(items: LiteratureItem[]): number {
  const chars = items.reduce(
    (sum, it) => sum + it.title.length + (it.abstract?.length ?? 0) + 60,
    400,
  );
  return Math.ceil(chars / 4) + 500;
}

export default function LiteraturePanel({
  onNotify,
  onInsertText,
}: {
  onNotify: (msg: string) => void;
  onInsertText?: (text: string) => void;
}) {
  const [settings, setSettings] = useState<LiteratureSettings | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(12);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState<LiteratureItem[]>([]);
  const [statuses, setStatuses] = useState<SourceStatus[]>([]);
  const [privacyNotice, setPrivacyNotice] = useState<string[]>([]);
  const [lastQuery, setLastQuery] = useState('');
  const [bibtexFor, setBibtexFor] = useState<{id: string; text: string} | null>(null);
  const [copiedId, setCopiedId] = useState('');
  const [pending, setPending] = useState<PendingImportEntry[]>(() => loadPending());
  const [showPending, setShowPending] = useState(false);
  const [summaryPrompt, setSummaryPrompt] = useState<{tokens: number; count: number} | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void ideReq<{settings: LiteratureSettings}>('/literature/settings')
      .then((d) => setSettings(d.settings))
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(() => savePending(pending), [pending]);

  const enabled = settings?.enabled === true;

  const patchSettings = useCallback(
    async (patch: Partial<LiteratureSettings>) => {
      setError('');
      try {
        const next = await ideReq<{settings: LiteratureSettings}>(
          '/literature/settings',
          {...settings, ...patch},
          'PUT',
        );
        setSettings(next.settings);
        return next.settings;
      } catch (e) {
        setError((e as Error).message);
        return null;
      }
    },
    [settings],
  );

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (!q) {
      setError('请输入检索词。');
      return;
    }
    setBusy(true);
    setError('');
    setBibtexFor(null);
    try {
      const res = await ideReq<{
        items: LiteratureItem[];
        sources: SourceStatus[];
        privacyNotice: string[];
      }>('/literature/search', {query: q, limit});
      setItems(res.items);
      setStatuses(res.sources);
      setPrivacyNotice(res.privacyNotice);
      setLastQuery(q);
      const failed = res.sources.filter((s) => !s.ok);
      onNotify(
        `检索完成：${res.items.length} 条结果，0 Token（未经过大模型）` +
          (failed.length > 0 ? `；${failed.length} 个来源降级` : ''),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [query, limit, onNotify]);

  const makeBibtex = useCallback(
    async (item: LiteratureItem) => {
      setError('');
      try {
        const r = await ideReq<{bibtex: string}>('/literature/bibtex', {item});
        setBibtexFor({id: item.id, text: r.bibtex});
        return r.bibtex;
      } catch (e) {
        setError((e as Error).message);
        return '';
      }
    },
    [],
  );

  const copy = useCallback(
    async (id: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedId(id);
        window.setTimeout(() => setCopiedId(''), 1600);
      } catch {
        setError('复制失败，请检查浏览器剪贴板权限。');
      }
    },
    [],
  );

  const addToPending = useCallback(
    async (item: LiteratureItem) => {
      const bibtex = bibtexFor?.id === item.id ? bibtexFor.text : await makeBibtex(item);
      if (!bibtex) return;
      const key = item.doi || item.arxivId || item.id;
      setPending((list) => {
        if (list.some((p) => p.key === key)) return list;
        return [
          {key, title: item.title, bibtex, url: item.url, addedAt: new Date().toISOString()},
          ...list,
        ];
      });
      onNotify(`已加入知识库待导入清单：${item.title.slice(0, 40)}`);
    },
    [bibtexFor, makeBibtex, onNotify],
  );

  const resolveItem = useCallback(
    async (item: LiteratureItem) => {
      setBusy(true);
      setError('');
      try {
        const r = await ideReq<{item: LiteratureItem | null}>('/literature/resolve', {
          doi: item.doi,
          title: item.title,
        });
        if (!r.item) {
          onNotify('Crossref 未找到对应的正式发表记录。');
          return;
        }
        setItems((list) => list.map((x) => (x.id === item.id ? {...x, ...r.item!, id: x.id} : x)));
        onNotify('已用 Crossref 正式发表信息补全该条目。');
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [onNotify],
  );

  const allBibtex = useMemo(() => pending.map((p) => p.bibtex).join('\n\n'), [pending]);

  const sourceToggle = (src: LiteratureSource) => {
    if (!settings) return;
    const has = settings.sources.includes(src);
    const next = has ? settings.sources.filter((s) => s !== src) : [...settings.sources, src];
    if (next.length === 0) {
      setError('至少要保留一个检索来源。');
      return;
    }
    void patchSettings({sources: next});
  };

  return (
    <div className="research-panel-wrap lit-panel">
      <header className="lit-head">
        <div className="lit-head-title">
          <Globe size={16} />
          <div>
            <h3>科研文献检索</h3>
            <p>arXiv / Crossref / Semantic Scholar，无需 API key，结果不经过大模型（0 Token）。</p>
          </div>
        </div>
        <button
          type="button"
          className={'lit-master-switch' + (enabled ? ' on' : '')}
          onClick={() => void patchSettings({enabled: !enabled})}
          disabled={!settings}
        >
          {enabled ? <Wifi size={14} /> : <WifiOff size={14} />}
          <span>{enabled ? '联网检索已开启' : '联网检索已关闭'}</span>
        </button>
      </header>

      <div className={'lit-privacy' + (enabled ? ' is-on' : '')}>
        <ShieldAlert size={14} />
        <div>
          <strong>隐私边界</strong>
          {enabled ? (
            <p>
              开启状态：你手动输入或选中的<b>检索词</b>会通过 HTTPS 发送到{' '}
              {settings!.sources.map((s) => SOURCE_LABEL[s]).join(' / ')}。
              论文正文、未发表内容与本地文件内容<b>不会</b>被发送；工作台不会自动用文稿内容发起检索。
            </p>
          ) : (
            <p>
              默认关闭，任何数据都不会离开本机。开启后，仅你手动输入的检索词会发送到所选的公开学术 API。
            </p>
          )}
        </div>
      </div>

      {settings && (
        <div className="lit-sources">
          {(['arxiv', 'crossref', 'semanticscholar'] as LiteratureSource[]).map((src) => (
            <label key={src} className={'lit-source' + (settings.sources.includes(src) ? ' on' : '')}>
              <input
                type="checkbox"
                checked={settings.sources.includes(src)}
                disabled={!enabled}
                onChange={() => sourceToggle(src)}
              />
              <span className="lit-source-name">{SOURCE_LABEL[src]}</span>
              <span className="lit-source-note">{SOURCE_NOTE[src]}</span>
            </label>
          ))}
        </div>
      )}

      <div className="lit-searchbar">
        <Search size={14} />
        <input
          ref={searchRef}
          value={query}
          disabled={!enabled || busy}
          placeholder={
            enabled ? '例如：cell-free massive MIMO pilot contamination' : '请先开启联网检索'
          }
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void runSearch();
            }
          }}
        />
        <select
          value={limit}
          disabled={!enabled || busy}
          onChange={(e) => setLimit(Number(e.target.value))}
          title="每个来源返回条数"
        >
          <option value={6}>6 条</option>
          <option value={12}>12 条</option>
          <option value={20}>20 条</option>
        </select>
        <button className="primary" disabled={!enabled || busy} onClick={() => void runSearch()}>
          {busy ? <Loader2 size={13} className="spin" /> : <Search size={13} />}
          <span>检索</span>
        </button>
      </div>

      {error && (
        <div className="lit-error">
          <AlertTriangle size={14} />
          <span>{error}</span>
        </div>
      )}

      {statuses.length > 0 && (
        <div className="lit-status-row">
          {statuses.map((s) => (
            <span
              key={s.source}
              className={'lit-status' + (s.ok ? ' ok' : s.rateLimited ? ' limited' : ' bad')}
              title={s.error || s.endpoint}
            >
              {s.ok ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
              {SOURCE_LABEL[s.source]} · {s.ok ? `${s.count} 条` : s.rateLimited ? '限流降级' : '失败'} ·{' '}
              {s.ms} ms
            </span>
          ))}
          <span className="lit-status token-free">本次检索消耗 0 Token</span>
        </div>
      )}

      {privacyNotice.length > 0 && (
        <details className="lit-sent-detail">
          <summary>本次实际发送了什么</summary>
          <ul>
            {privacyNotice.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="lit-toolbar">
        <button type="button" onClick={() => setShowPending((v) => !v)}>
          <BookmarkPlus size={13} />
          待导入清单
          <em className={'composer-badge' + (pending.length > 0 ? ' active' : '')}>{pending.length}</em>
        </button>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() =>
              setSummaryPrompt({tokens: estimateSummaryTokens(items), count: items.length})
            }
            title="用当前模型总结检索结果（会消耗 Token）"
          >
            <Quote size={13} />
            用模型总结结果
          </button>
        )}
      </div>

      {showPending && (
        <div className="lit-pending">
          <div className="lit-pending-head">
            <strong>知识库待导入清单（{pending.length}）</strong>
            <div>
              <button
                type="button"
                disabled={pending.length === 0}
                onClick={() => void copy('all-bib', allBibtex)}
              >
                {copiedId === 'all-bib' ? <Check size={12} /> : <Copy size={12} />} 复制全部 BibTeX
              </button>
              <button
                type="button"
                disabled={pending.length === 0}
                onClick={() => {
                  const blob = new Blob([allBibtex], {type: 'text/plain;charset=utf-8'});
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `literature_${new Date()
                    .toISOString()
                    .replace(/[-:T]/g, '')
                    .slice(0, 14)}.bib`;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  URL.revokeObjectURL(url);
                  onNotify('已下载 .bib 文件（浏览器下载，未写入项目目录）。');
                }}
              >
                <FileDown size={12} /> 下载 .bib
              </button>
              <button type="button" disabled={pending.length === 0} onClick={() => setPending([])}>
                <Trash2 size={12} /> 清空
              </button>
            </div>
          </div>
          {pending.length === 0 ? (
            <p className="lit-empty">还没有条目。在结果卡片上点「加入待导入」即可。</p>
          ) : (
            <ul>
              {pending.map((p) => (
                <li key={p.key}>
                  <span title={p.title}>{p.title}</span>
                  <button
                    type="button"
                    onClick={() => setPending((l) => l.filter((x) => x.key !== p.key))}
                    title="移除"
                  >
                    <X />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {summaryPrompt && (
        <div className="lit-token-confirm">
          <AlertTriangle size={14} />
          <div>
            <strong>这一步会消耗 Token</strong>
            <p>
              将把 {summaryPrompt.count} 条检索结果的标题与摘要发送给当前模型做综述式总结，
              预计约 <b>{summaryPrompt.tokens.toLocaleString()}</b> Token（输入 + 输出估算）。
              检索本身是 0 Token，只有这一步会计费。
            </p>
            <div className="lit-confirm-actions">
              <button type="button" onClick={() => setSummaryPrompt(null)}>
                取消
              </button>
              <button
                className="primary"
                type="button"
                onClick={() => {
                  const text = [
                    `请基于以下 ${items.length} 条检索结果，围绕「${lastQuery}」做一段综述式总结。`,
                    '要求：按技术维度归类，指出共识与分歧，并明确指出尚未解决的技术缺口。严禁编造未出现在下列条目中的结论或数值。',
                    '',
                    ...items.map(
                      (it, i) =>
                        `[${i + 1}] ${it.title}（${authorLine(it)}, ${it.year ?? '年份未知'}, ${
                          it.venue ?? '来源未知'
                        }）\n摘要：${(it.abstract || '（无摘要）').slice(0, 700)}`,
                    ),
                  ].join('\n');
                  setSummaryPrompt(null);
                  if (onInsertText) {
                    onInsertText(text);
                    onNotify('已把总结请求写入对话输入框，确认后再发送即可。');
                  } else {
                    void copy('summary', text);
                    onNotify('已复制总结请求到剪贴板，可粘贴到对话框发送。');
                  }
                }}
              >
                确认，填入对话框
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="lit-results">
        {items.length === 0 && !busy && (
          <p className="lit-empty">
            {enabled
              ? lastQuery
                ? '没有命中结果，换个更具体的关键词试试。'
                : '输入关键词开始检索。结果为真实接口返回，带原始链接与出处。'
              : '联网检索当前关闭。开启后才会向外部服务发送检索词。'}
          </p>
        )}
        {items.map((item) => (
          <article className="lit-card" key={item.id}>
            <div className="lit-card-head">
              <span className={'lit-badge src-' + item.source}>{SOURCE_LABEL[item.source]}</span>
              {item.year && <span className="lit-year">{item.year}</span>}
              {typeof item.citationCount === 'number' && (
                <span className="lit-cites" title="被引数">
                  被引 {item.citationCount}
                </span>
              )}
            </div>
            <h4>
              <a href={item.url} target="_blank" rel="noreferrer noopener">
                {item.title}
                <ExternalLink size={12} />
              </a>
            </h4>
            <p className="lit-authors">{authorLine(item)}</p>
            {item.venue && (
              <p className="lit-venue">
                {item.venue}
                {item.volume ? `, vol. ${item.volume}` : ''}
                {item.issue ? `, no. ${item.issue}` : ''}
                {item.pages ? `, pp. ${item.pages}` : ''}
              </p>
            )}
            {item.abstract && <p className="lit-abstract">{item.abstract.slice(0, 420)}{item.abstract.length > 420 ? '…' : ''}</p>}
            <div className="lit-links">
              {item.doi && (
                <a href={`https://doi.org/${item.doi}`} target="_blank" rel="noreferrer noopener">
                  DOI: {item.doi}
                </a>
              )}
              {item.pdfUrl && (
                <a href={item.pdfUrl} target="_blank" rel="noreferrer noopener">
                  PDF
                </a>
              )}
            </div>
            <div className="lit-card-actions">
              <button type="button" onClick={() => void makeBibtex(item)}>
                <Quote size={12} /> 生成 BibTeX
              </button>
              <button type="button" onClick={() => void addToPending(item)}>
                <BookmarkPlus size={12} /> 加入待导入
              </button>
              {item.source === 'arxiv' && (
                <button type="button" onClick={() => void resolveItem(item)} disabled={busy}>
                  <RefreshCw size={12} /> 用 Crossref 校验补全
                </button>
              )}
            </div>
            {bibtexFor?.id === item.id && (
              <div className="lit-bibtex">
                <div className="lit-bibtex-head">
                  <span>期刊名已转为 IEEE 缩写</span>
                  <button type="button" onClick={() => void copy(item.id, bibtexFor.text)}>
                    {copiedId === item.id ? <Check size={12} /> : <Copy size={12} />}
                    {copiedId === item.id ? '已复制' : '复制'}
                  </button>
                </div>
                <pre>{bibtexFor.text}</pre>
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

function X() {
  return <span aria-hidden>×</span>;
}
