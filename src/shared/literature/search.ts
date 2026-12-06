import { z } from 'zod';
import { parseInput } from './http';
import { broadenedNote, PAPER_FIELDS, type OpenAlex } from './openalex';
import { mapOpenAlexWork } from './paper';

const searchSchema = z
  .object({
    query: z.string().trim().min(1),
    limit: z.number().int().min(1).max(50).default(20),
    page: z.number().int().min(1).default(1),
    year_from: z.number().int().optional(),
    year_to: z.number().int().optional(),
    type: z.string().optional(),
    oa_only: z.boolean().optional(),
    study_design: z.string().optional(),
  })
  .refine((v) => v.year_from == null || v.year_to == null || v.year_from <= v.year_to, {
    message: 'year_from must not exceed year_to',
  });
const aliases: Record<string, string> = {
  rct: 'randomized-controlled-trial',
  observational: 'observational-study',
  protocol: 'study-protocol',
  sr: 'systematic-review',
  ma: 'meta-analysis',
};
export async function searchPapers(api: OpenAlex, raw: z.input<typeof searchSchema>) {
  const input = parseInput(searchSchema, raw);
  const filters: string[] = [];
  if (input.year_from != null && input.year_to != null)
    filters.push(`publication_year:${input.year_from}-${input.year_to}`);
  else if (input.year_from != null) filters.push(`publication_year:>${input.year_from - 1}`);
  else if (input.year_to != null) filters.push(`publication_year:<${input.year_to + 1}`);
  if (input.type) filters.push(`type:${input.type}`);
  if (input.oa_only) filters.push('is_oa:true');
  const designs = input.study_design
    ?.split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((s) => aliases[s] ?? s);
  if (designs?.length) filters.push(`study_designs.id:${designs.join('|')}`);
  const { meta, response } = await api.searchBroadened(input.query, {
    filters,
    perPage: input.limit,
    page: input.page,
    select: PAPER_FIELDS,
  });
  return {
    ...meta,
    total_estimate: response.meta.count,
    page: input.page,
    results: response.results.map(mapOpenAlexWork),
    note: `Results are leads for researchers; counts are estimates, and missing study designs are unknown.${broadenedNote(meta)}`,
  };
}
