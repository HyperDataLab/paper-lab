import { expect, it, vi } from 'vitest';
import { compareReference } from '@/core/referenceAudit/compare';
import { trimDebate, trimDuplication, trimSaturation } from '@/core/topicCheck/evidence';
import { createLiteratureClient, literatureErrorMessage } from './client';

function setup(...responses: Response[]) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    const response = responses.shift();
    if (!response) throw new Error('Unexpected request to ' + String(input));
    return response;
  });
  const sleep = vi.fn(async () => {});
  const client = createLiteratureClient(
    { email: 'reader@example.org', openAlexKey: 'demo&key' },
    { fetch, sleep },
  );
  const urls = () => fetch.mock.calls.map(([url]) => new URL(String(url)));
  return { client, fetch, sleep, urls };
}

const doi = '10.1234/abc';
const citation = 'Nguyen. Paper title. 2020.';
const record = {
  DOI: doi.toUpperCase(),
  title: ['Paper title'],
  'container-title': ['Journal'],
  author: [{ given: 'T.', family: 'Nguyen' }],
  publisher: 'Press',
  type: 'journal-article',
  volume: '1',
  issue: '2',
  page: '3-4',
  issued: { 'date-parts': [[2020]] },
  'published-online': { 'date-parts': [[2019]] },
  'published-print': { 'date-parts': [[2020]] },
  'is-referenced-by-count': 0,
  score: 42,
};
it('returns Crossref metadata for an embedded DOI and sends only the DOI and polite pool email', async () => {
  const { client, urls } = setup(Response.json({ message: record }));
  const query = citation + ' https://doi.org/' + doi + '.';
  const result = await client.verifyReference({ citation: query });
  expect(result).toMatchObject({
    query_used: query,
    lookup: 'doi',
    status: 'found',
    source: 'crossref',
    candidates: [
      {
        doi,
        title: 'Paper title',
        container_title: 'Journal',
        authors: ['T. Nguyen'],
        author_count: 1,
        publisher: 'Press',
        type: 'journal-article',
        volume: '1',
        issue: '2',
        pages: '3-4',
        issued_year: 2020,
        published_print_year: 2020,
        published_online_year: 2019,
        is_referenced_by_count: 0,
        url: 'https://doi.org/' + doi,
      },
    ],
  });
  expect(result.candidates[0]).not.toHaveProperty('match_score');
  expect(urls().map((u) => [u.host, decodeURIComponent(u.pathname), [...u.searchParams]])).toEqual([
    ['api.crossref.org', '/works/' + doi, [['mailto', 'reader@example.org']]],
  ]);
});
it('preserves punctuation in deposited DOIs and omits mailto when no scholar email is set', async () => {
  const deposited = '10.1234/appendix.';
  const fetch = vi.fn(async (_url: RequestInfo | URL) =>
    Response.json({ message: { items: [{ DOI: deposited }] } }),
  );
  const client = createLiteratureClient({ email: null }, { fetch, sleep: vi.fn() });
  const result = await client.verifyReference({ citation });
  expect(result.candidates[0]?.doi).toBe(deposited);
  expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.has('mailto')).toBe(false);
});
it('represents an unregistered DOI as an audit result after a single 404', async () => {
  const { client, fetch, sleep } = setup(new Response(null, { status: 404 }));
  const result = await client.verifyReference({ citation: 'doi:' + doi });
  expect(result).toMatchObject({ lookup: 'doi', status: 'not_registered_with_crossref', candidates: [] });
  expect(compareReference(citation, 2020, result).verdict).toBe('not_registered');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(sleep).not.toHaveBeenCalled();
});
it('requests three bibliographic candidates and keeps their order and scores', async () => {
  const { client, urls } = setup(Response.json({ message: { items: [record, { score: 0 }] } }));
  const result = await client.verifyReference({ citation });
  expect(result).toMatchObject({
    query_used: citation,
    lookup: 'bibliographic',
    status: 'candidates',
    candidates: [
      { doi, match_score: 42 },
      { authors: [], author_count: 0, match_score: 0 },
    ],
  });
  expect(Object.fromEntries(urls()[0]?.searchParams ?? [])).toMatchObject({
    'query.bibliographic': citation,
    rows: '3',
  });
});

