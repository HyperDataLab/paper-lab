import { expect, it, vi } from 'vitest';
import { consumeAnalysis, type Ingest } from './analysis';
import { ingestStub } from './ingestStub';
import { KEY, setup } from './testFakes';

async function uploaded() {
  const { create, route, queue, db, task } = setup();
  await create();
  await route('items/' + KEY + '/upload', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer admin',
      'Content-Type': 'application/pdf',
    },
    body: '%PDF-test',
  });
  const body = queue.send.mock.calls[0][0];
  const consume = (ingest: Ingest, attempts = 1) =>
    consumeAnalysis(db, { body, attempts }, ingest, () => new Date());
  return { consume, task };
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

it('records the phase 2 ingestion stub failure reason and detail', async () => {
  const { consume, task } = await uploaded();
  await consume(ingestStub);
  expect(task()).toMatchObject({ state: 'failed', reason: 'not_implemented', detail: 'phase 3' });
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
