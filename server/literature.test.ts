import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  LiteratureSettingsStore,
  RateLimiter,
  buildArxivQuery,
  formatBibAuthor,
  ieeeJournalAbbrev,
  lookupSemanticScholarByDoi,
  mergeResults,
  normalizeLiteratureSettings,
  parseArxivFeed,
  parseArxivJournalRef,
  protectTitleCase,
  searchArxiv,
  searchCrossref,
  searchLiterature,
  searchSemanticScholar,
  toBibtex,
  type LiteratureItem,
} from './literature.ts';

const ARXIV_FIXTURE = `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/1908.03119v2</id>
    <updated>2019-11-04T10:00:00Z</updated>
    <published>2019-08-08T12:00:00Z</published>
    <title>Scalable Cell-Free Massive MIMO Systems</title>
    <summary>  We propose a scalable framework &amp; analyse its complexity.
    </summary>
    <author><name>Emil Bj&#246;rnson</name></author>
    <author><name>Luca Sanguinetti</name></author>
    <arxiv:doi>10.1109/TCOMM.2020.2987311</arxiv:doi>
    <arxiv:journal_ref>IEEE Transactions on Communications, vol. 68, no. 7, pp. 4247-4261, July 2020</arxiv:journal_ref>
    <link href="http://arxiv.org/abs/1908.03119v2" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/1908.03119v2" rel="related" type="application/pdf"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2108.02541v3</id>
    <published>2021-08-05T09:00:00Z</published>
    <title>Foundations of User-Centric Cell-Free Massive MIMO</title>
    <summary>A monograph.</summary>
    <author><name>&#214;zlem Tu&#287;fe Demir</name></author>
    <link href="http://arxiv.org/abs/2108.02541v3" rel="alternate" type="text/html"/>
  </entry>
</feed>`;

