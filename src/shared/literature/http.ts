import { z } from 'zod';
import { needsOpenAlexKey, openAlexRequestUrl } from '@/shared/scholar/openAlexRequest';
import type { ScholarSettings } from '@/shared/scholar/settings';
import { LiteratureError } from './errors';

export interface Dependencies {
  fetch: typeof fetch;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const defaults: Dependencies = {
  fetch: (...args) => fetch(...args),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const abort = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', abort, { once: true });
    }),
};

export function parseInput<S extends z.ZodType>(schema: S, input: z.input<S>): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new LiteratureError(400, 'invalid_input', result.error.message);
  return result.data;
}

export function createRequest(
  { email, openAlexKey }: ScholarSettings,
  { fetch: doFetch, sleep }: Dependencies = defaults,
) {
  return async function request<S extends z.ZodType>(
    url: URL,
    schema: S,
    signal?: AbortSignal,
  ): Promise<z.output<S>> {
    const requestUrl = openAlexRequestUrl(url, openAlexKey);
    if (email?.trim()) requestUrl.searchParams.set('mailto', email.trim());
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      let response: Response;
      try {
        response = await doFetch(requestUrl.href, { signal });
      } catch {
        signal?.throwIfAborted();
        throw new LiteratureError(0, 'network', `Cannot reach ${url.host}`);
      }
      if (response.ok) {
        try {
          return schema.parse(await response.json());
        } catch (error) {
          signal?.throwIfAborted();
          throw new LiteratureError(
            response.status,
            'failed',
            `Invalid response from ${url.host}: ${error instanceof Error ? error.message : 'invalid JSON'}`,
          );
        }
      }
      const status = response.status;
      const retry = response.headers.get('Retry-After')?.trim();
      const seconds = retry && /^\d+(?:\.\d+)?$/u.test(retry) ? Number(retry) : null;
      if (attempt < 3 && (status === 429 || status >= 500)) {
        await sleep(seconds === null ? 250 * attempt : seconds * 1000, signal);
        continue;
      }
      const code =
        status === 429
          ? 'rate_limited'
          : status >= 500
            ? 'upstream'
            : status === 400
              ? 'invalid_input'
              : 'failed';
      throw new LiteratureError(
        status,
        code,
        `${url.host} returned HTTP ${status}`,
        seconds,
        needsOpenAlexKey(requestUrl, status),
      );
    }
  };
}
export type RequestJson = ReturnType<typeof createRequest>;
