import { PaperSchema, type Paper } from '../schemas/paper';
import { PAPER_PARSER_VERSION } from './segmentPaper';

export function importedPaper(
  parsed: Pick<Paper, 'sections' | 'paragraphs'>,
  source: Omit<Paper['source'], 'parserVersion'>,
  id: string,
  at: string,
  title?: string | null,
) {
  return PaperSchema.parse({
    schemaVersion: 1,
    id,
    title: title || source.fileName.replace(/\.[^.]+$/, ''),
    createdAt: at,
    updatedAt: at,
    source: { ...source, parserVersion: PAPER_PARSER_VERSION },
    ...parsed,
  });
}
