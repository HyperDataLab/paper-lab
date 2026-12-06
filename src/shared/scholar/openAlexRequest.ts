const OPENALEX_ORIGIN = 'https://api.openalex.org';

/** Add the credential to a transport-only copy so corpus history can retain the original URL. */
export function openAlexRequestUrl(input: string | URL, key?: string | null) {
  const url = new URL(input);
  if (url.origin === OPENALEX_ORIGIN && key?.trim()) url.searchParams.set('api_key', key.trim());
  return url;
}

export function needsOpenAlexKey(url: URL, status: number) {
  return (
    url.origin === OPENALEX_ORIGIN && !url.searchParams.has('api_key') && [401, 403, 429].includes(status)
  );
}

export const OPENALEX_KEY_HINT = 'Thêm khoá API OpenAlex trong Cài đặt → Tra cứu bài báo.';
