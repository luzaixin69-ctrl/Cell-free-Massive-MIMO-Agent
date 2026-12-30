/**
 * Scholarly literature search over three free, key-less APIs.
 *
 * Deliberately NOT a general web search: generic search engines need a paid key or HTML
 * scraping, and return mostly noise for this use case.
 *
 *   arXiv            https://export.arxiv.org/api/query        preprints, full abstracts
 *   Crossref         https://api.crossref.org/works             journal of record, DOI metadata
 *   Semantic Scholar https://api.semanticscholar.org/graph/v1   citation counts
 *
 * Privacy boundary (enforced here and in the HTTP layer):
 *   - disabled by default; the caller must pass an explicitly enabled config;
 *   - only text the user typed or selected is ever sent outbound;
 *   - everything is HTTPS with a hard timeout, and a failing source degrades to a
 *     per-source error instead of blocking the others.
 *
 * Measured Semantic Scholar behaviour without an API key (2026-12-30, this machine):
 *   /paper/search      200 on a cold request, then 429 even at 25 s spacing (3 of 4 failed)
 *   /paper/DOI:<doi>   200 on 10 of 10 requests at 20-25 s spacing
 * So search is treated as best-effort enrichment only, never as a primary source.
 */

import {existsSync, readFileSync, writeFileSync} from 'node:fs';

export type LiteratureSource = 'arxiv' | 'crossref' | 'semanticscholar';

export type LiteratureAuthor = {name: string};

export type LiteratureItem = {
  id: string;
  source: LiteratureSource;
  title: string;
  authors: LiteratureAuthor[];
  abstract?: string;
  year?: number;
  /** Journal / conference / "arXiv preprint". */
  venue?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  month?: number;
  doi?: string;
  arxivId?: string;
  citationCount?: number;
  /** Canonical landing page. Always https. */
  url: string;
  pdfUrl?: string;
  publishedAt?: string;
  type?: string;
};

export type SourceStatus = {
  source: LiteratureSource;
  ok: boolean;
  count: number;
  ms: number;
  /** Set when ok === false. */
  error?: string;
  /** Set when the source answered but was rate limited. */
  rateLimited?: boolean;
  endpoint: string;
};

export type LiteratureSearchResult = {
  query: string;
  items: LiteratureItem[];
  sources: SourceStatus[];
  /** Lines the UI must show so the user knows what left the machine. */
  privacyNotice: string[];
};

export const DEFAULT_TIMEOUT_MS = 12_000;
const USER_AGENT =
  'cell-free-research-workbench/0.1 (local research tool; mailto:local-user@localhost)';

/* ------------------------------------------------------------------ *
 * HTTP helper
 * ------------------------------------------------------------------ */

export type FetchLike = (url: string, init?: any) => Promise<any>;