const work = {
  id: 'https://openalex.org/W1',
  doi: 'https://doi.org/' + doi,
  title: 'Paper',
  type: 'article',
  publication_year: 2020,
  primary_location: { source: { display_name: 'Journal', issn_l: '1234-5678' } },
  best_oa_location: { pdf_url: 'https://example.org/paper.pdf' },
  abstract_inverted_index: { paper: [1], Test: [0] },
  authorships: Array.from({ length: 11 }, (_, i) => ({ author: { display_name: 'Author ' + i } })),
  counts_by_year: [{ year: 2023, cited_by_count: 5 }],
  cited_by_count: 7,
  open_access: { is_oa: true },
  study_designs: [{ display_name: 'Review' }],
  is_retracted: true,
  referenced_works: ['W5', 'W5', 'W7'],
};
const list = (count: number, results: object[] = []) => Response.json({ meta: { count }, results });
it.each([
  [doi, 'https://doi.org/' + doi],
  ['https://openalex.org/w1/', 'W1'],
])('gets the OpenAlex paper by %s', async (id, key) => {
  const { client, urls, fetch } = setup(Response.json(work));
  const signal = new AbortController().signal;
  const result = await client.getPaper({ id }, signal);
  expect(urls()[0]?.searchParams.get('api_key')).toBe('demo&key');
  expect(urls().map((u) => [u.host, decodeURIComponent(u.pathname), u.searchParams.get('mailto')])).toEqual([
    ['api.openalex.org', '/works/' + key, 'reader@example.org'],
  ]);
  expect(fetch.mock.calls[0]?.[1]?.signal).toBe(signal);
  expect(result).toMatchObject({
    id: 'W1',
    doi,
    title: 'Paper',
    type: 'article',
    year: 2020,
    venue: { name: 'Journal', issn: '1234-5678' },
    abstract_snippet: 'Test paper',
    author_count: 11,
    cited_by_count: 7,
    counts_by_year: { 2023: 5 },
    oa: { is_oa: true, pdf_url: 'https://example.org/paper.pdf' },
    sources: ['openalex'],
    url: 'https://example.org/paper.pdf',
    retracted: true,
    study_design: ['Review'],
    referenced_works_count: 3,
  });
  expect(result.authors).toHaveLength(10);
});