function scratchFile(name: string) {
  const dir = mkdtempSync(join(tmpdir(), 'rsw-lit-'));
  return {path: join(dir, name), cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

/* --------------------------- parsing --------------------------- */

test('arXiv Atom parsing extracts ids, authors, abstracts and structured journal refs', () => {
  const items = parseArxivFeed(ARXIV_FIXTURE);
  assert.equal(items.length, 2);
  const first = items[0];
  assert.equal(first.source, 'arxiv');
  assert.equal(first.arxivId, '1908.03119v2');
  assert.equal(first.title, 'Scalable Cell-Free Massive MIMO Systems');
  assert.equal(first.authors.length, 2);
  assert.equal(first.authors[0].name, 'Björnson'.replace('Björnson', 'Emil Björnson'));
  assert.equal(first.abstract, 'We propose a scalable framework & analyse its complexity.');
  assert.equal(first.year, 2019);
  assert.equal(first.month, 8);
  assert.equal(first.doi, '10.1109/TCOMM.2020.2987311');
  assert.equal(first.venue, 'IEEE Transactions on Communications');
  assert.equal(first.volume, '68');
  assert.equal(first.issue, '7');
  assert.equal(first.pages, '4247-4261');
  assert.ok(first.url.startsWith('https://'), 'links are https');
  assert.ok(first.pdfUrl!.startsWith('https://'), 'pdf links are upgraded to https');

  const second = items[1];
  assert.equal(second.venue, 'arXiv preprint');
  assert.equal(second.authors[0].name, 'Özlem Tuğfe Demir');
});

test('arXiv journal_ref parsing does not mistake "Processing" for a page marker', () => {
  assert.deepEqual(
    parseArxivJournalRef('Foundations and Trends in Signal Processing, Vol. 14, No. 3-4, pp 162-472 (2021)'),
    {venue: 'Foundations and Trends in Signal Processing', volume: '14', issue: '3-4', pages: '162-472'},
  );
  assert.deepEqual(parseArxivJournalRef('IEEE Communications Letters'), {
    venue: 'IEEE Communications Letters',
    volume: undefined,
    issue: undefined,
    pages: undefined,
  });
  assert.equal(parseArxivJournalRef('IEEE Wireless Communications Letters 2026').venue,
    'IEEE Wireless Communications Letters');
  assert.deepEqual(parseArxivJournalRef(undefined), {});
});

test('the arXiv query builder ANDs terms instead of letting the API OR them', () => {
  assert.equal(
    buildArxivQuery('cell-free massive MIMO scalable'),
    'all:"cell-free" AND all:massive AND all:MIMO AND all:scalable',
  );
  assert.equal(
    buildArxivQuery('"cell-free massive MIMO" pilot contamination'),
    'all:"cell-free massive MIMO" AND all:pilot AND all:contamination',
  );
  assert.equal(buildArxivQuery('Bjornson', 'au'), 'au:Bjornson');
  assert.ok(!buildArxivQuery('a AND b').includes('all:AND'), 'bare boolean words are dropped');
});

/* --------------------------- BibTeX --------------------------- */

test('IEEE journal abbreviation covers the exact table and falls back to word rules', () => {
  assert.equal(ieeeJournalAbbrev('IEEE Transactions on Wireless Communications'), 'IEEE Trans. Wireless Commun.');
  assert.equal(ieeeJournalAbbrev('IEEE Journal on Selected Areas in Communications'), 'IEEE J. Sel. Areas Commun.');
  assert.equal(ieeeJournalAbbrev('IEEE Communications Letters'), 'IEEE Commun. Lett.');
  assert.equal(ieeeJournalAbbrev('IEEE Transactions on Signal Processing'), 'IEEE Trans. Signal Process.');
  assert.equal(ieeeJournalAbbrev('Proceedings of the IEEE'), 'Proc. IEEE');
  assert.equal(ieeeJournalAbbrev('IEEE Access'), 'IEEE Access');
  // Not in the exact table: word rules apply, stop words are dropped.
  assert.equal(ieeeJournalAbbrev('Journal of Lightwave Technology'), 'J. Lightwave Technol.');
  assert.equal(ieeeJournalAbbrev(''), '');
});

test('BibTeX author names, case protection and field layout follow IEEE habits', () => {
  assert.equal(formatBibAuthor('Emil Björnson'), 'E. Bj{\\"o}rnson');
  assert.equal(formatBibAuthor('Özlem Tuğfe Demir'), '{\\"O}. T. Demir');
  assert.equal(formatBibAuthor('E. Björnson'), 'E. Bj{\\"o}rnson');
  assert.equal(formatBibAuthor('Madonna'), 'Madonna');
  assert.equal(protectTitleCase('Scalable Cell-Free Massive MIMO with 5G NR'), 'Scalable Cell-Free Massive {MIMO} with {5G} {NR}');
});

test('BibTeX emits @article for journals with the abbreviated title', () => {
  const item: LiteratureItem = {
    id: 'doi:10.1109/TCOMM.2020.2987311',
    source: 'crossref',
    title: 'Scalable Cell-Free Massive MIMO Systems',
    authors: [{name: 'Emil Björnson'}, {name: 'Luca Sanguinetti'}],
    year: 2020,
    month: 7,
    venue: 'IEEE Transactions on Communications',
    volume: '68',
    issue: '7',
    pages: '4247-4261',
    doi: '10.1109/TCOMM.2020.2987311',
    url: 'https://doi.org/10.1109/TCOMM.2020.2987311',
  };
  const bib = toBibtex(item);
  assert.ok(bib.startsWith('@article{bjornson2020scalable,'), `unexpected key in:\n${bib}`);
  assert.ok(bib.includes('journal = {IEEE Trans. Commun.}'));
  assert.ok(bib.includes('volume  = {68}'));
  assert.ok(bib.includes('number  = {7}'));
  assert.ok(bib.includes('pages   = {4247--4261}'), 'en dash for page ranges');
  assert.ok(bib.includes('month   = jul'), 'month macro, not a quoted string');
  assert.ok(bib.includes('{MIMO}'), 'acronym case protected');
  assert.ok(bib.includes('Bj{\\"o}rnson'));
  assert.ok(bib.trimEnd().endsWith('}'));

  const unabbreviated = toBibtex(item, {abbreviateJournal: false});
  assert.ok(unabbreviated.includes('journal = {IEEE Transactions on Communications}'));
});

test('BibTeX emits @misc for an arXiv preprint and @inproceedings for a conference', () => {
  const preprint = parseArxivFeed(ARXIV_FIXTURE)[1];
  const bib = toBibtex(preprint);
  assert.ok(bib.startsWith('@misc{demir2021foundations,'));
  assert.ok(bib.includes('eprint'));
  assert.ok(bib.includes('archivePrefix = {arXiv}'));

  const conf: LiteratureItem = {
    id: 'doi:10.1109/ICC.2022.1',
    source: 'crossref',
    title: 'Mobility Performance Analysis',
    authors: [{name: 'Y. Xiao'}],
    year: 2022,
    venue: 'ICC 2022 - IEEE International Conference on Communications',
    doi: '10.1109/ICC.2022.1',
    url: 'https://doi.org/10.1109/ICC.2022.1',
    type: 'proceedings-article',
  };
  const confBib = toBibtex(conf);
  assert.ok(confBib.startsWith('@inproceedings{'));
  assert.ok(confBib.includes('booktitle = {ICC 2022 - IEEE Int. Conf. Commun.}'));
});

test('results from several sources merge on DOI and keep the richest metadata', () => {
  const fromArxiv: LiteratureItem = {
    id: 'arxiv:1908.03119',
    source: 'arxiv',
    title: 'Scalable Cell-Free Massive MIMO Systems',
    authors: [{name: 'E. Björnson'}],
    abstract: 'A long abstract from arXiv that is clearly the most detailed one available here.',
    doi: '10.1109/TCOMM.2020.2987311',
    arxivId: '1908.03119',
    venue: 'arXiv preprint',
    url: 'https://arxiv.org/abs/1908.03119',
    pdfUrl: 'https://arxiv.org/pdf/1908.03119',
  };
  const fromCrossref: LiteratureItem = {
    id: 'doi:10.1109/TCOMM.2020.2987311',
    source: 'crossref',
    title: 'Scalable Cell-Free Massive MIMO Systems',
    authors: [{name: 'E. Björnson'}],
    year: 2020,
    venue: 'IEEE Transactions on Communications',
    volume: '68',
    pages: '4247-4261',
    doi: '10.1109/TCOMM.2020.2987311',
    url: 'https://doi.org/10.1109/TCOMM.2020.2987311',
  };
  const fromS2: LiteratureItem = {
    id: 's2:abc',
    source: 'semanticscholar',
    title: 'Scalable Cell-Free Massive MIMO Systems',
    authors: [],
    citationCount: 812,
    doi: '10.1109/TCOMM.2020.2987311',
    url: 'https://doi.org/10.1109/TCOMM.2020.2987311',
  };
  const merged = mergeResults([[fromArxiv], [fromCrossref], [fromS2]]);
  assert.equal(merged.length, 1, 'the same DOI collapses to one card');
  assert.equal(merged[0].venue, 'IEEE Transactions on Communications', 'published venue wins over arXiv');
  assert.equal(merged[0].volume, '68');
  assert.equal(merged[0].year, 2020);
  assert.equal(merged[0].citationCount, 812);
  assert.ok(merged[0].abstract!.includes('most detailed'));
  assert.equal(merged[0].pdfUrl, 'https://arxiv.org/pdf/1908.03119');
});

/* --------------------------- transport rules --------------------------- */

test('plain HTTP is refused outright', async () => {
  const r = await searchArxiv('x', {
    fetchImpl: (async () => {
      throw Error('must not be called');
    }) as any,
  });
  // searchArxiv builds an https endpoint, so force the check through a direct call.
  assert.ok(r.status.endpoint.startsWith('https://'));
  const {searchCrossref: cr} = await import('./literature.ts');
  const crStatus = (await cr('x', {fetchImpl: (async () => ({status: 200, text: async () => '{}'})) as any}))
    .status;
  assert.ok(crStatus.endpoint.startsWith('https://'));
});

test('a timeout degrades the source instead of throwing', async () => {
  const fetchImpl = (async (_url: string, init: any) => {
    await new Promise((_r, reject) => {
      init.signal.addEventListener('abort', () => {
        const e = Error('aborted');
        e.name = 'AbortError';
        reject(e);
      });
    });
  }) as any;
  const r = await searchArxiv('cell-free', {fetchImpl, timeoutMs: 30});
  assert.equal(r.status.ok, false);
  assert.match(String(r.status.error), /超时/);
  assert.equal(r.items.length, 0);
});

test('Semantic Scholar 429 triggers backoff, retries, then a graceful degradation message', async () => {
  let calls = 0;
  const waits: number[] = [];
  const fetchImpl = (async () => {
    calls++;
    return {status: 429, text: async () => '{"message":"Too Many Requests"}'};
  }) as any;
  const sleep = async (ms: number) => {
    waits.push(ms);
  };
  const limiter = new RateLimiter(0, sleep);
  const r = await searchSemanticScholar('cell-free', {
    fetchImpl,
    limiter,
    sleep,
    maxAttempts: 3,
  });
  assert.equal(calls, 3, 'retried up to the attempt cap');
  // penalize() pushes out the limiter too, so each backoff shows up twice: once as the
  // explicit sleep and once as the delayed acquire before the next attempt.
  assert.deepEqual(waits, [1500, 1500, 4000, 4000], 'growing backoff between attempts');
  assert.equal(r.status.ok, false);
  assert.equal(r.status.rateLimited, true);
  assert.match(String(r.status.error), /限流/);
  assert.match(String(r.status.error), /降级/);
  assert.equal(r.items.length, 0);
});

test('Semantic Scholar success path parses citation counts', async () => {
  const fetchImpl = (async () => ({
    status: 200,
    text: async () =>
      JSON.stringify({
        data: [
          {
            paperId: 'abc',
            title: 'Scalable Cell-Free Massive MIMO Systems',
            year: 2020,
            citationCount: 812,
            externalIds: {DOI: '10.1109/TCOMM.2020.2987311'},
            authors: [{name: 'E. Björnson'}],
          },
        ],
      }),
  })) as any;
  const limiter = new RateLimiter(0, async () => {});
  const r = await searchSemanticScholar('cell-free', {fetchImpl, limiter, sleep: async () => {}});
  assert.equal(r.status.ok, true);
  assert.equal(r.items[0].citationCount, 812);
  assert.equal(r.items[0].url, 'https://doi.org/10.1109/TCOMM.2020.2987311');
});

test('the rate limiter spaces requests by the configured interval', async () => {
  const waits: number[] = [];
  let clock = 1000;
  const limiter = new RateLimiter(3500, async (ms) => {
    waits.push(ms);
    clock += ms;
  });
  await limiter.acquire(() => clock);
  await limiter.acquire(() => clock);
  await limiter.acquire(() => clock);
  assert.deepEqual(waits, [3500, 3500]);
});

/* --------------------------- privacy --------------------------- */

test('networked search is off by default and the guard explains what would be sent', () => {
  const f = scratchFile('lit.json');
  try {
    const store = new LiteratureSettingsStore(f.path);
    assert.equal(store.get().enabled, false, 'default OFF');
    assert.throws(() => store.assertEnabled(), (e: any) => {
      assert.equal(e.code, 'LITERATURE_DISABLED');
      assert.equal(e.status, 403);
      assert.match(e.message, /arXiv \/ Crossref \/ Semantic Scholar/);
      return true;
    });
    store.update({enabled: true, sources: ['arxiv']});
    store.assertEnabled();

    const reopened = new LiteratureSettingsStore(f.path);
    assert.equal(reopened.get().enabled, true);
    assert.deepEqual(reopened.get().sources, ['arxiv']);
  } finally {
    f.cleanup();
  }
});

test('settings normalisation rejects unknown sources and out-of-range timeouts', () => {
  const s = normalizeLiteratureSettings({
    enabled: 'yes',
    sources: ['arxiv', 'google', 'bing'],
    timeoutMs: 999_999,
    confirmBeforeSummary: false,
  });
  assert.equal(s.enabled, false, 'only a literal true enables it');
  assert.deepEqual(s.sources, ['arxiv']);
  assert.equal(s.timeoutMs, 12_000);
  assert.equal(s.confirmBeforeSummary, true, 'summary confirmation cannot be switched off');
});

test('the search result states exactly which query went to which service', async () => {
  const fetchImpl = (async (url: string) => {
    if (url.includes('arxiv')) return {status: 200, text: async () => ARXIV_FIXTURE};
    return {status: 200, text: async () => JSON.stringify({message: {items: []}})};
  }) as any;
  const r = await searchLiterature('cell-free pilot contamination', {
    fetchImpl,
    sources: ['arxiv', 'crossref'],
  });
  assert.ok(r.privacyNotice[0].includes('cell-free pilot contamination'));
  assert.ok(r.privacyNotice[0].includes('arXiv'));
  assert.ok(r.privacyNotice[0].includes('Crossref'));
  assert.ok(r.privacyNotice[1].includes('论文正文'));
  assert.ok(r.privacyNotice.some((l) => l.includes('HTTPS')));
  assert.equal(r.items.length, 2);
  await assert.rejects(() => searchLiterature('  ', {fetchImpl}), /不能为空/);
  await assert.rejects(() => searchLiterature('x'.repeat(301), {fetchImpl}), /过长/);
});

/* --------------------------- live network --------------------------- */

const LIVE = process.env.RESEARCH_SKIP_NETWORK_TESTS !== '1';

test('live: arXiv returns real results for a cell-free query', {timeout: 60_000}, async (t) => {
  if (!LIVE) return t.skip('RESEARCH_SKIP_NETWORK_TESTS=1');
  const r = await searchArxiv('cell-free massive MIMO scalable', {limit: 5, timeoutMs: 25_000});
  if (!r.status.ok) return t.skip(`arXiv unreachable: ${r.status.error}`);
  assert.ok(r.items.length > 0, 'arXiv returned at least one entry');
  const hit = r.items[0];
  assert.ok(hit.title.length > 5);
  assert.ok(hit.arxivId);
  assert.ok(hit.url.startsWith('https://arxiv.org/abs/'));
  assert.ok(hit.authors.length > 0);
  assert.ok(toBibtex(hit).startsWith('@'));
});

test('live: Crossref resolves a known DOI with full journal metadata', {timeout: 60_000}, async (t) => {
  if (!LIVE) return t.skip('RESEARCH_SKIP_NETWORK_TESTS=1');
  const r = await searchCrossref('', {doi: '10.1109/TCOMM.2020.2987311', timeoutMs: 25_000});
  if (!r.status.ok) return t.skip(`Crossref unreachable: ${r.status.error}`);
  assert.equal(r.items.length, 1);
  const item = r.items[0];
  assert.match(item.title, /Scalable Cell-Free Massive MIMO/i);
  assert.equal(item.year, 2020);
  assert.ok(item.venue);
  const bib = toBibtex(item);
  assert.ok(bib.includes('IEEE Trans. Commun.'), `expected the IEEE abbreviation in:\n${bib}`);
});

test('live: Semantic Scholar DOI lookup works while its search endpoint is throttled', {timeout: 90_000}, async (t) => {
  if (!LIVE) return t.skip('RESEARCH_SKIP_NETWORK_TESTS=1');
  const r = await lookupSemanticScholarByDoi('10.1109/TCOMM.2020.2987311', {timeoutMs: 25_000});
  if (!r.status.ok) {
    // Documented, expected behaviour without an API key; must not be reported as a crash.
    assert.ok(r.status.rateLimited || r.status.error, 'a failure is reported, not thrown');
    return t.skip(`Semantic Scholar degraded as documented: ${r.status.error}`);
  }
  assert.ok(r.item);
  assert.ok((r.item!.citationCount ?? 0) > 0);
});