async function httpGet(
  url: string,
  options: {timeoutMs?: number; accept?: string; fetchImpl?: FetchLike} = {},
): Promise<{status: number; body: string}> {
  if (!url.startsWith('https://')) throw Error(`联网检索仅允许 HTTPS，拒绝请求：${url}`);
  const f = options.fetchImpl ?? (globalThis.fetch as FetchLike);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await f(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: options.accept ?? 'application/json',
      },
    });
    const body = await res.text();
    return {status: res.status, body};
  } catch (e) {
    const err = e as Error;
    if (err.name === 'AbortError') throw Error(`请求超时（${options.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms）`);
    throw Error(err.message || '网络请求失败');
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ *
 * Minimal Atom parsing for arXiv
 * ------------------------------------------------------------------ */

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

function tagText(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? decodeXmlEntities(m[1]).replace(/\s+/g, ' ').trim() : undefined;
}

function allTagText(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push(decodeXmlEntities(m[1]).replace(/\s+/g, ' ').trim());
  return out;
}

/**
 * arXiv's `journal_ref` is free text such as
 * "Foundations and Trends in Signal Processing, Vol. 14, No. 3-4, pp 162-472 (2021)".
 * Pull the structured bits out so the BibTeX entry gets real volume/number/pages fields.
 */
export function parseArxivJournalRef(raw?: string): {
  venue?: string;
  volume?: string;
  issue?: string;
  pages?: string;
} {
  const text = String(raw || '').trim();
  if (!text) return {};
  let rest = text;
  let volume: string | undefined;
  let issue: string | undefined;
  let pages: string | undefined;
  // Every marker must be followed by digits, otherwise "Processing" matches the `pp.` rule.
  const VOL_RE = /\bvol(?:ume)?\.?\s*([0-9]+)/i;
  const NO_RE = /\b(?:no|num|issue)\.?\s*([0-9]+(?:\s*-\s*[0-9]+)?)/i;
  const PP_RE = /\bpp?\.?\s*([0-9]+(?:\s*-+\s*[0-9]+)?)/i;
  const volMatch = VOL_RE.exec(rest);
  if (volMatch) volume = volMatch[1];
  const noMatch = NO_RE.exec(rest);
  if (noMatch) issue = noMatch[1].replace(/\s+/g, '');
  const ppMatch = PP_RE.exec(rest);
  if (ppMatch) pages = ppMatch[1].replace(/\s+/g, '');
  // The venue name is whatever precedes the earliest structured marker.
  const cuts = [VOL_RE, NO_RE, PP_RE, /\(\s*[0-9]{4}/, /[,;]\s*(?:[A-Z][a-z]{2}\.?\s*)?[0-9]{4}\b/]
    .map((re) => rest.search(re))
    .filter((i) => i > 0);
  if (cuts.length > 0) rest = rest.slice(0, Math.min(...cuts));
  const venue = rest
    .replace(/[,;\s]*(?:[A-Z][a-z]{2}\.?\s*)?[0-9]{4}\s*$/, '')
    .replace(/[,;\s]+$/, '')
    .trim();
  return {venue: venue || text, volume, issue, pages};
}

export function parseArxivFeed(xml: string): LiteratureItem[] {
  const entries = xml.split('<entry>').slice(1).map((e) => e.split('</entry>')[0]);
  const items: LiteratureItem[] = [];
  for (const entry of entries) {
    const idUrl = tagText(entry, 'id') || '';
    const arxivId = (/arxiv\.org\/abs\/(.+)$/.exec(idUrl)?.[1] || '').trim();
    if (!arxivId) continue;
    const title = tagText(entry, 'title') || '(无标题)';
    const summary = tagText(entry, 'summary') || '';
    const published = tagText(entry, 'published');
    const updated = tagText(entry, 'updated');
    const authors: LiteratureAuthor[] = [];
    const authorBlocks = entry.split('<author>').slice(1);
    for (const block of authorBlocks) {
      const name = tagText(block.split('</author>')[0], 'name');
      if (name) authors.push({name});
    }
    const doi = tagText(entry, 'arxiv:doi');
    const ref = parseArxivJournalRef(tagText(entry, 'arxiv:journal_ref'));
    const journalRef = ref.venue;
    const pdfMatch = /<link[^>]*title="pdf"[^>]*href="([^"]+)"/.exec(entry)
      || /<link[^>]*href="([^"]+)"[^>]*title="pdf"/.exec(entry);
    const dateStr = published || updated;
    const d = dateStr ? new Date(dateStr) : undefined;
    items.push({
      id: `arxiv:${arxivId}`,
      source: 'arxiv',
      title,
      authors,
      abstract: summary || undefined,
      year: d && !Number.isNaN(d.getTime()) ? d.getUTCFullYear() : undefined,
      month: d && !Number.isNaN(d.getTime()) ? d.getUTCMonth() + 1 : undefined,
      venue: journalRef || 'arXiv preprint',
      volume: ref.volume,
      issue: ref.issue,
      pages: ref.pages,
      doi: doi || undefined,
      arxivId,
      url: `https://arxiv.org/abs/${arxivId}`,
      pdfUrl: pdfMatch ? pdfMatch[1].replace(/^http:/, 'https:') : `https://arxiv.org/pdf/${arxivId}`,
      publishedAt: dateStr,
      type: 'preprint',
    });
  }
  return items;
}

/* ------------------------------------------------------------------ *
 * Sources
 * ------------------------------------------------------------------ */

export type SearchOptions = {
  limit?: number;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  /** arXiv field: all | ti | au | abs | cat */
  arxivField?: 'all' | 'ti' | 'au' | 'abs' | 'cat';
};

/**
 * arXiv ORs bare space-separated terms and finds nothing for a long quoted phrase, so build
 * an explicit AND of terms. A user-supplied "quoted phrase" stays a phrase.
 * Verified against the live API: `all:"cell-free massive MIMO scalable"` returns 0 entries,
 * while `all:"cell-free massive MIMO" AND all:scalable` returns results.
 */
