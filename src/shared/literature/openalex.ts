import { z } from 'zod';
import { workSchema } from './paper';
import type { RequestJson } from './http';

const stopwords = new Set(
  'a an and are as at be by can could should would may might will does do did whether there any more less than better worse best new novel replace replacing improve improving improves effect effects impact impacts role use uses used using based approach approaches method methods study studies analysis evaluate evaluating evaluation assess assessing investigate investigating examine explore among across between versus vs compared comparison human humans people toward towards within without via for from how in is it of on or that the their this to was were what when where which who why with'.split(
    ' ',
  ),
);
function toKeywordQuery(question: string): string {
  const keywords = question
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/u)
    .filter((x) => x && !stopwords.has(x.toLowerCase()))
    .slice(0, 12)
    .join(' ');
  return keywords || question.trim();
}

export const PAPER_FIELDS =
  'id,doi,title,publication_year,type,primary_location,best_oa_location,authorships,abstract_inverted_index,cited_by_count,counts_by_year,open_access,study_designs,is_retracted';
const listSchema = z.object({ meta: z.object({ count: z.number() }), results: z.array(workSchema) });
const groupsSchema = z.object({ group_by: z.array(z.object({ key: z.string(), count: z.number() })) });

interface WorkQuery {
  titleAbstract?: string;
  filters?: string[];
  perPage?: number;
  page?: number;
  sort?: string;
  select?: string;
}
function worksUrl(q: WorkQuery) {
  const url = new URL('https://api.openalex.org/works');
  const filters = [
    ...(q.titleAbstract ? [`title_and_abstract.search:${q.titleAbstract}`] : []),
    ...(q.filters ?? []),
  ];
  if (filters.length) url.searchParams.set('filter', filters.join(','));
  if (q.perPage) url.searchParams.set('per_page', String(q.perPage));
  if (q.page) url.searchParams.set('page', String(q.page));
  if (q.sort) url.searchParams.set('sort', q.sort);
  if (q.select) url.searchParams.set('select', q.select);
  return url;
}

export function openAlex(request: RequestJson, signal?: AbortSignal) {
  const searchWorks = (q: WorkQuery) => request(worksUrl(q), listSchema, signal);
  return {
    searchWorks,
    async groupByYear(query: string, filters: string[]) {
      const url = worksUrl({ titleAbstract: query, filters });
      url.searchParams.set('group_by', 'publication_year');
      return (await request(url, groupsSchema, signal)).group_by;
    },
    async searchBroadened(question: string, options: Omit<WorkQuery, 'titleAbstract'>) {
      const original = toKeywordQuery(question);
      const terms = original.split(/\s+/u);
      let query_used = original;
      let response = await searchWorks({ ...options, titleAbstract: original });
      // Keep pagination stable. Only page one chooses a broader query.
      if ((options.page ?? 1) === 1) {
        for (
          let removed = 1;
          removed <= 3 && terms.length - removed >= 3 && response.meta.count < 25;
          removed++
        ) {
          const query = terms.slice(0, -removed).join(' ');
          const candidate = await searchWorks({ ...options, titleAbstract: query });
          if (candidate.meta.count > response.meta.count) {
            query_used = query;
            response = candidate;
          }
        }
      }
      return { meta: { query_used, ...(query_used !== original && { broadened_from: original }) }, response };
    },
  };
}
export type OpenAlex = ReturnType<typeof openAlex>;
export function broadenedNote({ broadened_from }: { broadened_from?: string }) {
  return broadened_from
    ? ` query broadened from '${broadened_from}' because the full query matched few records`
    : '';
}
