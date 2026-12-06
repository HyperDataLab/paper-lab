import { afterEach, expect, it, vi } from 'vitest';
import { listFulltextItems, uploadFulltextPdf } from './fulltext';

const key = 'a'.repeat(64);
const accepted = { doiKey: key, sha256: key, r2Key: `paperlab/pdfs/${key}.pdf` };
afterEach(() => vi.unstubAllGlobals());

it('lists by state and cursor and uploads raw PDF bytes using lab scope', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ items: [], nextCursor: key }))
    .mockResolvedValueOnce(Response.json(accepted, { status: 202 }));
  vi.stubGlobal('fetch', send);
  expect(await listFulltextItems('token', 'failed', key)).toEqual({ items: [], nextCursor: key });
  const file = new File(['%PDF-test'], 'study.pdf', { type: 'application/pdf' });
  expect(await uploadFulltextPdf('token', key, file)).toEqual(accepted);
  expect(send.mock.calls).toEqual([
    [
      expect.stringMatching(new RegExp(`/v1/fulltext/items\\?state=failed&cursor=${key}$`, 'u')),
      { headers: { Authorization: 'Bearer token' } },
    ],
    [
      expect.stringMatching(new RegExp(`/v1/fulltext/items/${key}/upload$`, 'u')),
      {
        method: 'POST',
        headers: { Authorization: 'Bearer token', 'Content-Type': 'application/pdf' },
        body: file,
      },
    ],
  ]);
});

it('rejects other file types and PDFs over 25 MiB before sending', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  await expect(
    uploadFulltextPdf('token', key, new File(['test'], 'study.txt', { type: 'text/plain' })),
  ).rejects.toThrow('PDF');
  const file = new File([], 'study.pdf', { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: 25 * 1024 * 1024 + 1 });
  await expect(uploadFulltextPdf('token', key, file)).rejects.toThrow('25 MB');
  expect(send).not.toHaveBeenCalled();
});

it('rejects malformed list and upload responses', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [{}], nextCursor: null })),
  );
  await expect(listFulltextItems('token')).rejects.toThrow();
  await expect(uploadFulltextPdf('token', key, new File([], 'study.pdf'))).rejects.toThrow();
});
