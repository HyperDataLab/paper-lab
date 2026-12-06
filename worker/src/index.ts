import { getContainer } from '@cloudflare/containers';
import { createRemoteJWKSet, customFetch } from 'jose';
import { handle, type Bucket } from './app';
import { cachedSsoVerifier, dualVerifier, SECURETOKEN_JWKS, verifyFirebaseToken } from './auth';
import { GrobidStartingError } from './grobid-error';
import { collectOrphanBodies } from './data/gc';
import { configuredKg, type D1Database, type KgBindings } from './kg/bindings';
import { drainKgQueue } from './kg/ingest';
import { configuredPassages, type PassageVectorIndex } from './passages/bindings';
import { drainPassageQueue } from './passages/index';
import { drainFulltext } from './fulltext/drain';
import { consumeAnalysis, type AnalysisMessage, type AnalysisQueue } from './fulltext/analysis';
import type { FetchHub } from './fulltext/hub';
import { ingestPdf, type IngestEnv } from './fulltext/ingestPdf';

export { GrobidContainer } from './grobid';

interface Env extends KgBindings {
  BUCKET: Bucket;
  /** PaperLab's Firebase project; the fallback when ACCEPTED_PROJECT_IDS is unset. */
  FIREBASE_PROJECT_ID: string;
  /** Comma-separated Firebase projects whose ID tokens are accepted (lab scope only). */
  ACCEPTED_PROJECT_IDS?: string;
  SSO_BASE_URL: string;
  RESEARCH_HUB_API_URL?: string;
  RESEARCH_HUB: { fetch(request: Request): Promise<Response> };
  ALLOWED_DOMAIN: string;
  ALLOWED_ORIGINS: string;
  ADMIN_EMAILS: string;
  LLM_ALLOWED_HOSTS?: string;
  GROBID: Parameters<typeof getContainer>[0];
  /** Base URL of the topics worker that serves POST /nlp/parse; unset → POST /v1/measure skips passive and tense. */
  NLP_URL?: string;
  DATA?: D1Database;
  FULLTEXT_QUEUE?: AnalysisQueue;
  FETCH_HUB?: FetchHub;
  PASSAGE_VECTORS?: PassageVectorIndex;
  SCIATLAS_API_KEY?: string;
}

// A Worker's fetch goes through Cloudflare's cache, which keeps Google's key set for its ~7 h max-age; after a key
// rotation every newly signed token would fail. jose already caches the keys in the isolate.
const jwks = createRemoteJWKSet(new URL(SECURETOKEN_JWKS), {
  [customFetch]: (url, options) => fetch(url, { ...options, cache: 'no-store' }),
});

// One verifier per isolate, so the SSO userinfo cache outlives a single request.
let verifier: { key: string; verify: ReturnType<typeof dualVerifier> } | undefined;
function verifyToken(env: Env) {
  const projects = (env.ACCEPTED_PROJECT_IDS ?? env.FIREBASE_PROJECT_ID ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const key = JSON.stringify([projects, env.SSO_BASE_URL, env.ALLOWED_DOMAIN]);
  if (verifier?.key !== key) {
    const sso = cachedSsoVerifier({ ssoBaseUrl: env.SSO_BASE_URL, domain: env.ALLOWED_DOMAIN });
    verifier = {
      key,
      verify: dualVerifier({
        firebase: (token) => verifyFirebaseToken(token, jwks, projects, env.ALLOWED_DOMAIN),
        sso,
      }),
    };
  }
  return verifier.verify;
}

class ResearchHubApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function researchHubRequest(env: Env, path: string, init: RequestInit, token: string) {
  const baseUrl = env.RESEARCH_HUB_API_URL?.trim();
  if (!baseUrl) throw new Error('RESEARCH_HUB_API_URL is not configured');
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return env.RESEARCH_HUB.fetch(new Request(new URL(path, baseUrl), { ...init, headers }));
}

async function listOwnedProjects(env: Env, token: string) {
  const baseUrl = env.RESEARCH_HUB_API_URL?.trim();
  if (!baseUrl) throw new ResearchHubApiError(503, 'RESEARCH_HUB_API_URL is not configured');
  let response: Response;
  try {
    response = await researchHubRequest(env, '/api/projects', { method: 'GET' }, token);
  } catch (error) {
    throw new ResearchHubApiError(
      502,
      error instanceof Error ? `ResearchHub request failed: ${error.name}` : 'ResearchHub request failed',
    );
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const detail =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error.slice(0, 240)
        : null;
    const responseUrl = response.url ? new URL(response.url) : new URL('/api/projects', baseUrl);
    const contentType = response.headers.get('content-type')?.split(';')[0] ?? 'unknown content type';
    throw new ResearchHubApiError(
      response.status,
      `ResearchHub API responded with HTTP ${response.status} from ${responseUrl.host}${responseUrl.pathname} (${contentType})${detail ? `: ${detail}` : ''}`,
    );
  }
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== 'object' || !('items' in result) || !Array.isArray(result.items))
    throw new ResearchHubApiError(502, 'ResearchHub returned an invalid project list');
  return result.items.flatMap((item) => {
    if (!item || typeof item !== 'object' || !('id' in item) || !('name' in item)) return [];
    if (
      typeof item.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(item.id) ||
      typeof item.name !== 'string' ||
      !item.name.trim()
    )
      return [];
    return [{ id: item.id, name: item.name.trim() }];
  });
}

