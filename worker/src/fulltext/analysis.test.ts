import { expect, it, vi } from 'vitest';
import { consumeAnalysis, type Ingest } from './analysis';
import { GrobidStartingError } from '../grobid-error';
import worker from '../index';
import { DOI, KEY, setup, USER } from './testFakes';
import { testPdf } from './testPdf';

const containerFetch = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@cloudflare/containers', () => ({
  Container: class {},
  getContainer: () => ({ fetch: containerFetch }),
}));

async function uploaded() {
  const { create, route, queue, db, task, bucket } = setup();
  await create();
  await route('requests', {
    method: 'POST',
    headers: { Authorization: 'Bearer admin' },
    body: JSON.stringify({ runId: 'later', dois: [DOI] }),
  });
  await route('items/' + KEY + '/upload', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer admin',
      'Content-Type': 'application/pdf',
    },
    body: testPdf(),
  });
  const body = queue.send.mock.calls[0][0];
  const consume = (ingest: Ingest, attempts = 1) =>
    consumeAnalysis(db, { body, attempts }, ingest, () => new Date());
  return { consume, task, bucket, body, data: db };
}

it('stores the paper ID on success and ignores subsequent deliveries for a ready task', async () => {
  const { consume, task } = await uploaded();
  const ingest = vi.fn<Ingest>(async () => {
    expect(task()?.state).toBe('analysing');
    return { ok: true, paperId: 'paper' };
  });
  await consume(ingest);
  await consume(ingest);
  expect(task()).toMatchObject({ state: 'ready', paper_id: 'paper', attempts: 1 });
  expect(ingest).toHaveBeenCalledTimes(1);
});

it('retries GROBID startup, then publishes the upload under the first requester and task DOI', async () => {
  const { task, data, bucket, body } = await uploaded();
  const env = {
    DATA: data,
    BUCKET: bucket,
    GROBID: {} as Parameters<typeof worker.queue>[1]['GROBID'],
  };
  containerFetch
    .mockResolvedValueOnce(new Response('alive'))
    .mockRejectedValueOnce(new GrobidStartingError())
    .mockResolvedValueOnce(new Response('alive'))
    .mockResolvedValueOnce(new Response('<TEI><text><body><div><p>Text</p></div></body></text></TEI>'));
  await expect(worker.queue({ messages: [{ body, attempts: 1 }] }, env)).rejects.toBeInstanceOf(
    GrobidStartingError,
  );
  expect(task()?.state).toBe('analysing');
  await worker.queue({ messages: [{ body, attempts: 2 }] }, env);
  const paperId = `sha256-${body.sha256}`;
  expect(task()).toMatchObject({ state: 'ready', paper_id: paperId, attempts: 2 });
  expect((await bucket.head(`paperlab/published/${paperId}/model.json`))?.customMetadata).toMatchObject({
    publishedBy: USER,
    doi: DOI,
  });
});

it('records the ingestion reason and detail on a terminal failure', async () => {
  const { consume, task } = await uploaded();
  await consume(async () => ({ ok: false, reason: 'invalid_tei', detail: 'Invalid XML' }));
  expect(task()).toMatchObject({ state: 'failed', reason: 'invalid_tei', detail: 'Invalid XML' });
});

it('throws for queue retries and records analysis_error on the fourth delivery before dead lettering', async () => {
  const { consume, task } = await uploaded();
  const ingest = vi.fn<Ingest>().mockRejectedValue(new Error('ingestion unavailable'));
  for (let delivery = 1; delivery <= 4; delivery++) {
    await expect(consume(ingest, delivery)).rejects.toThrow('ingestion unavailable');
    expect(task()).toMatchObject({ state: delivery < 4 ? 'analysing' : 'failed', attempts: delivery });
  }
  expect(task()?.reason).toBe('analysis_error');
});