export function buildArxivQuery(query: string, field: 'all' | 'ti' | 'au' | 'abs' | 'cat' = 'all'): string {
  const parts: string[] = [];
  let rest = query;
  const phraseRe = /"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = phraseRe.exec(query)) !== null) {
    const phrase = m[1].trim();
    if (phrase) parts.push(`${field}:"${phrase}"`);
  }
  rest = rest.replace(phraseRe, ' ');
  for (const word of rest.split(/[\s,;，；]+/)) {
    const clean = word.replace(/[()"\\]/g, '').trim();
    if (!clean) continue;
    if (/^(and|or|not)$/i.test(clean)) continue;
    parts.push(/[-\s]/.test(clean) ? `${field}:"${clean}"` : `${field}:${clean}`);
  }
  if (parts.length === 0) return `${field}:"${query.replace(/"/g, ' ').trim()}"`;
  return parts.join(' AND ');
}

export async function searchArxiv(
  query: string,
  options: SearchOptions = {},
): Promise<{items: LiteratureItem[]; status: SourceStatus}> {
  const limit = Math.min(50, Math.max(1, options.limit ?? 10));
  const field = options.arxivField ?? 'all';
  const q = buildArxivQuery(query, field);
  const endpoint =
    'https://export.arxiv.org/api/query?' +
    new URLSearchParams({
      search_query: q,
      start: '0',
      max_results: String(limit),
      sortBy: 'relevance',
      sortOrder: 'descending',
    }).toString();
  const started = Date.now();
  try {
    const res = await httpGet(endpoint, {
      timeoutMs: options.timeoutMs,
      accept: 'application/atom+xml',
      fetchImpl: options.fetchImpl,
    });
    if (res.status !== 200) {
      return {
        items: [],
        status: {
          source: 'arxiv',
          ok: false,
          count: 0,
          ms: Date.now() - started,
          error: `HTTP ${res.status}`,
          rateLimited: res.status === 429,
          endpoint,
        },
      };
    }
    const items = parseArxivFeed(res.body);
    return {
      items,
      status: {source: 'arxiv', ok: true, count: items.length, ms: Date.now() - started, endpoint},
    };
  } catch (e) {
    return {
      items: [],
      status: {
        source: 'arxiv',
        ok: false,
        count: 0,
        ms: Date.now() - started,
        error: (e as Error).message,
        endpoint,
      },
    };
  }
}

function crossrefItemToLiterature(w: any): LiteratureItem | undefined {
  const doi = typeof w?.DOI === 'string' ? w.DOI : undefined;
  if (!doi) return undefined;
  const title = Array.isArray(w.title) && w.title.length > 0 ? String(w.title[0]) : '(无标题)';
  const container =
    Array.isArray(w['container-title']) && w['container-title'].length > 0
      ? String(w['container-title'][0])
      : undefined;
  const parts: number[] | undefined =
    w?.issued?.['date-parts']?.[0]?.filter((n: unknown) => typeof n === 'number');
  const authors: LiteratureAuthor[] = Array.isArray(w.author)
    ? w.author
        .map((a: any) => {
          const given = typeof a?.given === 'string' ? a.given : '';
          const family = typeof a?.family === 'string' ? a.family : '';
          const name = [given, family].filter(Boolean).join(' ').trim() || String(a?.name || '');
          return name ? {name} : undefined;
        })
        .filter(Boolean)
    : [];
  return {
    id: `doi:${doi}`,
    source: 'crossref',
    title: title.replace(/\s+/g, ' ').trim(),
    authors,
    abstract:
      typeof w.abstract === 'string'
        ? w.abstract.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
        : undefined,
    year: parts && parts.length > 0 ? parts[0] : undefined,
    month: parts && parts.length > 1 ? parts[1] : undefined,
    venue: container,
    volume: w.volume !== undefined ? String(w.volume) : undefined,
    issue: w.issue !== undefined ? String(w.issue) : undefined,
    pages: typeof w.page === 'string' ? w.page : undefined,
    doi,
    citationCount: typeof w['is-referenced-by-count'] === 'number' ? w['is-referenced-by-count'] : undefined,
    url: `https://doi.org/${doi}`,
    type: typeof w.type === 'string' ? w.type : undefined,
  };
}

export async function searchCrossref(
  query: string,
  options: SearchOptions & {doi?: string} = {},
): Promise<{items: LiteratureItem[]; status: SourceStatus}> {
  const limit = Math.min(50, Math.max(1, options.limit ?? 10));
  const select =
    'DOI,title,container-title,volume,issue,page,author,issued,abstract,type,is-referenced-by-count';
  // The single-work endpoint rejects ?select= with HTTP 400 (verified against the live API).
  const endpoint = options.doi
    ? `https://api.crossref.org/works/${encodeURIComponent(options.doi)}`
    : 'https://api.crossref.org/works?' +
      new URLSearchParams({
        'query.bibliographic': query,
        rows: String(limit),
        select,
        sort: 'relevance',
      }).toString();
  const started = Date.now();
  try {
    const res = await httpGet(endpoint, {timeoutMs: options.timeoutMs, fetchImpl: options.fetchImpl});
    if (res.status !== 200) {
      return {
        items: [],
        status: {
          source: 'crossref',
          ok: false,
          count: 0,
          ms: Date.now() - started,
          error: `HTTP ${res.status}`,
          rateLimited: res.status === 429,
          endpoint,
        },
      };
    }
    const json = JSON.parse(res.body);
    const raw = options.doi ? [json?.message] : (json?.message?.items ?? []);
    const items = (Array.isArray(raw) ? raw : [])
      .map(crossrefItemToLiterature)
      .filter(Boolean) as LiteratureItem[];
    return {
      items,
      status: {source: 'crossref', ok: true, count: items.length, ms: Date.now() - started, endpoint},
    };
  } catch (e) {
    return {
      items: [],
      status: {
        source: 'crossref',
        ok: false,
        count: 0,
        ms: Date.now() - started,
        error: (e as Error).message,
        endpoint,
      },
    };
  }
}

/* ------------------------------------------------------------------ *
 * Semantic Scholar — strict throttling, backoff, and graceful degradation
 * ------------------------------------------------------------------ */

export class RateLimiter {
  private nextFreeAt = 0;
  constructor(private minIntervalMs: number, private sleep: (ms: number) => Promise<void> = defaultSleep) {}

  async acquire(now: () => number = Date.now): Promise<void> {
    const t = now();
    const wait = Math.max(0, this.nextFreeAt - t);
    this.nextFreeAt = Math.max(t, this.nextFreeAt) + this.minIntervalMs;
    if (wait > 0) await this.sleep(wait);
  }

  /** Called after a 429 so the next request waits at least `ms`. */
  penalize(ms: number, now: () => number = Date.now) {
    this.nextFreeAt = Math.max(this.nextFreeAt, now() + ms);
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Without an API key the shared pool allows roughly one request every few seconds. */
export const S2_MIN_INTERVAL_MS = 3500;
export const S2_MAX_ATTEMPTS = 3;
export const S2_BACKOFF_MS = [1500, 4000, 9000];

const s2Limiter = new RateLimiter(S2_MIN_INTERVAL_MS);

export type S2Options = SearchOptions & {
  limiter?: RateLimiter;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
};

async function s2Request(
  endpoint: string,
  options: S2Options,
): Promise<{status: number; body: string; attempts: number}> {
  const limiter = options.limiter ?? s2Limiter;
  const sleep = options.sleep ?? defaultSleep;
  const maxAttempts = options.maxAttempts ?? S2_MAX_ATTEMPTS;
  let last = {status: 0, body: ''};
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await limiter.acquire();
    try {
      last = await httpGet(endpoint, {timeoutMs: options.timeoutMs, fetchImpl: options.fetchImpl});
    } catch (e) {
      last = {status: 0, body: (e as Error).message};
    }
    if (last.status === 200) return {...last, attempts: attempt + 1};
    if (last.status === 429) {
      const backoff = S2_BACKOFF_MS[Math.min(attempt, S2_BACKOFF_MS.length - 1)];
      limiter.penalize(backoff);
      if (attempt < maxAttempts - 1) await sleep(backoff);
      continue;
    }
    break;
  }
  return {...last, attempts: maxAttempts};
}

function s2PaperToLiterature(p: any): LiteratureItem | undefined {
  if (!p || typeof p !== 'object') return undefined;
  const doi = p?.externalIds?.DOI ? String(p.externalIds.DOI) : undefined;
  const arxivId = p?.externalIds?.ArXiv ? String(p.externalIds.ArXiv) : undefined;
  const paperId = p?.paperId ? String(p.paperId) : doi || arxivId;
  if (!paperId) return undefined;
  return {
    id: `s2:${paperId}`,
    source: 'semanticscholar',
    title: String(p.title || '(无标题)'),
    authors: Array.isArray(p.authors)
      ? p.authors.map((a: any) => ({name: String(a?.name || '')})).filter((a: any) => a.name)
      : [],
    abstract: typeof p.abstract === 'string' ? p.abstract : undefined,
    year: typeof p.year === 'number' ? p.year : undefined,
    venue: typeof p.venue === 'string' && p.venue ? p.venue : undefined,
    doi,
    arxivId,
    citationCount: typeof p.citationCount === 'number' ? p.citationCount : undefined,
    url: doi
      ? `https://doi.org/${doi}`
      : `https://www.semanticscholar.org/paper/${encodeURIComponent(paperId)}`,
    type: typeof p.publicationTypes?.[0] === 'string' ? p.publicationTypes[0] : undefined,
  };
}

const S2_FIELDS = 'title,abstract,year,venue,citationCount,externalIds,authors,publicationTypes';

export async function searchSemanticScholar(
  query: string,
  options: S2Options = {},
): Promise<{items: LiteratureItem[]; status: SourceStatus}> {
  const limit = Math.min(20, Math.max(1, options.limit ?? 10));
  const endpoint =
    'https://api.semanticscholar.org/graph/v1/paper/search?' +
    new URLSearchParams({query, limit: String(limit), fields: S2_FIELDS}).toString();
  const started = Date.now();
  const res = await s2Request(endpoint, options);
  if (res.status !== 200) {
    return {
      items: [],
      status: {
        source: 'semanticscholar',
        ok: false,
        count: 0,
        ms: Date.now() - started,
        rateLimited: res.status === 429,
        error:
          res.status === 429
            ? `无 API key 时 Semantic Scholar 搜索接口限流严重（重试 ${res.attempts} 次仍为 429），本次结果已降级为仅 arXiv / Crossref。`
            : res.status === 0
              ? res.body
              : `HTTP ${res.status}`,
        endpoint,
      },
    };
  }
  try {
    const json = JSON.parse(res.body);
    const items = (Array.isArray(json?.data) ? json.data : [])
      .map(s2PaperToLiterature)
      .filter(Boolean) as LiteratureItem[];
    return {
      items,
      status: {
        source: 'semanticscholar',
        ok: true,
        count: items.length,
        ms: Date.now() - started,
        endpoint,
      },
    };
  } catch (e) {
    return {
      items: [],
      status: {
        source: 'semanticscholar',
        ok: false,
        count: 0,
        ms: Date.now() - started,
        error: (e as Error).message,
        endpoint,
      },
    };
  }
}

/** Single-paper lookup by DOI — the one S2 endpoint that reliably answers without a key. */
export async function lookupSemanticScholarByDoi(
  doi: string,
  options: S2Options = {},
): Promise<{item?: LiteratureItem; status: SourceStatus}> {
  const endpoint = `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(
    doi,
  )}?fields=${encodeURIComponent(S2_FIELDS)}`;
  const started = Date.now();
  const res = await s2Request(endpoint, options);
  if (res.status !== 200) {
    return {
      status: {
        source: 'semanticscholar',
        ok: false,
        count: 0,
        ms: Date.now() - started,
        rateLimited: res.status === 429,
        error: res.status === 0 ? res.body : `HTTP ${res.status}`,
        endpoint,
      },
    };
  }
  try {
    const item = s2PaperToLiterature(JSON.parse(res.body));
    return {
      item,
      status: {
        source: 'semanticscholar',
        ok: true,
        count: item ? 1 : 0,
        ms: Date.now() - started,
        endpoint,
      },
    };
  } catch (e) {
    return {
      status: {
        source: 'semanticscholar',
        ok: false,
        count: 0,
        ms: Date.now() - started,
        error: (e as Error).message,
        endpoint,
      },
    };
  }
}

/* ------------------------------------------------------------------ *
 * Combined search
 * ------------------------------------------------------------------ */

function dedupeKey(it: LiteratureItem): string {
  if (it.doi) return `doi:${it.doi.toLowerCase()}`;
  if (it.arxivId) return `arxiv:${it.arxivId.replace(/v\d+$/, '')}`;
  return `t:${it.title.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
}

export function mergeResults(groups: LiteratureItem[][]): LiteratureItem[] {
  const byKey = new Map<string, LiteratureItem>();
  for (const group of groups) {
    for (const item of group) {
      const key = dedupeKey(item);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {...item});
        continue;
      }
      // Merge: prefer published metadata, keep the richest abstract and any citation count.
      byKey.set(key, {
        ...existing,
        abstract:
          (existing.abstract?.length ?? 0) >= (item.abstract?.length ?? 0)
            ? existing.abstract
            : item.abstract,
        venue: existing.source === 'arxiv' && item.venue ? item.venue : existing.venue || item.venue,
        volume: existing.volume || item.volume,
        issue: existing.issue || item.issue,
        pages: existing.pages || item.pages,
        year: existing.year ?? item.year,
        month: existing.month ?? item.month,
        doi: existing.doi || item.doi,
        arxivId: existing.arxivId || item.arxivId,
        pdfUrl: existing.pdfUrl || item.pdfUrl,
        citationCount: existing.citationCount ?? item.citationCount,
      });
    }
  }
  return [...byKey.values()];
}

export type LiteratureSearchOptions = SearchOptions & {
  sources?: LiteratureSource[];
  s2?: S2Options;
};

export async function searchLiterature(
  query: string,
  options: LiteratureSearchOptions = {},
): Promise<LiteratureSearchResult> {
  const q = String(query || '').trim();
  if (!q) throw Error('检索词不能为空。');
  if (q.length > 300) throw Error('检索词过长（上限 300 字符），请精简后重试。');
  const wanted = options.sources?.length
    ? options.sources
    : (['arxiv', 'crossref'] as LiteratureSource[]);

  const tasks: Array<Promise<{items: LiteratureItem[]; status: SourceStatus}>> = [];
  if (wanted.includes('arxiv')) tasks.push(searchArxiv(q, options));
  if (wanted.includes('crossref')) tasks.push(searchCrossref(q, options));
  if (wanted.includes('semanticscholar')) {
    tasks.push(searchSemanticScholar(q, {...options, ...(options.s2 ?? {})}));
  }
  const settled = await Promise.all(tasks);
  const items = mergeResults(settled.map((s) => s.items));
  items.sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1) || (b.year ?? 0) - (a.year ?? 0));

  return {
    query: q,
    items,
    sources: settled.map((s) => s.status),
    privacyNotice: [
      `检索词「${q}」已发送到：${wanted
        .map((s) => ({arxiv: 'arXiv', crossref: 'Crossref', semanticscholar: 'Semantic Scholar'})[s])
        .join(' / ')}。`,
      '仅发送了上面这一行检索词；论文正文、未发表内容与本地文件内容不会被发送。',
      '全部请求走 HTTPS，并带超时；任一来源失败只影响该来源的结果。',
    ],
  };
}

/* ------------------------------------------------------------------ *
 * BibTeX
 * ------------------------------------------------------------------ */

/** Exact IEEE abbreviations for the titles this group cites most. */
const IEEE_ABBREV_EXACT: Record<string, string> = {
  'ieee transactions on wireless communications': 'IEEE Trans. Wireless Commun.',
  'ieee transactions on communications': 'IEEE Trans. Commun.',
  'ieee transactions on signal processing': 'IEEE Trans. Signal Process.',
  'ieee transactions on information theory': 'IEEE Trans. Inf. Theory',
  'ieee transactions on vehicular technology': 'IEEE Trans. Veh. Technol.',
  'ieee transactions on mobile computing': 'IEEE Trans. Mobile Comput.',
  'ieee transactions on green communications and networking': 'IEEE Trans. Green Commun. Netw.',
  'ieee transactions on cognitive communications and networking': 'IEEE Trans. Cogn. Commun. Netw.',
  'ieee transactions on antennas and propagation': 'IEEE Trans. Antennas Propag.',
  'ieee transactions on microwave theory and techniques': 'IEEE Trans. Microw. Theory Techn.',
  'ieee transactions on network science and engineering': 'IEEE Trans. Netw. Sci. Eng.',
  'ieee transactions on industrial informatics': 'IEEE Trans. Ind. Informat.',
  'ieee transactions on intelligent transportation systems': 'IEEE Trans. Intell. Transp. Syst.',
  'ieee/acm transactions on networking': 'IEEE/ACM Trans. Netw.',
  'ieee journal on selected areas in communications': 'IEEE J. Sel. Areas Commun.',
  'ieee journal of selected topics in signal processing': 'IEEE J. Sel. Topics Signal Process.',
  'ieee journal on selected areas in information theory': 'IEEE J. Sel. Areas Inf. Theory',
  'ieee internet of things journal': 'IEEE Internet Things J.',
  'ieee open journal of the communications society': 'IEEE Open J. Commun. Soc.',
  'ieee wireless communications letters': 'IEEE Wireless Commun. Lett.',
  'ieee communications letters': 'IEEE Commun. Lett.',
  'ieee signal processing letters': 'IEEE Signal Process. Lett.',
  'ieee antennas and wireless propagation letters': 'IEEE Antennas Wireless Propag. Lett.',
  'ieee communications surveys & tutorials': 'IEEE Commun. Surveys Tuts.',
  'ieee communications surveys and tutorials': 'IEEE Commun. Surveys Tuts.',
  'ieee communications magazine': 'IEEE Commun. Mag.',
  'ieee wireless communications': 'IEEE Wireless Commun.',
  'ieee network': 'IEEE Netw.',
  'ieee vehicular technology magazine': 'IEEE Veh. Technol. Mag.',
  'ieee signal processing magazine': 'IEEE Signal Process. Mag.',
  'proceedings of the ieee': 'Proc. IEEE',
  'ieee access': 'IEEE Access',
};

/** Word-level rules used when a title is not in the exact table. */
const IEEE_WORD_ABBREV: Record<string, string> = {
  transactions: 'Trans.',
  transaction: 'Trans.',
  communications: 'Commun.',
  communication: 'Commun.',
  technology: 'Technol.',
  technologies: 'Technol.',
  processing: 'Process.',
  information: 'Inf.',
  journal: 'J.',
  letters: 'Lett.',
  magazine: 'Mag.',
  international: 'Int.',
  conference: 'Conf.',
  symposium: 'Symp.',
  proceedings: 'Proc.',
  networking: 'Netw.',
  networks: 'Netw.',
  network: 'Netw.',
  selected: 'Sel.',
  systems: 'Syst.',
  system: 'Syst.',
  computing: 'Comput.',
  computer: 'Comput.',
  engineering: 'Eng.',
  science: 'Sci.',
  sciences: 'Sci.',
  research: 'Res.',
  review: 'Rev.',
  reviews: 'Rev.',
  advances: 'Adv.',
  applications: 'Appl.',
  theory: 'Theory',
  foundations: 'Found.',
  trends: 'Trends',
  wireless: 'Wireless',
  signal: 'Signal',
  topics: 'Topics',
  vehicular: 'Veh.',
  industrial: 'Ind.',
  informatics: 'Informat.',
  antennas: 'Antennas',
  propagation: 'Propag.',
  microwave: 'Microw.',
  techniques: 'Techn.',
  intelligent: 'Intell.',
  transportation: 'Transp.',
  cognitive: 'Cogn.',
  statistical: 'Statist.',
  mathematics: 'Math.',
  mathematical: 'Math.',
  physics: 'Phys.',
  surveys: 'Surveys',
  tutorials: 'Tuts.',
  machine: 'Mach.',
  learning: 'Learn.',
  automatic: 'Autom.',
  control: 'Control',
  circuits: 'Circuits',
};

const IEEE_STOPWORDS = new Set(['of', 'on', 'the', 'and', 'in', 'for', 'a', 'an', 'to']);

/** Converts a full journal title into its IEEE reference-list abbreviation. */
export function ieeeJournalAbbrev(fullTitle: string): string {
  const raw = String(fullTitle || '').trim();
  if (!raw) return '';
  const exact = IEEE_ABBREV_EXACT[raw.toLowerCase().replace(/\s+/g, ' ')];
  if (exact) return exact;
  const words = raw.split(/\s+/);
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const bare = word.replace(/[^A-Za-z/&-]/g, '');
    const lower = bare.toLowerCase();
    if (IEEE_STOPWORDS.has(lower) && i > 0) continue;
    const mapped = IEEE_WORD_ABBREV[lower];
    if (mapped) {
      out.push(mapped);
      continue;
    }
    out.push(word);
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

const MONTH_MACRO = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

const LATEX_ACCENTS: Array<[RegExp, string]> = [
  [/ö/g, '{\\"o}'], [/Ö/g, '{\\"O}'],
  [/ä/g, '{\\"a}'], [/Ä/g, '{\\"A}'],
  [/ü/g, '{\\"u}'], [/Ü/g, '{\\"U}'],
  [/é/g, "{\\'e}"], [/É/g, "{\\'E}"],
  [/è/g, '{\\`e}'], [/á/g, "{\\'a}"],
  [/å/g, '{\\aa}'], [/Å/g, '{\\AA}'],
  [/ø/g, '{\\o}'], [/Ø/g, '{\\O}'],
  [/ñ/g, '{\\~n}'], [/ç/g, '{\\c{c}}'],
  [/ß/g, '{\\ss}'],
];

