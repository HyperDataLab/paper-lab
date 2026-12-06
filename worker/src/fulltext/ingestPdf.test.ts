import { expect, it, vi } from 'vitest';
import { PaperSchema, PaperModelSchema } from '../../../src/core/schemas';
import { contentEtag } from '../../../src/core/paperModel/published';
import { memoryBucket } from '../data/testBucket';
import { readBody, type DocRow } from '../data/store';
import { GrobidStartingError } from '../grobid-error';
import { GROBID_CACHE_TAG } from '../grobidFulltext';
import { sha256Hex } from '../hash';
import { testDb } from '../kg/testDb';
import { ingestPdf, type IngestInput } from './ingestPdf';
import { testPdf } from './testPdf';

const xml =
  '<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt><title>Field observations</title></titleStmt></fileDesc></teiHeader><text><body><div><p>TEI text</p></div></body></text></TEI>';
const now = () => new Date('2026-12-06T08:00:00.000Z');
async function setup(pdf = testPdf()) {
  const { db, sqlite } = testDb('migrations-data');
  const { bucket, objects } = memoryBucket();
  const grobid = vi.fn(async (_pdf: ArrayBuffer) => new Response(xml));
  const env = { data: db, bucket, now, grobid };
  const sha256 = await sha256Hex(pdf);
  const input: IngestInput = {
    doi: '10.1234/example',
    sha256,
    r2Key: 'papers/doi.pdf',
    source: 'r2',
    requestedBy: 'user@example.org',
  };
  await bucket.put(input.r2Key, pdf, {
    httpMetadata: { contentType: 'application/pdf' },
    customMetadata: { originalName: 'study.pdf' },
  });
  return {
    env,
    input,
    bucket,
    objects,
    sqlite,
    grobid,
    id: `sha256-${sha256}`,
    key: `paperlab/published/sha256-${sha256}/model.json`,
  };
}

it('imports PDF.js body text, publishes the canonical lab model, and enqueues the local paper UUID', async () => {
  const { env, input, objects, sqlite, bucket, key, id } = await setup();
  expect(await ingestPdf(env, input)).toEqual({ ok: true, paperId: id });
  const row = sqlite.prepare("SELECT * FROM doc WHERE collection='papers'").get() as unknown as DocRow;
  expect(row).toMatchObject({
    hub_project_id: null,
    version: 1,
    created_by: input.requestedBy,
    source_sha256: `sha256:${input.sha256}`,
  });
  const paper = PaperSchema.parse(JSON.parse((await readBody(bucket, row)) ?? 'null'));
  expect(paper.source).toMatchObject({ fileName: 'study.pdf', kind: 'pdf', pageCount: 2 });
  expect(paper.sections.map((s) => s.heading)).toEqual(['Introduction', 'Methods']);
  const model = PaperModelSchema.parse(JSON.parse(new TextDecoder().decode(objects.get(key)?.bytes)));
  expect(model.document.blocks.map((b) => b.text)).toEqual(paper.paragraphs.map((p) => p.text));
  expect(model.sentences[0]?.text).toContain('Observation');
  expect(objects.get(key)?.customMetadata).toEqual({
    title: 'Field observations',
    doi: input.doi,
    sourceSha256: input.sha256,
    schemaVersion: 'paper-model-v1',
    updatedAt: now().toISOString(),
    publishedBy: input.requestedBy,
    contentEtag: await contentEtag(model),
    experimentFacts: 'none',
  });
  expect(sqlite.prepare('SELECT project_id,paper_id,generation FROM passage_queue').all()).toEqual([
    { project_id: 'lab', paper_id: paper.id, generation: 2 },
  ]);
});