const question = 'How does alpha beta gamma delta improve?';
it.each([401, 403, 429])(
  'suggests configuring the key only for anonymous OpenAlex HTTP %i',
  async (status) => {
    const fetch = vi.fn(async (_url: RequestInfo | URL) => new Response(null, { status }));
    const anonymous = createLiteratureClient({}, { fetch, sleep: vi.fn() });
    const configured = createLiteratureClient({ openAlexKey: 'demo' }, { fetch, sleep: vi.fn() });
    const hint = 'Cài đặt → Tra cứu bài báo';
    expect(await anonymous.getPaper({ id: 'W1' }).catch(literatureErrorMessage)).toContain(hint);
    expect(fetch.mock.calls.every(([url]) => !new URL(String(url)).searchParams.has('api_key'))).toBe(true);
    expect(await configured.getPaper({ id: 'W1' }).catch(literatureErrorMessage)).not.toContain(hint);
    expect(await anonymous.verifyReference({ citation }).catch(literatureErrorMessage)).not.toContain(hint);
  },
);
const meta = { query_used: 'alpha beta gamma', broadened_from: 'alpha beta gamma delta' };
it('broadens duplication searches and merges, deduplicates and sorts reviews', async () => {
  const newer = { id: 'W2', publication_date: '2021-01-02' };
  const { client, urls } = setup(
    list(0),
    list(30, [work]),
    list(2, [work, newer]),
    list(1, [newer]),
    list(1, [{ id: 'W3' }]),
  );
  const result = await client.runDuplicationTest({ question, mode: 'sr', year_from: 2020 });
  expect(result).toMatchObject({
    ...meta,
    mode: 'sr',
    neighbours: [{ id: 'W1', retrieved_by: 'openalex' }],
    existing_reviews: [{ id: 'W2' }, { id: 'W1' }],
    existing_protocols: [{ id: 'W3' }],
    prospero_caveat: expect.stringContaining('PROSPERO'),
  });
  expect(trimDuplication(result).neighbours[0]?.retracted).toBe(true);
  expect(urls().map((u) => u.searchParams.get('filter'))).toEqual([
    'title_and_abstract.search:alpha beta gamma delta,publication_year:>2019',
    'title_and_abstract.search:alpha beta gamma,publication_year:>2019',
    ...[
      'study_designs.id:systematic-review|meta-analysis',
      'type:review',
      'study_designs.id:study-protocol',
    ].map((f) => 'title_and_abstract.search:alpha beta gamma,publication_year:>2019,' + f),
  ]);
});
it('uses the broadened query to group non-reviews, zero-fill the window and retrieve recent papers', async () => {
  const end = new Date().getUTCFullYear();
  const { client, urls } = setup(
    list(2),
    list(10),
    Response.json({
      group_by: [
        { key: String(end), count: 4 },
        { key: '1900', count: 90 },
      ],
    }),
    list(1, [work]),
  );
  const result = await client.checkGapSaturation({ gap_statement: question, window_years: 3 });
  expect(result).toMatchObject(meta);
  expect(trimSaturation(result)).toMatchObject({
    window: `${end - 2}-${end}`,
    counts_by_year: { [end - 2]: 0, [end - 1]: 0, [end]: 4 },
    total_estimate: 4,
    closest_recent: [{ id: 'W1' }],
  });
  expect(urls()[2]?.searchParams.get('group_by')).toBe('publication_year');
  expect(urls()[3]?.searchParams.get('filter')).toBe(
    `title_and_abstract.search:alpha beta gamma,publication_year:${end - 1}-${end},type:!review`,
  );
});
it('counts a shared ancestor once per recent paper and fetches only ancestors shared by multiple papers', async () => {
  const { client, urls } = setup(
    list(0),
    list(26, [work, { id: 'W2', referenced_works: ['https://openalex.org/W5'] }]),
    list(1, [{ id: 'W5' }]),
  );
  const result = await client.mapTopicDebate({ topic: question });
  expect(result).toMatchObject(meta);
  expect(trimDebate(result)).toMatchObject({
    records_in_window: 26,
    recent: [{ id: 'W1' }, { id: 'W2' }],
    common_ancestors: [{ id: 'W5', shared_by: 2 }],
  });
  expect(urls()[2]?.searchParams.get('filter')).toBe('openalex_id:W5');
});
it('retains the best search across broadening attempts and preserves later page and filter choices', async () => {
  const { client, urls } = setup(list(1), list(12, [work]), list(3), list(4));
  const query = 'alpha beta gamma delta epsilon';
  expect(await client.searchPapers({ query })).toMatchObject({
    broadened_from: query,
    query_used: 'alpha beta gamma delta',
    total_estimate: 12,
    page: 1,
    results: [{ id: 'W1' }],
  });
  const page = await client.searchPapers({
    query,
    page: 2,
    limit: 5,
    year_from: 2020,
    year_to: 2022,
    type: 'review',
    study_design: 'sr, ma',
    oa_only: true,
  });
  expect(page).toMatchObject({ query_used: query, page: 2, total_estimate: 4, results: [] });
  expect(page).not.toHaveProperty('broadened_from');
  expect(Object.fromEntries(urls()[3]?.searchParams ?? [])).toMatchObject({
    page: '2',
    per_page: '5',
    filter:
      'title_and_abstract.search:' +
      query +
      ',publication_year:2020-2022,type:review,is_oa:true,study_designs.id:systematic-review|meta-analysis',
  });
  expect(urls()).toHaveLength(4);
});
it('honours Retry-After and retries transient upstream failures at most three times', async () => {
  const { client, sleep, fetch } = setup(
    new Response(null, { status: 429, headers: { 'Retry-After': '2' } }),
    new Response(null, { status: 503 }),
    list(30),
  );
  await expect(client.searchPapers({ query: 'alpha' })).resolves.toMatchObject({ results: [] });
  expect(sleep.mock.calls).toEqual([
    [2000, undefined],
    [500, undefined],
  ]);
  expect(fetch).toHaveBeenCalledTimes(3);
  const limited = setup(
    ...Array.from({ length: 3 }, () => new Response(null, { status: 429, headers: { 'Retry-After': '0' } })),
  );
  await expect(limited.client.getPaper({ id: 'W1' })).rejects.toMatchObject({
    code: 'rate_limited',
    retryAfter: 0,
  });
  expect(limited.fetch).toHaveBeenCalledTimes(3);
});
it('distinguishes network failures, invalid input and cancellation', async () => {
  const { client, fetch } = setup();
  fetch.mockRejectedValue(new TypeError('offline'));
  await expect(client.verifyReference({ citation })).rejects.toMatchObject({ code: 'network' });
  await expect(client.getPaper({ id: 'invalid' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(client.searchPapers({ query: 'alpha', year_from: 2022, year_to: 2020 })).rejects.toMatchObject(
    { code: 'invalid_input' },
  );
  const controller = new AbortController();
  controller.abort();
  await expect(client.mapTopicDebate({ topic: question }, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});
