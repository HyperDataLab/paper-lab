import { z } from 'zod';
import { abstractFromIndex } from '@/core/scholarlyContext';
import { LiteratureError } from './errors';
import { parseInput, type RequestJson } from './http';

// DOI suffixes from upstream records can end in punctuation. Only strip citation
// punctuation when extracting an identifier from free text.
export function literatureDoi(input: string) {
  const value = input
    .trim()
    .replace(/^doi:\s*/iu, '')
    .replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//iu, '');
  try {
    const doi = decodeURIComponent(value).toLowerCase();
    return /^10\.\d{4,9}\/\S+$/u.test(doi) ? doi : null;
  } catch {
    return null;
  }
}

export function parseWorkId(input: string) {
  return (
    input
      .trim()
      .match(/^(?:https?:\/\/openalex\.org\/)?(W\d+)\/?$/iu)?.[1]
      ?.toUpperCase() ?? null
  );
}

const text = z.string().nullish();
export const workSchema = z.object({
  id: z.string(),
  doi: text,
  title: text,
  publication_year: z.number().nullish(),
  publication_date: text,
  type: text,
  primary_location: z.object({ source: z.object({ display_name: text, issn_l: text }).nullish() }).nullish(),
  best_oa_location: z.object({ pdf_url: text }).nullish(),
  authorships: z.array(z.object({ author: z.object({ display_name: text }).nullish() })).nullish(),
  abstract_inverted_index: z.unknown().optional(),
  cited_by_count: z.number().nullish(),
  counts_by_year: z.array(z.object({ year: z.number(), cited_by_count: z.number() })).nullish(),
  open_access: z.object({ is_oa: z.boolean().nullish() }).nullish(),
  study_designs: z.array(z.object({ display_name: z.string() })).nullish(),
  is_retracted: z.boolean().nullish(),
  referenced_works_count: z.number().nullish(),
  referenced_works: z.array(z.string()).nullish(),
});
type OpenAlexWork = z.infer<typeof workSchema>;

export function mapOpenAlexWork(work: OpenAlexWork) {
  const id = parseWorkId(work.id);
  if (!id) throw new LiteratureError(200, 'failed', 'Invalid OpenAlex work id.');
  const doi = work.doi ? literatureDoi(work.doi) : null;
  const pdf = work.best_oa_location?.pdf_url ?? undefined;
  const source = work.primary_location?.source;
  const abstract = abstractFromIndex(work.abstract_inverted_index)?.slice(0, 600);
  const designs = (work.study_designs ?? []).map((d) => d.display_name).filter(Boolean);
  const authorships = work.authorships ?? [];
  return {
    id,
    ...(doi && { doi }),
    ...(work.title != null && { title: work.title }),
    ...(work.publication_year != null && { year: work.publication_year }),
    ...(work.type != null && { type: work.type }),
    ...(source && (source.display_name || source.issn_l)
      ? {
          venue: {
            ...(source.display_name && { name: source.display_name }),
            ...(source.issn_l && { issn: source.issn_l }),
          },
        }
      : {}),
    authors: authorships
      .slice(0, 10)
      .map((a) => a.author?.display_name)
      .filter((v): v is string => !!v),
    author_count: authorships.length,
    ...(abstract && { abstract_snippet: abstract }),
    cited_by_count: work.cited_by_count ?? 0,
    counts_by_year: Object.fromEntries(
      (work.counts_by_year ?? []).map((x) => [String(x.year), x.cited_by_count]),
    ),
    oa: { is_oa: work.open_access?.is_oa ?? false, ...(pdf && { pdf_url: pdf }) },
    url: pdf ?? (doi ? `https://doi.org/${doi}` : `https://openalex.org/${id}`),
    sources: ['openalex'],
    ...(designs.length && { study_design: designs }),
    retracted: work.is_retracted ?? false,
  };
}

const paperInput = z.object({ id: z.string().min(1) });
export async function getPaper(
  request: RequestJson,
  input: z.input<typeof paperInput>,
  signal?: AbortSignal,
) {
  const { id } = parseInput(paperInput, input);
  const doi = literatureDoi(id);
  const key = doi ? `https://doi.org/${encodeURIComponent(doi)}` : parseWorkId(id);
  if (!key) throw new LiteratureError(400, 'invalid_input', 'Expected a DOI or OpenAlex work ID.');
  const work = await request(new URL(`https://api.openalex.org/works/${key}`), workSchema, signal);
  return {
    ...mapOpenAlexWork(work),
    referenced_works_count: work.referenced_works_count ?? work.referenced_works?.length ?? 0,
  };
}
