import type { Bucket } from '../app';
import type { D1Database } from '../kg/bindings';
import { sha256Hex } from '../hash';
import type { IngestInput, IngestResult } from './ingestPdf';
import { FIRST_REQUESTER, rows } from './store';

export type Source = IngestInput['source'];
export interface AnalysisInput {
  doiKey: string;
  sha256: string;
  r2Key: string;
  source: Source;
}
export interface AnalysisQueue {
  send(input: AnalysisInput): Promise<void>;
}
export type Ingest = (input: IngestInput) => Promise<IngestResult>;
export interface AnalysisMessage {
  body: AnalysisInput;
  attempts: number;
}

export async function storePdf(bucket: Bucket, bytes: ArrayBuffer) {
  const sha256 = await sha256Hex(bytes);
  const r2Key = `paperlab/pdfs/${sha256}.pdf`;
  await bucket.put(r2Key, bytes, {
    httpMetadata: { contentType: 'application/pdf' },
    customMetadata: { sha256 },
    onlyIf: { etagDoesNotMatch: '*' },
  });
  return { sha256, r2Key };
}

// A queued row with a SHA is a durable pending send. Cron can replay it after a producer outage.
export async function dispatch(db: D1Database, queue: AnalysisQueue, input: AnalysisInput, now: string) {
  await queue.send(input);
  await rows(
    db,
    `UPDATE fulltext_task SET state = 'analysing', updated_at = ?
    WHERE doi_key = ? AND state = 'queued' AND sha256 = ? AND source = ?`,
    now,
    input.doiKey,
    input.sha256,
    input.source,
  );
}

export async function enqueuePdf(db: D1Database, queue: AnalysisQueue, input: AnalysisInput, now: string) {
  const expected = input.source === 'hub' ? 'downloading' : 'queued';
  const saved = await rows(
    db,
    `UPDATE fulltext_task SET state = 'queued', sha256 = ?, source = ?, updated_at = ?,
      reason = NULL, detail = NULL, paper_id = NULL, attempts = 0,
      hub_status = CASE WHEN ? = 'hub' THEN 'done' ELSE hub_status END
    WHERE doi_key = ? AND (? = 'upload' OR (state = ? AND sha256 IS NULL)) RETURNING doi_key`,
    input.sha256,
    input.source,
    now,
    input.source,
    input.doiKey,
    input.source,
    expected,
  );
  if (saved.length) await dispatch(db, queue, input, now);
  return saved.length > 0;
}

export async function consumeAnalysis(
  db: D1Database,
  message: AnalysisMessage,
  ingest: Ingest,
  now: () => Date,
) {
  const { doiKey, sha256, source } = message.body;
  // A fast consumer may receive the message before the producer marks the send complete.
  const [claim] = await rows<{ attempts: number; doi: string; requestedBy: string }>(
    db,
    `UPDATE fulltext_task
    SET state = 'analysing', attempts = attempts + 1, updated_at = ?
    WHERE doi_key = ? AND sha256 = ? AND source = ? AND state IN ('queued','analysing')
    RETURNING attempts, doi, ${FIRST_REQUESTER} AS requestedBy`,
    now().toISOString(),
    doiKey,
    sha256,
    source,
  );
  if (!claim) return;
  const finish = (state: string, paper: string | null, reason: string | null, detail: string | null) =>
    rows(
      db,
      `UPDATE fulltext_task SET state = ?, paper_id = ?, reason = ?, detail = ?, updated_at = ?
      WHERE doi_key = ? AND sha256 = ? AND source = ? AND state = 'analysing' AND attempts = ?`,
      state,
      paper,
      reason,
      detail,
      now().toISOString(),
      doiKey,
      sha256,
      source,
      claim.attempts,
    );
  let result: Awaited<ReturnType<Ingest>>;
  try {
    result = await ingest({
      doi: claim.doi,
      requestedBy: claim.requestedBy,
      sha256,
      source,
      r2Key: message.body.r2Key,
    });
  } catch (error) {
    // Delivery one plus the three retries configured on paperlab-fulltext. Throw to preserve DLQ delivery.
    if (message.attempts >= 4) await finish('failed', null, 'analysis_error', null);
    throw error;
  }
  if (result.ok) await finish('ready', result.paperId, null, null);
  else await finish('failed', null, result.reason, result.detail);
}
