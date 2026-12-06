import { z } from 'zod';
import { normalizeHubDoi } from '../../../src/core/corpus/doiKey';
import { FulltextStateSchema } from '../../../src/core/schemas/fulltext';
import type { Deps } from '../app';
import { isAdmin } from '../deps';
import { readPdf } from '../openalexPdf';
import { publishedError } from '../published';
import { enqueuePdf, storePdf } from './analysis';
import { createRequest, readRequest, rows } from './store';

const requestBody = z
  .object({
    runId: z.string().min(1).max(200),
    projectId: z.uuid().optional(),
    dois: z.array(z.string()).min(1).max(200),
    required: z.array(z.string()).optional(),
  })
  .refine(
    ({ dois, required }) => {
      const canonical = (doi: string) => normalizeHubDoi(doi) ?? doi;
      const members = new Set(dois.map(canonical));
      return required?.every((doi) => members.has(canonical(doi))) ?? true;
    },
    { message: 'required must be a subset of dois.' },
  );

const filters = z.object({
  state: FulltextStateSchema.optional(),
  cursor: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
});
export async function handleFulltext(
  deps: Deps,
  request: Request,
  path: string,
  email: string,
  headers: Record<string, string>,
) {
  const error = (status: number, code: string, message: string) =>
    publishedError(status, code, message, headers);
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
  const db = deps.data;
  if (!db) return error(503, 'unavailable', 'The full-text store is unavailable.');
  if (path === '/v1/fulltext/requests' && request.method === 'POST') {
    const body = requestBody.safeParse(await request.json().catch(() => undefined));
    if (!body.success) return error(400, 'bad_request', body.error.issues[0].message);
    return json(await createRequest(db, deps.bucket, email, deps.now(), body.data), 201);
  }
  const id = /^\/v1\/fulltext\/requests\/([^/]+)$/u.exec(path)?.[1];
  if (id && request.method === 'GET') {
    const result = await readRequest(db, id);
    return result ? json(result) : error(404, 'not_found', 'Unknown full-text request.');
  }
  if (path === '/v1/fulltext/items' && request.method === 'GET') {
    const params = new URL(request.url).searchParams;
    const filter = filters.safeParse({
      state: params.get('state') || undefined,
      cursor: params.get('cursor') || undefined,
    });
    if (!filter.success) return error(400, 'bad_request', 'Invalid task state or pagination cursor.');
    const { state, cursor } = filter.data;
    const tasks = await rows<{ doiKey: string }>(
      db,
      `SELECT doi_key AS doiKey, doi, state, hub_status AS hubStatus,
      hub_sent_at AS hubSentAt, checked_at AS checkedAt, source, sha256, paper_id AS paperId, reason, detail, attempts,
      updated_at AS updatedAt FROM fulltext_task WHERE doi_key > ? ${state ? 'AND state = ?' : ''}
      ORDER BY doi_key LIMIT 101`,
      cursor ?? '',
      ...(state ? [state] : []),
    );
    return json({ items: tasks.slice(0, 100), nextCursor: tasks.length > 100 ? tasks[99].doiKey : null });
  }
  const key = /^\/v1\/fulltext\/items\/([0-9a-f]{64})\/upload$/u.exec(path)?.[1];
  if (key && request.method === 'POST') {
    if (!isAdmin(deps, email)) return error(403, 'forbidden', 'Administrator access required.');
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf')
      return error(415, 'content_type', 'Expected application/pdf.');
    if (!deps.fulltextQueue) return error(503, 'unavailable', 'Analysis queue unavailable.');
    if (!(await rows(db, 'SELECT 1 FROM fulltext_task WHERE doi_key = ?', key)).length)
      return error(404, 'not_found', 'Unknown full-text item.');
    const pdf = await readPdf(request);
    if (pdf === 'too_large') return error(413, 'body_too_large', 'PDF exceeds 25 MiB.');
    if (!pdf) return error(400, 'bad_request', 'Invalid PDF signature.');
    const file = await storePdf(deps.bucket, pdf);
    await enqueuePdf(
      db,
      deps.fulltextQueue,
      { ...file, doiKey: key, source: 'upload' },
      deps.now().toISOString(),
    );
    return json({ doiKey: key, ...file }, 202);
  }
  return error(400, 'bad_request', 'Invalid full-text path or method.');
}
