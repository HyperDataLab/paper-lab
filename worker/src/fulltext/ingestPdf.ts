import { mergeGrobidMetadata, usableGrobid } from '../../../src/core/grobid/merge';
import { parseGrobidTei } from '../../../src/core/grobid/parseTei';
import { normalizeDoi } from '../../../src/core/library/doi';
import { importedPaper } from '../../../src/core/paper/importedPaper';
import { segmentPaper } from '../../../src/core/paper/segmentPaper';
import { buildPaperModel } from '../../../src/core/paperModel/buildPaperModel';
import { contentEtag, publishedIdFor } from '../../../src/core/paperModel/published';
import { GrobidRecordSchema, GrobidResultSchema } from '../../../src/core/schemas/grobid';
import type { Paper } from '../../../src/core/schemas/paper';
import type { StoreEnv } from '../data/store';
import type { Deps } from '../deps';
import { GrobidFailure, grobidFulltext } from '../grobidFulltext';
import { sha256Hex } from '../hash';
import { MAX_PDF_BYTES } from '../limits';
import { LAB_PASSAGE_SCOPE } from '../passages/bindings';
import { enqueuePapers } from '../passages';
import { MAX_MODEL_BYTES, modelKey, writeModel } from '../publishModel';
import { createPaper, findPaper, modelInputs } from './labPaper';
import { extractWorkerPdf } from './pdfText';
import { teiParser } from './teiParser';

export type IngestSource = 'r2' | 'openalex' | 'hub' | 'upload';
export interface IngestInput {
  doi: string | null;
  sha256: string;
  r2Key: string;
  source: IngestSource;
  requestedBy: string;
}
export type IngestResult =
  | { ok: true; paperId: string }
  | {
      ok: false;
      reason: 'too_short' | 'grobid_failed' | 'pdf_missing' | 'invalid_tei';
      detail: string;
    };
export type IngestEnv = Required<Pick<Deps, 'bucket' | 'data' | 'grobid' | 'now'>>;

function sizeFailure(paper: Paper): IngestResult | null {
  const chars = paper.paragraphs.reduce((n, p) => n + (p.kind === 'body' ? Array.from(p.text).length : 0), 0);
  if (paper.sections.length >= 2 && chars >= 3000) return null;
  return {
    ok: false,
    reason: 'too_short',
    detail: `Found ${paper.sections.length} sections and ${chars} body characters.`,
  };
}

export async function ingestPdf(env: IngestEnv, input: IngestInput): Promise<IngestResult> {
  const store: StoreEnv = {
    db: env.data,
    bucket: env.bucket,
    now: env.now,
    email: input.requestedBy,
    projectId: null,
  };
  const hash = `sha256:${input.sha256}`;
  const id = publishedIdFor(hash, '');
  const key = modelKey(null, id);
  let paper = await findPaper(store, hash);
  if (paper && (await env.bucket.head(key))) {
    // R2 publication and D1 enqueue are separate writes. A retry can finish indexing without a second PUT.
    const [queue] = await env.data.batch([
      env.data
        .prepare(
          "SELECT 1 FROM passage_queue WHERE project_id = ? AND paper_id = ? AND status IN ('pending','done')",
        )
        .bind(LAB_PASSAGE_SCOPE, paper.id),
    ]);
    if (!queue?.results.length)
      await enqueuePapers(env.data, LAB_PASSAGE_SCOPE, [paper.id], env.now().toISOString());
    return { ok: true, paperId: id };
  }
  const object = await env.bucket.get(input.r2Key);
  if (!object) return { ok: false, reason: 'pdf_missing', detail: 'No PDF at the supplied R2 key.' };
  if (object.size > MAX_PDF_BYTES)
    return { ok: false, reason: 'grobid_failed', detail: 'PDF exceeds the 25 MiB import limit.' };
  const pdf = await new Response(object.body).arrayBuffer();
  if (new TextDecoder().decode(pdf.slice(0, 4)) !== '%PDF' || (await sha256Hex(pdf)) !== input.sha256)
    return { ok: false, reason: 'pdf_missing', detail: 'R2 object does not contain the requested PDF.' };

  let xml: string;
  try {
    const response = await grobidFulltext(env, input.sha256, pdf);
    xml = await new Response(response.body).text();
  } catch (error) {
    if (!(error instanceof GrobidFailure) || error.retryable) throw error;
    return { ok: false, reason: 'grobid_failed', detail: `GROBID returned HTTP ${error.upstreamStatus}.` };
  }
  let grobid;
  try {
    grobid = GrobidResultSchema.parse(parseGrobidTei(xml, teiParser));
  } catch (error) {
    return {
      ok: false,
      reason: 'invalid_tei',
      detail: error instanceof Error ? error.message : 'Invalid TEI XML',
    };
  }
  const now = env.now();
  const record = GrobidRecordSchema.parse({
    schemaVersion: 3,
    paperId: paper?.id ?? crypto.randomUUID(),
    sha256: input.sha256,
    version: grobid.version,
    fetchedAt: now.toISOString(),
    status: 'ready',
    result: grobid,
    error: null,
  });
  if (!paper) {
    let extracted;
    try {
      extracted = await extractWorkerPdf(pdf);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !['InvalidPDFException', 'PasswordException', 'PaperSizeError'].includes(error.name)
      )
        throw error;
      return {
        ok: false,
        reason: 'grobid_failed',
        detail: `PDF text extraction failed: ${error.message}`,
      };
    }
    const meta = await env.bucket.head(input.r2Key);
    const fileName =
      meta?.customMetadata?.originalName || input.r2Key.split('/').at(-1) || `${input.sha256}.pdf`;
    const candidate = importedPaper(
      await segmentPaper(extracted.lines),
      {
        kind: 'pdf',
        fileName,
        sha256: hash,
        pageCount: extracted.pageCount,
      },
      record.paperId,
      now.toISOString(),
    );
    // Inserting a papers row also fires the passage-queue trigger.
    const failure = sizeFailure(candidate);
    if (failure) return failure;
    paper = await createPaper(store, candidate, record);
  }
  const failure = sizeFailure(paper);
  if (failure) return failure;

  const { metadata: base, insights, stance, grobidRecord } = await modelInputs(store, paper.id);
  const saved = grobidRecord?.sha256 === input.sha256 && usableGrobid(grobidRecord) ? grobidRecord : record;
  const { metadata } = mergeGrobidMetadata(base, saved, paper);
  const model = buildPaperModel({ paper, insights, stance, metadata, grobid: saved.result, now });
  if (!model.document.metadata.doi && input.doi) model.document.metadata.doi = normalizeDoi(input.doi);
  const bytes = new TextEncoder().encode(JSON.stringify(model));
  if (bytes.length > MAX_MODEL_BYTES)
    return {
      ok: false,
      reason: 'grobid_failed',
      detail: 'Paper model exceeds the 10 MiB publication limit.',
    };
  await writeModel(
    env.bucket,
    key,
    bytes.buffer,
    {
      title: model.document.metadata.title,
      doi: model.document.metadata.doi ?? '',
      sourceSha256: input.sha256,
      contentEtag: await contentEtag(model),
      publishedBy: input.requestedBy,
      updatedAt: now.toISOString(),
    },
    true,
  );
  await enqueuePapers(env.data, LAB_PASSAGE_SCOPE, [paper.id], now.toISOString());
  return { ok: true, paperId: id };
}
