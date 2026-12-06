import { expect, it, vi } from 'vitest';
import { doiKey } from '../../../src/core/corpus/doiKey';
import { drainFulltext } from './drain';
import type { FetchHub } from './hub';
import { DAY } from './store';
import { DOI, KEY, setup, START, USER } from './testFakes';

const sha = 'a'.repeat(64);
function fakeHub() {
  return {
    requests: vi.fn<FetchHub['requests']>(async ({ items }) => ({
      results: await Promise.all(
        items.map(async ({ doi }) => ({
          doi,
          doiKey: (await doiKey(doi)) as string,
          outcome: 'joined' as const,
          status: 'queued' as const,
        })),
      ),
    })),
    status: vi.fn<FetchHub['status']>(async () => ({ papers: [] })),
    pdf: vi.fn<FetchHub['pdf']>(async () => ({
      sha256: sha,
      r2Key: `paperlab/pdfs/${sha}.pdf`,
      sizeBytes: 10,
    })),
  };
}

it.each(['r2', 'openalex'])('stores and enqueues a %s PDF before trying the Hub', async (source) => {
  const { create, task, bucket, env, externalFetch, queue } = setup();
  await create();
  const pdf = '%PDF-dummy';
  if (source === 'r2')
    await bucket.put(`papers/${KEY}.pdf`, new TextEncoder().encode(pdf).buffer, {
      customMetadata: {},
      httpMetadata: { contentType: 'application/pdf' },
    });
  else
    externalFetch
      .mockResolvedValueOnce(
        Response.json({ best_oa_location: { pdf_url: 'https://archive.test/file.pdf' } }),
      )
      .mockResolvedValueOnce(new Response(pdf));
  env.FETCH_HUB = fakeHub();
  await drainFulltext(env, START);
  expect(task()).toMatchObject({ state: 'analysing', source });
  const [message] = queue.send.mock.calls[0];
  expect(message).toMatchObject({ source, doiKey: KEY, r2Key: `paperlab/pdfs/${message.sha256}.pdf` });
  expect(await new Response((await bucket.get(message.r2Key))?.body).text()).toBe(pdf);
  expect(externalFetch).toHaveBeenCalledTimes(source === 'r2' ? 0 : 2);
  expect(env.FETCH_HUB.requests).not.toHaveBeenCalled();
});

it('marks a source miss not_found without a Hub and bounds one cron to 50 tasks', async () => {
  const { create, env, sqlite } = setup();
  await create(Array.from({ length: 51 }, (_, i) => '10.1000/' + i));
  await drainFulltext(env, START);
  expect(
    sqlite
      .prepare("SELECT count(*) AS n FROM fulltext_task WHERE state = 'not_found' AND reason = 'no_source'")
      .get()?.n,
  ).toBe(50);
  expect(sqlite.prepare("SELECT count(*) AS n FROM fulltext_task WHERE state = 'queued'").get()?.n).toBe(1);
});

it('batches Hub sends and polls, spaces checks by 10 minutes, and records done/failed/unknown separately', async () => {
  const { create, route, env, task, queue } = setup();
  const hub = fakeHub();
  env.FETCH_HUB = hub;
  const secondDoi = '10.1111/two';
  const thirdDoi = '10.1111/three';
  const result = await (await create([DOI, secondDoi])).json();
  const later = await (
    await route('requests', {
      method: 'POST',
      headers: { Authorization: 'Bearer admin' },
      body: JSON.stringify({ runId: 'later', dois: [DOI, thirdDoi] }),
    })
  ).json();
  const second = result.items[1].doiKey;
  const third = later.items[1].doiKey;
  await drainFulltext(env, START);
  expect(hub.requests).toHaveBeenCalledTimes(2);
  expect(hub.requests).toHaveBeenCalledWith({
    email: USER,
    items: expect.arrayContaining([{ doi: DOI }, { doi: secondDoi }]),
  });
  expect(hub.requests).toHaveBeenCalledWith({ email: 'admin@hyperdatalab.org', items: [{ doi: thirdDoi }] });
  expect(task()).toMatchObject({ state: 'downloading', hub_sent_at: START.toISOString() });
  await drainFulltext(env, new Date(+START + 599_999));
  expect(hub.status).not.toHaveBeenCalled();
  hub.status.mockResolvedValueOnce({
    papers: [
      { doiKey: KEY, status: 'done' },
      { doiKey: second, status: 'failed', failureCode: 'blocked', message: 'archive unavailable' },
      { doiKey: third, status: 'unknown' },
    ],
  });
  await drainFulltext(env, new Date(+START + 600_000));
  expect(hub.status).toHaveBeenCalledTimes(1);
  expect(hub.status.mock.calls[0][0].doiKeys.sort()).toEqual([KEY, second, third].sort());
  expect(hub.pdf).toHaveBeenCalledWith({ doiKey: KEY, email: USER });
  expect(queue.send.mock.calls[0][0]).toEqual({
    doiKey: KEY,
    source: 'hub',
    sha256: sha,
    r2Key: `paperlab/pdfs/${sha}.pdf`,
  });
  expect(task()).toMatchObject({ state: 'analysing', hub_status: 'done' });
  expect(task(second)).toMatchObject({
    state: 'not_found',
    reason: 'blocked',
    detail: 'archive unavailable',
  });
  expect(task(third)).toMatchObject({
    state: 'downloading',
    hub_status: 'unknown',
    checked_at: new Date(+START + 600_000).toISOString(),
  });
  await drainFulltext(env, new Date(+START + 900_000));
  expect(hub.status).toHaveBeenCalledTimes(1);
});

it('expires seven days in needs_human independently of prior download time', async () => {
  const { create, env, task } = setup();
  const hub = fakeHub();
  env.FETCH_HUB = hub;
  await create();
  await drainFulltext(env, START);
  hub.status.mockResolvedValue({
    papers: [{ doiKey: KEY, status: 'needs_human', needsHumanReason: 'library' }],
  });
  await drainFulltext(env, new Date(+START + 8 * DAY));
  expect(task()?.state).toBe('downloading');
  await drainFulltext(env, new Date(+START + 15 * DAY));
  expect(task()?.state).toBe('downloading');
  await drainFulltext(env, new Date(+START + 15 * DAY + 600_000));
  expect(task()).toMatchObject({ state: 'not_found', reason: 'needs_human', detail: 'library' });
});

it('recovers an interrupted queue send from D1 without fetching the PDF again', async () => {
  const { create, route, env, task, queue, externalFetch } = setup();
  await create();
  queue.send.mockRejectedValueOnce(new Error('temporarily unavailable'));
  const result = await route('items/' + KEY + '/upload', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer admin',
      'Content-Type': 'application/pdf',
    },
    body: '%PDF-test',
  });
  expect(result.status).toBe(500);
  expect(task()).toMatchObject({ state: 'queued', source: 'upload' });
  await drainFulltext(env, new Date(+START + 300_000));
  expect(task()?.state).toBe('analysing');
  expect(queue.send.mock.calls[1]).toEqual(queue.send.mock.calls[0]);
  expect(externalFetch).not.toHaveBeenCalled();
});
