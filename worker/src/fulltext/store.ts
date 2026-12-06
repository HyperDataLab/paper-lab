import type { Bucket } from '../app';
import { doiKey, normalizeHubDoi } from '../../../src/core/corpus/doiKey';
import type { FulltextState } from '../../../src/core/schemas/fulltext';
import type { D1Database, SqlValue } from '../kg/bindings';
import { r2Prefix } from '../scope';

export const DAY = 86_400_000;
// Membership insertion order identifies the original requester even when runs share a timestamp.
export const FIRST_REQUESTER = `(SELECT r.requested_by FROM fulltext_item i
  JOIN fulltext_request r ON r.id = i.request_id
  WHERE i.doi_key = fulltext_task.doi_key ORDER BY i.rowid LIMIT 1)`;

export async function rows<T>(db: D1Database, sql: string, ...values: SqlValue[]) {
  const [result] = await db.batch<T>([db.prepare(sql).bind(...values)]);
  return result.results;
}

async function publishedPapers(bucket: Bucket, dois: Set<string>) {
  const prefix = r2Prefix(null, 'published');
  const papers = new Map<string, string>();
  let cursor: string | undefined;
  while (papers.size < dois.size) {
    const page = await bucket.list({ prefix, cursor, include: ['customMetadata'] });
    for (const object of page.objects) {
      if (!object.key.endsWith('/model.json')) continue;
      const doi = normalizeHubDoi(object.customMetadata?.doi ?? '');
      if (doi && dois.has(doi) && !papers.has(doi))
        papers.set(doi, object.key.slice(prefix.length, -'/model.json'.length));
    }
    if (!page.truncated || !page.cursor) break;
    cursor = page.cursor;
  }
  return papers;
}

export async function createRequest(
  db: D1Database,
  bucket: Bucket,
  email: string,
  now: Date,
  input: { runId: string; projectId?: string; dois: string[]; required?: string[] },
) {
  const dois = new Set<string>();
  const invalid: string[] = [];
  for (const raw of input.dois) {
    const doi = normalizeHubDoi(raw);
    if (doi) dois.add(doi);
    else invalid.push(raw);
  }
  const required = new Set(input.required?.map(normalizeHubDoi));
  const papers = await publishedPapers(bucket, dois);
  const items = await Promise.all(
    [...dois].map(async (doi) => ({
      doi,
      key: await doiKey(doi),
      paper: papers.get(doi) ?? null,
      required: Number(required.has(doi)),
    })),
  );
  const data = JSON.stringify(items);
  const id = crypto.randomUUID();
  const stamp = now.toISOString();
  // One transaction for up to 200 items, within D1's 100 bound parameters per statement.
  await db.batch([
    db
      .prepare(
        'INSERT INTO fulltext_request (id, run_id, hub_project_id, requested_by, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(id, input.runId, input.projectId ?? null, email, stamp),
    db
      .prepare(
        `INSERT INTO fulltext_task (doi_key, doi, paper_id, state, updated_at)
      SELECT value->>'$.key', value->>'$.doi', value->>'$.paper',
        CASE WHEN value->>'$.paper' IS NULL THEN 'queued' ELSE 'ready' END, ?
      FROM json_each(?) WHERE true
      ON CONFLICT (doi_key) DO UPDATE SET state = excluded.state, paper_id = excluded.paper_id,
        reason = NULL, detail = NULL, hub_status = NULL, hub_sent_at = NULL, checked_at = NULL,
        source = NULL, sha256 = NULL, attempts = 0, updated_at = excluded.updated_at
      WHERE (excluded.state = 'ready' AND fulltext_task.paper_id IS NOT excluded.paper_id)
        OR (fulltext_task.state IN ('failed','not_found') AND fulltext_task.updated_at < ?)`,
      )
      .bind(stamp, data, new Date(now.getTime() - DAY).toISOString()),
    db
      .prepare(
        `INSERT INTO fulltext_item (request_id, doi_key, doi, required)
      SELECT ?, value->>'$.key', value->>'$.doi', value->>'$.required' FROM json_each(?)`,
      )
      .bind(id, data),
  ]);
  return { requestId: id, items: await requestItems(db, id), invalid };
}

async function requestItems(db: D1Database, id: string) {
  const items = await rows<{
    doi: string;
    doiKey: string;
    state: FulltextState;
    paperId: string | null;
    reason: string | null;
  }>(
    db,
    `SELECT i.doi, i.doi_key AS doiKey, t.state, t.paper_id AS paperId, t.reason
      FROM fulltext_item i JOIN fulltext_task t USING (doi_key) WHERE i.request_id = ? ORDER BY i.rowid`,
    id,
  );
  return items.map(({ paperId, reason, ...item }) => ({
    ...item,
    paperId: paperId ?? undefined,
    reason: reason ?? undefined,
  }));
}

export async function readRequest(db: D1Database, id: string) {
  const [request] = await rows<{ runId: string; createdAt: string }>(
    db,
    'SELECT run_id AS runId, created_at AS createdAt FROM fulltext_request WHERE id = ?',
    id,
  );
  if (!request) return null;
  const items = await requestItems(db, id);
  const counts = { queued: 0, downloading: 0, analysing: 0, ready: 0, failed: 0, not_found: 0 };
  for (const item of items) counts[item.state]++;
  return {
    requestId: id,
    ...request,
    items,
    counts,
    readyShare: items.length ? counts.ready / items.length : 0,
  };
}