it('reuses an existing paper and cached TEI, and leaves an already published model intact', async () => {
  const { env, input, grobid, sqlite, objects, key, id } = await setup();
  await ingestPdf(env, input);
  const paper = sqlite.prepare("SELECT id,version FROM doc WHERE collection='papers'").get();
  objects.delete(key);
  await ingestPdf(env, input);
  const saved = objects.get(key);
  objects.delete(input.r2Key);
  sqlite.exec('DELETE FROM passage_queue');
  expect(await ingestPdf(env, { ...input, requestedBy: 'second@example.org' })).toEqual({
    ok: true,
    paperId: id,
  });
  expect(objects.get(key)).toBe(saved);
  expect(sqlite.prepare('SELECT project_id,paper_id FROM passage_queue').all()).toEqual([
    { project_id: 'lab', paper_id: paper?.id },
  ]);
  expect(grobid).toHaveBeenCalledTimes(1);
  expect(sqlite.prepare("SELECT id,version FROM doc WHERE collection='papers'").all()).toEqual([paper]);
});

it.each([
  { name: 'short text', headings: ['Introduction', 'Methods'], lines: 1 },
  { name: 'one section', headings: ['Introduction'], lines: 60 },
])('returns too_short for $name without publishing', async ({ headings, lines }) => {
  const { env, input, key, objects, sqlite } = await setup(testPdf(headings, lines));
  expect(await ingestPdf(env, input)).toMatchObject({ ok: false, reason: 'too_short' });
  expect(objects.has(key)).toBe(false);
  expect(sqlite.prepare('SELECT paper_id FROM passage_queue').all()).toEqual([]);
});

it('two overlapping ingests create one lab paper and one published object', async () => {
  const { env, input, sqlite, id, objects, key } = await setup();
  expect(
    await Promise.all([
      ingestPdf(env, input),
      ingestPdf(env, { ...input, requestedBy: 'other@example.org' }),
    ]),
  ).toEqual([
    { ok: true, paperId: id },
    { ok: true, paperId: id },
  ]);
  expect(sqlite.prepare("SELECT id FROM doc WHERE collection='papers'").all()).toHaveLength(1);
  expect(sqlite.prepare("SELECT id FROM doc WHERE collection='auditEvents'").all()).toHaveLength(1);
  expect(objects.get(key)?.customMetadata.sourceSha256).toBe(input.sha256);
});

it('throws a busy D1 failure so the queue can retry the input', async () => {
  const { env, input } = await setup();
  vi.spyOn(env.data, 'batch').mockRejectedValueOnce(new Error('D1 is busy'));
  await expect(ingestPdf(env, input)).rejects.toThrow('D1 is busy');
  await expect(ingestPdf(env, input)).resolves.toMatchObject({ ok: true });
});

it('returns pdf_missing before calling GROBID', async () => {
  const { env, input, objects, grobid } = await setup();
  objects.delete(input.r2Key);
  expect(await ingestPdf(env, input)).toMatchObject({ ok: false, reason: 'pdf_missing' });
  expect(grobid).not.toHaveBeenCalled();
});

it('returns a final GROBID rejection and throws for container startup', async () => {
  const { env, input, grobid, objects, key } = await setup();
  grobid
    .mockResolvedValueOnce(new Response(null, { status: 422 }))
    .mockRejectedValueOnce(new GrobidStartingError());
  expect(await ingestPdf(env, input)).toMatchObject({ ok: false, reason: 'grobid_failed' });
  await expect(ingestPdf(env, input)).rejects.toBeInstanceOf(GrobidStartingError);
  expect(objects.has(key)).toBe(false);
});

it('rejects malformed cached TEI without writing a paper or model', async () => {
  const { env, input, bucket, sqlite, objects, key } = await setup();
  await bucket.put(
    `paperlab/tei/${input.sha256}-${GROBID_CACHE_TAG}.xml`,
    new TextEncoder().encode('<TEI><text></TEI>').buffer,
    { httpMetadata: { contentType: 'application/xml' }, customMetadata: {} },
  );
  expect(await ingestPdf(env, input)).toMatchObject({ ok: false, reason: 'invalid_tei' });
  expect(sqlite.prepare('SELECT id FROM doc').all()).toEqual([]);
  expect(objects.has(key)).toBe(false);
});
