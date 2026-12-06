import { z } from 'zod';
import { parseInput } from './http';
import { broadenedNote, PAPER_FIELDS, type OpenAlex } from './openalex';
import { mapOpenAlexWork, parseWorkId } from './paper';

const duplicationSchema = z.object({
  question: z.string().min(1),
  limit: z.number().int().min(1).max(30).default(10),
  mode: z.enum(['general', 'sr']).default('general'),
  year_from: z.number().int().optional(),
});
const saturationSchema = z.object({
  gap_statement: z.string().min(1),
  window_years: z.number().int().min(1).max(30).default(10),
});
const debateSchema = z.object({
  topic: z.string().min(1),
  window_years: z.number().int().min(1).max(10).default(3),
  limit: z.number().int().min(5).max(30).default(15),
});

export async function runDuplicationTest(api: OpenAlex, raw: z.input<typeof duplicationSchema>) {
  const input = parseInput(duplicationSchema, raw);
  const filters = input.year_from === undefined ? [] : [`publication_year:>${input.year_from - 1}`];
  const select = PAPER_FIELDS + ',publication_date';
  const { meta, response } = await api.searchBroadened(input.question, {
    filters,
    perPage: input.limit,
    sort: 'relevance_score:desc',
    select,
  });
  const base = {
    ...meta,
    mode: input.mode,
    neighbours: response.results.map((work) => ({
      ...mapOpenAlexWork(work),
      retrieved_by: 'openalex' as const,
    })),
    note: `These papers are leads, not a verdict on originality.${broadenedNote(meta)}`,
  };
  if (input.mode === 'general') return base;
  const searchReview = (filter: string, perPage: number) =>
    api.searchWorks({
      titleAbstract: meta.query_used,
      filters: [...filters, filter],
      perPage,
      sort: 'publication_date:desc',
      select,
    });
  const designs = await searchReview('study_designs.id:systematic-review|meta-analysis', 10);
  const reviews = await searchReview('type:review', 10);
  const protocols = await searchReview('study_designs.id:study-protocol', 5);
  const date = (work: (typeof reviews.results)[number]) =>
    work.publication_date ?? `${work.publication_year ?? 0}-01-01`;
  const unique = new Map([...designs.results, ...reviews.results].map((w) => [w.id, w]));
  return {
    ...base,
    existing_reviews: [...unique.values()]
      .sort((a, b) => date(b).localeCompare(date(a)))
      .slice(0, 10)
      .map(mapOpenAlexWork),
    existing_protocols: protocols.results.map(mapOpenAlexWork),
    prospero_caveat: 'Published work only; PROSPERO registrations without a journal paper are not covered.',
  };
}

export async function checkGapSaturation(api: OpenAlex, raw: z.input<typeof saturationSchema>) {
  const input = parseInput(saturationSchema, raw);
  const end = new Date().getUTCFullYear();
  const start = end - input.window_years + 1;
  const window = `${start}-${end}`;
  const filters = [`publication_year:${window}`, 'type:!review'];
  const { meta } = await api.searchBroadened(input.gap_statement, { filters, perPage: 1, select: 'id' });
  const groups = await api.groupByYear(meta.query_used, filters);
  const counts_by_year: Record<string, number> = {};
  for (let year = start; year <= end; year++) counts_by_year[year] = 0;
  for (const group of groups)
    if (Object.hasOwn(counts_by_year, group.key)) counts_by_year[group.key] = group.count;
  const recent = await api.searchWorks({
    titleAbstract: meta.query_used,
    filters: [`publication_year:${Math.max(start, end - 1)}-${end}`, 'type:!review'],
    perPage: 5,
    sort: 'relevance_score:desc',
    select: PAPER_FIELDS,
  });
  return {
    ...meta,
    window,
    counts_by_year,
    total_estimate: Object.values(counts_by_year).reduce((a, b) => a + b, 0),
    closest_recent: recent.results.map(mapOpenAlexWork),
    note: `Counts are estimates and exclude reviews. A thin count may reflect vocabulary; rerun with the terms the field itself uses. Thresholds are set by the researcher.${broadenedNote(meta)}`,
  };
}

export async function mapTopicDebate(api: OpenAlex, raw: z.input<typeof debateSchema>) {
  const input = parseInput(debateSchema, raw);
  const end = new Date().getUTCFullYear();
  const window = `${end - input.window_years + 1}-${end}`;
  const { meta, response } = await api.searchBroadened(input.topic, {
    filters: [`publication_year:${window}`],
    perPage: input.limit,
    sort: 'relevance_score:desc',
    select: PAPER_FIELDS + ',referenced_works',
  });
  const counts = new Map<string, number>();
  for (const work of response.results) {
    const ids = new Set((work.referenced_works ?? []).flatMap((ref) => parseWorkId(ref) ?? []));
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const ranked = [...counts]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  const ancestors = ranked.length
    ? (await api.searchWorks({ filters: [`openalex_id:${ranked.map(([id]) => id).join('|')}`], perPage: 50 }))
        .results
    : [];
  const byId = new Map(ancestors.map((w) => [parseWorkId(w.id), w]));
  return {
    ...meta,
    window,
    records_in_window: response.meta.count,
    recent: response.results.map(mapOpenAlexWork),
    common_ancestors: ranked.flatMap(([id, shared_by]) => {
      const work = byId.get(id);
      return work ? [{ ...mapOpenAlexWork(work), shared_by }] : [];
    }),
    note: `Shared ancestors show a common root; whether the debate is live or settled is for the researcher to judge.${broadenedNote(meta)}`,
  };
}
