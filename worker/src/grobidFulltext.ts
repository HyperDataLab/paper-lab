import type { Deps } from './deps';
import { GrobidStartingError } from './grobid-error';

export const GROBID_CACHE_TAG = 'grobid-0.9.0-crf';

export async function sha256Hex(data: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class GrobidFailure extends Error {
  constructor(
    message: string,
    readonly upstreamStatus?: number,
  ) {
    super(message);
  }

  get retryable() {
    return this.upstreamStatus === undefined || [408, 429, 502, 503, 504].includes(this.upstreamStatus);
  }
}

/** Both PDF entry points use the same versioned TEI object and container request. */
export async function grobidFulltext(env: Pick<Deps, 'bucket' | 'grobid'>, sha: string, pdf: ArrayBuffer) {
  const key = `paperlab/tei/${sha}-${GROBID_CACHE_TAG}.xml`;
  const cached = await env.bucket.get(key);
  if (cached) return { body: cached.body, cache: 'hit' };
  let response: Response;
  try {
    if (!env.grobid) throw new Error('GROBID unavailable');
    response = await env.grobid(pdf);
  } catch (error) {
    if (error instanceof GrobidStartingError) throw error;
    throw new GrobidFailure('grobid unavailable');
  }
  if (response.status !== 200) throw new GrobidFailure('grobid error', response.status);
  let body: ArrayBuffer;
  try {
    body = await response.arrayBuffer();
  } catch {
    throw new GrobidFailure('grobid response interrupted');
  }
  await env.bucket.put(key, body, { httpMetadata: { contentType: 'application/xml' }, customMetadata: {} });
  return { body, cache: 'miss' };
}
