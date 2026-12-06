import { z } from 'zod';
import { literatureDoi } from './paper';
import { LiteratureError } from './errors';
import { parseInput, type RequestJson } from './http';

const year = z.object({ 'date-parts': z.array(z.array(z.number().nullable())) }).nullish();
const text = z.string().nullish();
const workSchema = z.object({
  DOI: text,
  title: z.array(z.string()).nullish(),
  author: z.array(z.object({ given: text, family: text })).nullish(),
  'container-title': z.array(z.string()).nullish(),
  publisher: text,
  type: text,
  volume: text,
  issue: text,
  page: text,
  issued: year,
  'published-print': year,
  'published-online': year,
  'is-referenced-by-count': z.number().nullish(),
  score: z.number().nullish(),
});
const recordSchema = z.object({ message: workSchema });
const recordsSchema = z.object({ message: z.object({ items: z.array(workSchema) }) });

function mapCandidate(work: z.infer<typeof workSchema>, bibliographic: boolean) {
  const doi = work.DOI && literatureDoi(work.DOI);
  const authors = (work.author ?? []).map((a) => [a.given, a.family].filter(Boolean).join(' '));
  const issued = work.issued?.['date-parts'][0]?.[0];
  const online = work['published-online']?.['date-parts'][0]?.[0];
  const print = work['published-print']?.['date-parts'][0]?.[0];
  return {
    ...(doi && { doi, url: `https://doi.org/${doi}` }),
    ...(work.title?.[0] && { title: work.title[0] }),
    ...(work['container-title']?.[0] && { container_title: work['container-title'][0] }),
    ...(work.publisher && { publisher: work.publisher }),
    authors,
    author_count: authors.length,
    ...(work.type && { type: work.type }),
    ...(work.volume && { volume: work.volume }),
    ...(work.issue && { issue: work.issue }),
    ...(work.page && { pages: work.page }),
    ...(issued != null && { issued_year: issued }),
    ...(online != null && { published_online_year: online }),
    ...(print != null && { published_print_year: print }),
    ...(work['is-referenced-by-count'] != null && { is_referenced_by_count: work['is-referenced-by-count'] }),
    ...(bibliographic && work.score != null && { match_score: work.score }),
  };
}

const inputSchema = z.object({ citation: z.string().trim().min(1) });
export async function verifyReference(
  request: RequestJson,
  input: z.input<typeof inputSchema>,
  signal?: AbortSignal,
) {
  const { citation: query_used } = parseInput(inputSchema, input);
  const embedded = query_used.match(/10\.\d{4,9}\/[^\s<>"']+/iu)?.[0].replace(/[.,;:]+$/u, '');
  const doi = (embedded && literatureDoi(embedded)) || literatureDoi(query_used);
  const base = {
    query_used,
    source: 'crossref',
    note: 'Candidates are evidence to compare against authors, year, journal, volume, and pages; the score is not a probability.',
  };
  if (doi) {
    const url = new URL(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    try {
      const { message } = await request(url, recordSchema, signal);
      return { ...base, lookup: 'doi', status: 'found', candidates: [mapCandidate(message, false)] };
    } catch (error) {
      if (error instanceof LiteratureError && error.status === 404)
        return { ...base, lookup: 'doi', status: 'not_registered_with_crossref', candidates: [] };
      throw error;
    }
  }
  const url = new URL('https://api.crossref.org/works');
  url.searchParams.set('query.bibliographic', query_used);
  url.searchParams.set('rows', '3');
  const { message } = await request(url, recordsSchema, signal);
  return {
    ...base,
    lookup: 'bibliographic',
    status: 'candidates',
    candidates: message.items.map((w) => mapCandidate(w, true)),
  };
}