async function createOwnedProject(env: Env, input: { name: string; description: string }, token: string) {
  const baseUrl = env.RESEARCH_HUB_API_URL?.trim();
  if (!baseUrl) throw new ResearchHubApiError(503, 'RESEARCH_HUB_API_URL is not configured');
  let response: Response;
  try {
    response = await researchHubRequest(
      env,
      '/api/projects',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
      token,
    );
  } catch (error) {
    throw new ResearchHubApiError(
      502,
      error instanceof Error ? `ResearchHub request failed: ${error.name}` : 'ResearchHub request failed',
    );
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const detail =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error.slice(0, 200)
        : null;
    throw new ResearchHubApiError(
      response.status,
      detail || `ResearchHub project creation failed with HTTP ${response.status}`,
    );
  }
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== 'object' || !('project' in result))
    throw new ResearchHubApiError(502, 'ResearchHub returned an invalid project');
  const project = result.project;
  if (
    !project ||
    typeof project !== 'object' ||
    !('id' in project) ||
    typeof project.id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(project.id) ||
    !('name' in project) ||
    typeof project.name !== 'string' ||
    !project.name.trim()
  )
    throw new ResearchHubApiError(502, 'ResearchHub returned an invalid project');
  return { id: project.id, name: project.name.trim() };
}

async function getOwnedProject(env: Env, projectId: string, token: string) {
  const projects = await listOwnedProjects(env, token);
  const project = projects.find((item) => item.id.toLowerCase() === projectId.toLowerCase());
  return project ?? null;
}

async function uploadResearchHubFile(
  env: Env,
  projectId: string,
  token: string,
  fileName: string,
  body: ArrayBuffer,
) {
  let response: Response;
  try {
    response = await researchHubRequest(
      env,
      '/api/files',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Length': String(body.byteLength),
          'X-File-Name': encodeURIComponent(fileName),
          'X-Project-Id': projectId,
        },
        body,
      },
      token,
    );
  } catch (error) {
    throw new ResearchHubApiError(
      502,
      error instanceof Error ? `ResearchHub upload failed: ${error.name}` : 'ResearchHub upload failed',
    );
  }
  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new ResearchHubApiError(
      response.status,
      bodyText.slice(0, 240) || 'ResearchHub file upload failed',
    );
  }
  const value: unknown = await response.json().catch(() => null);
  const fileId =
    value &&
    typeof value === 'object' &&
    'item' in value &&
    value.item &&
    typeof value.item === 'object' &&
    'id' in value.item &&
    typeof value.item.id === 'string'
      ? value.item.id
      : null;
  if (!fileId) throw new ResearchHubApiError(502, 'ResearchHub returned an invalid file response');
  return fileId;
}

function downloadResearchHubFile(env: Env, projectId: string, fileId: string, token: string) {
  const path = `/api/files/${encodeURIComponent(fileId)}?projectId=${encodeURIComponent(projectId)}`;
  return researchHubRequest(env, path, { method: 'GET' }, token);
}

function listResearchHubFiles(env: Env, projectId: string, cursor: string | null, token: string) {
  const query = new URLSearchParams({ projectId });
  if (cursor) query.set('cursor', cursor);
  return researchHubRequest(env, `/api/files?${query.toString()}`, { method: 'GET' }, token);
}

