import type { Bucket } from '../app';
import type { D1Database, KgBindings } from '../kg/bindings';
import { findOpenAlexPdf } from '../openalexPdf';
import { dispatch, enqueuePdf, storePdf, type AnalysisQueue, type Source } from './analysis';
import { configuredHub, type FetchHub } from './hub';
import { DAY, FIRST_REQUESTER, rows } from './store';

interface DrainEnv extends Pick<KgBindings, 'OPENALEX_MAILTO' | 'OPENALEX_API_KEY'> {
  DATA?: D1Database;
  BUCKET: Bucket;
  FULLTEXT_QUEUE?: AnalysisQueue;
  FETCH_HUB?: FetchHub;
  externalFetch?: typeof fetch;
}
interface Task {
  doi_key: string;
  doi: string;
  state: 'queued' | 'downloading';
  source: Source;
  sha256: string | null;
  hub_status: string | null;
  updated_at: string;
  requested_by: string;
}

async function isolated(work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    console.error('Full-text acquisition failed', error instanceof Error ? error.name : 'unknown');
  }
}

export async function drainFulltext(env: DrainEnv, now: Date) {
  const db = env.DATA;
  const queue = env.FULLTEXT_QUEUE;
  if (!db || !queue) return;
  const hub = configuredHub(env.FETCH_HUB);
  const stamp = now.toISOString();
  const cutoff = new Date(now.getTime() - 600_000).toISOString();
  const tasks = await rows<Task>(
    db,
    `SELECT *, ${FIRST_REQUESTER} AS requested_by FROM fulltext_task
    WHERE state = 'queued' OR (? AND state = 'downloading' AND (checked_at IS NULL OR checked_at <= ?))
    ORDER BY CASE WHEN state = 'downloading' THEN coalesce(checked_at, hub_sent_at) ELSE updated_at END, doi_key
    LIMIT 50`,
    Number(Boolean(hub)),
    cutoff,
  );
  const pending = new Map<string, Task[]>();
  const polling: Task[] = [];
  for (const task of tasks)
    await isolated(async () => {
      const key = task.doi_key;
      if (task.state === 'downloading') {
        // Claim the poll before the RPC so overlapping crons and RPC errors respect the 10-minute interval.
        const claimed = await rows(
          db,
          `UPDATE fulltext_task SET checked_at = ? WHERE doi_key = ?
        AND state = 'downloading' AND (checked_at IS NULL OR checked_at <= ?) RETURNING doi_key`,
          stamp,
          key,
          cutoff,
        );
        if (claimed.length) polling.push(task);
        return;
      }
      // Move attempted acquisitions behind untouched tasks even if the next service is unavailable.
      await rows(
        db,
        "UPDATE fulltext_task SET updated_at = ? WHERE doi_key = ? AND state = 'queued'",
        stamp,
        key,
      );
      if (task.sha256) {
        await dispatch(
          db,
          queue,
          {
            doiKey: key,
            source: task.source,
            sha256: task.sha256,
            r2Key: `paperlab/pdfs/${task.sha256}.pdf`,
          },
          stamp,
        );
        return;
      }
      const object = await env.BUCKET.get(`papers/${key}.pdf`);
      const pdf = object
        ? await new Response(object.body).arrayBuffer()
        : await findOpenAlexPdf(
            task.doi,
            env.externalFetch ?? fetch,
            env.OPENALEX_MAILTO,
            env.OPENALEX_API_KEY,
          );
      if (pdf) {
        const file = await storePdf(env.BUCKET, pdf);
        await enqueuePdf(db, queue, { doiKey: key, source: object ? 'r2' : 'openalex', ...file }, stamp);
      } else if (hub) {
        const group = pending.get(task.requested_by);
        if (group) group.push(task);
        else pending.set(task.requested_by, [task]);
      } else
        await rows(
          db,
          `UPDATE fulltext_task SET state = 'not_found', reason = 'no_source', updated_at = ?
      WHERE doi_key = ? AND state = 'queued' AND sha256 IS NULL`,
          stamp,
          key,
        );
    });
  if (!hub) return;
  for (const [email, group] of pending)
    await isolated(async () => {
      const { results } = await hub.requests({
        email,
        items: group.map(({ doi }) => ({ doi })),
      });
      for (const task of group)
        await isolated(async () => {
          const result = results.find(
            (r) => r.doi === task.doi && (r.outcome === 'invalid' || r.doiKey === task.doi_key),
          );
          if (!result) return;
          const invalid = result.outcome === 'invalid';
          await rows(
            db,
            `UPDATE fulltext_task SET state = ?, hub_status = ?, reason = ?, hub_sent_at = ?, checked_at = ?, updated_at = ?
        WHERE doi_key = ? AND state = 'queued' AND sha256 IS NULL`,
            invalid ? 'not_found' : 'downloading',
            result.status ?? null,
            invalid ? 'invalid_doi' : null,
            stamp,
            stamp,
            stamp,
            task.doi_key,
          );
        });
    });
  if (polling.length)
    await isolated(async () => {
      const { papers } = await hub.status({ doiKeys: polling.map((t) => t.doi_key) });
      for (const task of polling)
        await isolated(async () => {
          const paper = papers.find((p) => p.doiKey === task.doi_key);
          if (!paper) return;
          if (paper.status === 'done') {
            const file = await hub.pdf({ doiKey: task.doi_key, email: task.requested_by });
            await enqueuePdf(
              db,
              queue,
              { doiKey: task.doi_key, source: 'hub', sha256: file.sha256, r2Key: file.r2Key },
              stamp,
            );
            return;
          }
          // updated_at tracks the start of the current Hub status. checked_at tracks each poll separately.
          const since = task.hub_status === paper.status ? task.updated_at : stamp;
          const statusSince =
            paper.updatedAt && Date.parse(paper.updatedAt) < Date.parse(since)
              ? new Date(paper.updatedAt).toISOString()
              : since;
          const expired = paper.status === 'needs_human' && now.getTime() - Date.parse(statusSince) > 7 * DAY;
          const failed = paper.status === 'failed';
          await rows(
            db,
            `UPDATE fulltext_task SET state = ?, hub_status = ?, reason = ?, detail = ?, updated_at = ?
        WHERE doi_key = ? AND state = 'downloading' AND checked_at = ?`,
            failed || expired ? 'not_found' : 'downloading',
            paper.status,
            failed ? (paper.failureCode ?? 'failed') : expired ? 'needs_human' : null,
            paper.message ?? paper.needsHumanReason ?? null,
            failed || expired ? stamp : statusSince,
            task.doi_key,
            stamp,
          );
        });
    });
}