function bibEscape(s: string): string {
  let out = String(s || '');
  for (const [re, rep] of LATEX_ACCENTS) out = out.replace(re, rep);
  return out.replace(/([&%$#_])/g, '\\$1');
}

/** Protects acronyms and all-caps tokens so bst styles cannot lowercase them. */
export function protectTitleCase(title: string): string {
  return bibEscape(title).replace(/\b((?:[0-9]+[A-Z]+|[A-Z]{2,})[A-Z0-9-]*)\b/g, '{$1}');
}

/** "Emil Björnson" -> "E. Bj{\"o}rnson"; already-initialled names pass through. */
export function formatBibAuthor(name: string): string {
  const clean = String(name || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const parts = clean.split(' ');
  if (parts.length === 1) return bibEscape(parts[0]);
  const family = parts[parts.length - 1];
  const initials = parts
    .slice(0, -1)
    .map((p) => (p.endsWith('.') ? p : `${p[0].toUpperCase()}.`))
    .join(' ');
  return `${bibEscape(initials)} ${bibEscape(family)}`;
}

/** "Bjorn" for "Björn": strip diacritics so the citation key stays ASCII and readable. */
export function deaccent(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o').replace(/Ø/g, 'O')
    .replace(/å/g, 'a').replace(/Å/g, 'A')
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae').replace(/Æ/g, 'AE');
}

export function bibtexKey(item: LiteratureItem): string {
  const family =
    deaccent(item.authors[0]?.name || '').split(/\s+/).slice(-1)[0]?.toLowerCase().replace(/[^a-z]/g, '') ||
    'anon';
  const year = item.year ?? 'nd';
  const word =
    item.title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .find((w) => w.length >= 4 && !['with', 'from', 'that', 'this', 'using', 'based'].includes(w)) ||
    'paper';
  return `${family}${year}${word}`;
}

export type BibtexOptions = {
  /** Use the IEEE abbreviation for the journal title. Default true. */
  abbreviateJournal?: boolean;
  key?: string;
};

export function toBibtex(item: LiteratureItem, options: BibtexOptions = {}): string {
  const abbreviate = options.abbreviateJournal !== false;
  const key = options.key || bibtexKey(item);
  const authors = item.authors.map((a) => formatBibAuthor(a.name)).filter(Boolean).join(' and ');
  const fields: Array<[string, string]> = [];
  if (authors) fields.push(['author', `{${authors}}`]);
  fields.push(['title', `{${protectTitleCase(item.title)}}`]);

  const isPreprint = item.source === 'arxiv' && (!item.venue || /^arxiv/i.test(item.venue));
  const isConference = /proceedings|conference|symposium|in proc/i.test(item.venue || '') ||
    item.type === 'proceedings-article';

  let entryType = 'article';
  if (isPreprint) entryType = 'misc';
  else if (isConference) entryType = 'inproceedings';

  if (isPreprint) {
    fields.push(['howpublished', `{arXiv:${item.arxivId}}`]);
    if (item.arxivId) fields.push(['eprint', `{${item.arxivId}}`]);
    fields.push(['archivePrefix', '{arXiv}']);
  } else if (item.venue) {
    const venue = abbreviate ? ieeeJournalAbbrev(item.venue) : item.venue;
    fields.push([isConference ? 'booktitle' : 'journal', `{${bibEscape(venue)}}`]);
  }
  if (item.volume) fields.push(['volume', `{${item.volume}}`]);
  if (item.issue) fields.push(['number', `{${item.issue}}`]);
  if (item.pages) fields.push(['pages', `{${item.pages.replace(/\s*-+\s*/, '--')}}`]);
  if (item.month && item.month >= 1 && item.month <= 12) {
    fields.push(['month', MONTH_MACRO[item.month - 1]]);
  }
  if (item.year) fields.push(['year', `{${item.year}}`]);
  if (item.doi) fields.push(['doi', `{${item.doi}}`]);

  const width = Math.max(...fields.map(([n]) => n.length));
  const body = fields
    .map(([name, value]) => `  ${name.padEnd(width)} = ${value}`)
    .join(',\n');
  return `@${entryType}{${key},\n${body}\n}`;
}

/* ------------------------------------------------------------------ *
 * Settings — networked search is opt-in and off by default
 * ------------------------------------------------------------------ */

export type LiteratureSettings = {
  /** Master switch. Nothing leaves the machine while this is false. */
  enabled: boolean;
  /** Which sources the user allows. */
  sources: LiteratureSource[];
  /** Ask before spending model tokens on a summary. Always true in the UI. */
  confirmBeforeSummary: boolean;
  timeoutMs: number;
};

export const DEFAULT_LITERATURE_SETTINGS: LiteratureSettings = {
  enabled: false,
  sources: ['arxiv', 'crossref'],
  confirmBeforeSummary: true,
  timeoutMs: DEFAULT_TIMEOUT_MS,
};

const ALL_SOURCES: LiteratureSource[] = ['arxiv', 'crossref', 'semanticscholar'];

export function normalizeLiteratureSettings(raw: unknown): LiteratureSettings {
  const r = (raw ?? {}) as Partial<LiteratureSettings>;
  const sources = Array.isArray(r.sources)
    ? r.sources.filter((s): s is LiteratureSource => ALL_SOURCES.includes(s as LiteratureSource))
    : DEFAULT_LITERATURE_SETTINGS.sources;
  return {
    enabled: r.enabled === true,
    sources: sources.length > 0 ? sources : ['arxiv'],
    confirmBeforeSummary: true,
    timeoutMs:
      Number.isFinite(r.timeoutMs) && (r.timeoutMs as number) >= 2000 && (r.timeoutMs as number) <= 60_000
        ? Math.floor(r.timeoutMs as number)
        : DEFAULT_TIMEOUT_MS,
  };
}

export type LiteratureSettingsIo = {
  existsSync: (p: string) => boolean;
  readFileSync: (p: string) => string;
  writeFileSync: (p: string, content: string) => void;
};

const NODE_FS_IO: LiteratureSettingsIo = {
  existsSync: (p) => existsSync(p),
  readFileSync: (p) => readFileSync(p, 'utf8'),
  writeFileSync: (p, c) => writeFileSync(p, c, 'utf8'),
};

export class LiteratureSettingsStore {
  private settings: LiteratureSettings;

  constructor(private filePath: string, private io: LiteratureSettingsIo = NODE_FS_IO) {
    let loaded: unknown = {};
    try {
      if (this.io.existsSync(filePath)) loaded = JSON.parse(this.io.readFileSync(filePath));
    } catch {
      loaded = {};
    }
    this.settings = normalizeLiteratureSettings(loaded);
  }

  get(): LiteratureSettings {
    return {...this.settings, sources: [...this.settings.sources]};
  }

  update(patch: Partial<LiteratureSettings>): LiteratureSettings {
    this.settings = normalizeLiteratureSettings({...this.settings, ...patch});
    try {
      this.io.writeFileSync(this.filePath, JSON.stringify(this.settings, null, 2));
    } catch {
      // A read-only data dir must not break the request; the value stays in memory.
    }
    return this.get();
  }

  /** Throws unless the user has explicitly enabled outbound search. */
  assertEnabled() {
    if (!this.settings.enabled) {
      const err: any = Error(
        '联网文献检索当前为关闭状态。请先在「文献检索」面板中显式开启；开启后检索词会发送到 arXiv / Crossref / Semantic Scholar。',
      );
      err.code = 'LITERATURE_DISABLED';
      err.status = 403;
      throw err;
    }
  }
}
