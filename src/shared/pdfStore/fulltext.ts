import { FulltextPageSchema, FulltextUploadSchema, type FulltextState } from '@/core/schemas/fulltext';
import { guardPaperSize } from '@/shared/paper/sizeGuard';
import { PDF_WORKER_URL } from './index';

const itemsUrl = `${PDF_WORKER_URL}/v1/fulltext/items`;

export class FulltextError extends Error {}

// These routes use lab scope even when the SPA has a selected ResearchHub project.
async function send(url: string, token: string | null, init?: RequestInit) {
  if (!token) throw new FulltextError('Phiên đăng nhập đã hết hạn.');
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...init?.headers },
  });
  if (!response.ok)
    throw new FulltextError(`HTTP ${response.status} ${(await response.text()).slice(0, 300)}`.trim());
  return response.json() as Promise<unknown>;
}

export async function listFulltextItems(token: string | null, state?: FulltextState, cursor?: string) {
  const query = new URLSearchParams();
  if (state) query.set('state', state);
  if (cursor) query.set('cursor', cursor);
  return FulltextPageSchema.parse(await send(query.size ? `${itemsUrl}?${query}` : itemsUrl, token));
}

export async function uploadFulltextPdf(token: string | null, doiKey: string, file: File) {
  guardPaperSize(file.size);
  if (file.type !== 'application/pdf' && (file.type || !/\.pdf$/iu.test(file.name)))
    throw new FulltextError('Vui lòng chọn tệp PDF.');
  return FulltextUploadSchema.parse(
    await send(`${itemsUrl}/${encodeURIComponent(doiKey)}/upload`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf' },
      body: file,
    }),
  );
}
