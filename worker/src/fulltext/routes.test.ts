import { expect, it } from 'vitest';
import { DOI, KEY, setup, START, USER } from './testFakes';
import { DAY } from './store';
import { MAX_PDF_BYTES } from '../limits';

it('authenticates before dispatch and rejects project scope for lab users', async () => {
  const { route } = setup();
  expect((await route('items', { headers: { Authorization: '' } })).status).toBe(401);
  for (const id of ['00000000-0000-4000-8000-000000000001', '']) {
    const res = await route('items', { headers: { 'X-Project-Id': id } });
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty('message');
  }
  expect((await route('items?projectId=abc')).status).toBe(400);
  expect((await route('items')).status).toBe(200);
});

it('validates the request before writing, reports invalid DOIs and handles empty results', async () => {
  const { create, route, sqlite } = setup();
  for (const extra of [
    { runId: 'x'.repeat(201) },
    { projectId: 'abc' },
    { dois: [] },
    { dois: Array(201).fill(DOI) },
    { required: ['10.1000/other'] },
    { dois: [42] },
  ]) {
    expect((await create([DOI], extra)).status).toBe(400);
  }
  expect((await route('requests', { method: 'POST', body: '{' })).status).toBe(400);
  expect(sqlite.prepare('SELECT count(*) AS n FROM fulltext_request').get()?.n).toBe(0);
  const response = await create(['bad']);
  expect(response.status).toBe(201);
  const body = await response.json();
  expect(body).toMatchObject({ items: [], invalid: ['bad'] });
  expect(await (await route('requests/' + body.requestId)).json()).toMatchObject({ readyShare: 0 });
  expect((await route('requests/missing')).status).toBe(404);
});

it('joins requests to one Hub-keyed task and resolves only published lab models across R2 pages', async () => {
  const { bucket, sqlite, create, route } = setup();
  const other = '10.1000/other';
  const seed = (key: string, doi: string) =>
    bucket.put(key, new ArrayBuffer(0), {
      customMetadata: { doi },
      httpMetadata: { contentType: 'application/json' },
    });
  await seed('paperlab/projects/other/published/project/model.json', other);
  await seed('paperlab/published/a/experiment-facts.json', other);
  await seed('paperlab/published/b/model.json', DOI.toUpperCase());
  const list = bucket.list.bind(bucket);
  bucket.list = (options) => list({ ...options, limit: 1 });
  const projectId = '00000000-0000-4000-8000-000000000001';
  const response = await create(['https://doi.org/' + DOI.toUpperCase(), DOI, other, 'bad'], {
    projectId,
    required: ['doi: ' + DOI],
  });
  expect(response.status).toBe(201);
  const first = await response.json();
  expect(first).toMatchObject({
    items: [
      { doi: DOI, doiKey: KEY, state: 'ready', paperId: 'b' },
      { doi: other, state: 'queued' },
    ],
    invalid: ['bad'],
  });
  const second = await (await create([other])).json();
  expect(second.items[0]).toEqual(first.items[1]);
  expect(sqlite.prepare('SELECT count(*) AS n FROM fulltext_task').get()?.n).toBe(2);
  expect(sqlite.prepare('SELECT required FROM fulltext_item WHERE doi_key = ?').get(KEY)?.required).toBe(1);
  expect(sqlite.prepare('SELECT * FROM fulltext_request WHERE id = ?').get(first.requestId)).toMatchObject({
    hub_project_id: projectId,
    requested_by: USER,
  });
  expect(await (await route('requests/' + first.requestId)).json()).toMatchObject({
    runId: 'run',
    createdAt: START.toISOString(),
    items: first.items,
    counts: { ready: 1, queued: 1 },
    readyShare: 0.5,
  });
});

it.each(['not_found', 'failed'])(
  'requeues %s only after 24 hours and clears previous attempt data',
  async (state) => {
    const { create, sqlite, deps, task } = setup();
    await create();
    sqlite
      .prepare("UPDATE fulltext_task SET state = ?, reason = 'old', sha256 = 'old', attempts = 3")
      .run(state);
    deps.now = () => new Date(+START + DAY);
    await create();
    expect(task()?.state).toBe(state);
    deps.now = () => new Date(+START + DAY + 1);
    await create();
    expect(task()).toMatchObject({ state: 'queued', reason: null, sha256: null, attempts: 0 });
  },
);

it('accepts 200 items atomically and paginates 100 filtered tasks with stable cursors', async () => {
  const { create, route } = setup();
  expect((await create(Array.from({ length: 200 }, (_, i) => '10.1000/' + i))).status).toBe(201);
  const page = async (query: string) => (await route('items?' + query)).json();
  const first = await page('state=queued');
  const last = await page('state=queued&cursor=' + first.nextCursor);
  expect(first.items).toHaveLength(100);
  expect(last.items).toHaveLength(100);
  expect(last.nextCursor).toBeNull();
  expect(new Set([...first.items, ...last.items].map((t) => t.doiKey)).size).toBe(200);
  expect((await page('state=ready')).items).toEqual([]);
  expect((await route('items?state=unknown')).status).toBe(400);
  expect((await route('items?cursor=bad')).status).toBe(400);
});

it('allows only admins to upload a bounded PDF and dispatches its content-addressed object', async () => {
  const { create, route, task, bucket, queue } = setup();
  const upload = (body: BodyInit, headers = {}, key = KEY) =>
    route('items/' + key + '/upload', {
      method: 'POST',
      body,
      headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/pdf', ...headers },
    });
  await create();
  expect((await upload('%PDF-test', { Authorization: 'Bearer lab' })).status).toBe(403);
  expect((await upload('%PDF-test', {}, 'a'.repeat(64))).status).toBe(404);
  expect((await upload('%PDF-test', { 'Content-Type': 'text/plain' })).status).toBe(415);
  expect((await upload('plain text')).status).toBe(400);
  expect((await upload('%PDF-test', { 'Content-Length': String(MAX_PDF_BYTES + 1) })).status).toBe(413);
  expect((await upload(new Uint8Array(MAX_PDF_BYTES + 1))).status).toBe(413);
  expect(queue.send).not.toHaveBeenCalled();
  const response = await upload('%PDF-test');
  expect(response.status).toBe(202);
  const { sha256, r2Key } = await response.json();
  expect(task()).toMatchObject({ state: 'analysing', source: 'upload', sha256 });
  expect(await new Response((await bucket.get(r2Key))?.body).text()).toBe('%PDF-test');
  expect(queue.send).toHaveBeenCalledWith({ doiKey: KEY, sha256, r2Key, source: 'upload' });
});