function nlpParse(env: Env) {
  const base = (env.NLP_URL ?? '').trim().replace(/\/+$/u, '');
  if (!base) return undefined;
  return (sentences: { key: string; text: string }[], token: string) =>
    fetch(`${base}/nlp/parse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sentences }),
    });
}

async function processPdf(binding: Env['GROBID'], pdf: ArrayBuffer): Promise<Response> {
  const container = getContainer(binding);
  const deadline = Date.now() + 120_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => {
        while (Date.now() < deadline) {
          try {
            const response = await container.fetch('http://container/api/isalive');
            if (response.ok) return;
          } catch {
            // Startup can refuse connections until GROBID has loaded its models.
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        throw new GrobidStartingError();
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new GrobidStartingError()), 120_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  const form = new FormData();
  form.append('input', new Blob([pdf], { type: 'application/pdf' }), 'paper.pdf');
  form.append('consolidateHeader', '0');
  form.append('consolidateCitations', '0');
  form.append('segmentSentences', '1');
  for (const value of ['s', 'ref', 'biblStruct', 'head', 'p']) form.append('teiCoordinates', value);
  return container.fetch('http://container/api/processFulltextDocument', { method: 'POST', body: form });
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(
      {
        verifyToken: verifyToken(env),
        getOwnedProject: (projectId, token) => getOwnedProject(env, projectId, token),
        listOwnedProjects: (token) => listOwnedProjects(env, token),
        createOwnedProject: (input, token) => createOwnedProject(env, input, token),
        uploadProjectFile: (projectId, token, fileName, body) =>
          uploadResearchHubFile(env, projectId, token, fileName, body),
        downloadProjectFile: (projectId, fileId, token) =>
          downloadResearchHubFile(env, projectId, fileId, token),
        listProjectFiles: (projectId, cursor, token) => listResearchHubFiles(env, projectId, cursor, token),
        bucket: env.BUCKET,
        allowedOrigins: env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()),
        adminEmails: (env.ADMIN_EMAILS ?? '').split(',').map((email) => email.trim().toLowerCase()),
        now: () => new Date(),
        grobid: (pdf) => processPdf(env.GROBID, pdf),
        nlpParse: nlpParse(env),
        llmAllowedHosts: (env.LLM_ALLOWED_HOSTS ?? '')
          .split(',')
          .map((host) => host.trim().toLowerCase())
          .filter(Boolean),
        llmFetch: fetch,
        sciatlasKey: env.SCIATLAS_API_KEY,
        kg: env,
        data: env.DATA,
        fulltextQueue: env.FULLTEXT_QUEUE,
        passageVectors: env.PASSAGE_VECTORS,
      },
      request,
    );
  },
  async queue(
    batch: { messages: readonly AnalysisMessage[] },
    env: Pick<Env, 'DATA' | 'BUCKET' | 'GROBID'>,
  ): Promise<void> {
    if (!env.DATA) throw new Error('Analysis requires the DATA binding');
    const ingestEnv: IngestEnv = {
      bucket: env.BUCKET,
      data: env.DATA,
      grobid: (pdf) => processPdf(env.GROBID, pdf),
      now: () => new Date(),
    };
    for (const message of batch.messages)
      await consumeAnalysis(env.DATA, message, (input) => ingestPdf(ingestEnv, input), ingestEnv.now);
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    const kg = configuredKg(env);
    if (kg) {
      // The lab's own queue (unprefixed ids) first, then each project's `@rh/<projectId>/` queue (ADR 0008).
      await drainKgQueue(kg, { now: () => new Date() });
      const [rows] = await kg.db.batch<{ projectId: string }>([
        kg.db.prepare(`SELECT DISTINCT substr(id, 5, instr(substr(id, 5), '/') - 1) AS projectId
          FROM ingest_queue WHERE id LIKE '@rh/%'`),
      ]);
      for (const { projectId } of rows?.results ?? [])
        await drainKgQueue(kg, { now: () => new Date(), projectId });
    }
    const passages = configuredPassages({
      db: env.DATA,
      bucket: env.BUCKET,
      vectors: env.PASSAGE_VECTORS,
      ai: env.AI,
    });
    try {
      if (passages) await drainPassageQueue(passages, { now: () => new Date() });
    } catch (error) {
      // A missing migration or a D1 outage must not stop the orphan-body collector below.
      console.error('Passage indexing failed', error instanceof Error ? error.name : 'unknown');
    }
    try {
      await drainFulltext(env, new Date());
    } catch (error) {
      console.error('Full-text sync failed', error instanceof Error ? error.name : 'unknown');
    }
    if (env.DATA) await collectOrphanBodies(env.DATA, env.BUCKET, new Date());
  },
};
