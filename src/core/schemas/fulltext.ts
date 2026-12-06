import { z } from 'zod';

export const FulltextStateSchema = z.enum([
  'queued',
  'downloading',
  'analysing',
  'ready',
  'failed',
  'not_found',
]);
export type FulltextState = z.infer<typeof FulltextStateSchema>;

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const FulltextItemSchema = z.object({
  doiKey: digest,
  doi: z.string(),
  state: FulltextStateSchema,
  source: z.enum(['r2', 'openalex', 'hub', 'upload']).nullable(),
  paperId: z.string().nullable(),
  reason: z.string().nullable(),
  detail: z.string().nullable(),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type FulltextItem = z.infer<typeof FulltextItemSchema>;

export const FulltextPageSchema = z.object({
  items: z.array(FulltextItemSchema),
  nextCursor: digest.nullable(),
});
export const FulltextUploadSchema = z.object({ doiKey: digest, sha256: digest, r2Key: z.string() });
