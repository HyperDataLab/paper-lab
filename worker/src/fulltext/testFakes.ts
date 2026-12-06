import { vi } from 'vitest';
import { handle, type Deps } from '../app';
import { memoryBucket } from '../data/testBucket';
import { testDb } from '../kg/testDb';
import type { AnalysisInput } from './analysis';
import type { FetchHub } from './hub';

export const START = new Date('2026-12-01T00:00:00Z');
export const DOI = '10.1109/tpami.2020.1234567';
export const KEY = 'df2cc0106459f21adf3251724ed4579ffb8611a183a6db0a3b2511dfbaeb9daf';
export const USER = 'engine@hyperdatalab.org';
export function setup() {
  const { db, sqlite } = testDb('migrations-data');
  const { bucket } = memoryBucket();
  const queue = { send: vi.fn(async (_input: AnalysisInput) => {}) };
  const externalFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
  const env = {
    DATA: db,
    BUCKET: bucket,
    FULLTEXT_QUEUE: queue,
    externalFetch,
    FETCH_HUB: undefined as FetchHub | undefined,
  };
  const deps: Deps = {
    data: db,
    bucket,
    fulltextQueue: queue,
    allowedOrigins: [],
    adminEmails: ['admin@hyperdatalab.org'],
    now: () => START,
    verifyToken: async (token) => ({
      uid: token,
      email: token === 'admin' ? 'admin@hyperdatalab.org' : USER,
      kind: 'firebase',
    }),
  };
  const route = (path: string, init: RequestInit = {}) =>
    handle(
      deps,
      new Request('https://worker.test/v1/fulltext/' + path, {
        ...init,
        headers: { Authorization: 'Bearer lab', ...init.headers },
      }),
    );
  const create = (dois = [DOI], extra = {}) =>
    route('requests', { method: 'POST', body: JSON.stringify({ runId: 'run', dois, ...extra }) });
  const task = (key = KEY) => sqlite.prepare('SELECT * FROM fulltext_task WHERE doi_key = ?').get(key);
  return { db, sqlite, bucket, queue, externalFetch, env, deps, route, create, task };
}
