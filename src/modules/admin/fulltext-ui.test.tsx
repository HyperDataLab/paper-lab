import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { Sidebar } from '@/app/Sidebar';
import type { FulltextItem, FulltextState } from '@/core/schemas/fulltext';
import { AuthContext, type AuthValue } from '@/shared/auth/authContext';
import { resetAdminCache } from '@/shared/auth/useAdmin';
import { getMe } from '@/shared/pdfStore/factRequests';
import { listFulltextItems, uploadFulltextPdf } from '@/shared/pdfStore/fulltext';
import FulltextPage from './FulltextPage';

vi.mock('@/shared/pdfStore/factRequests', () => ({ getMe: vi.fn() }));
vi.mock('@/shared/pdfStore/fulltext', () => ({ listFulltextItems: vi.fn(), uploadFulltextPdf: vi.fn() }));
const auth: AuthValue = {
  user: { uid: 'user', name: null, email: 'reader@hyperdatalab.org' },
  ready: true,
  error: '',
  signIn: async () => {},
  signOut: async () => {},
  getIdToken: async () => 'token',
};

function item(state: FulltextState, n: number): FulltextItem {
  return {
    doiKey: n.toString(16).padStart(64, '0'),
    doi: `10.1234/study-${n}`,
    state,
    updatedAt: '2026-12-01T00:00:00Z',
    source: state === 'ready' ? 'hub' : null,
    paperId: state === 'ready' ? 'published-paper' : null,
    reason: state === 'failed' ? 'too_short' : null,
    detail: state === 'failed' ? 'One section' : null,
  };
}
function open(admin = true) {
  vi.mocked(getMe).mockResolvedValue({ email: 'reader@hyperdatalab.org', admin });
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={['/admin/fulltext']}>
        <Sidebar />
        <FulltextPage />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}
afterEach(() => {
  vi.resetAllMocks();
  resetAdminCache();
});

it('renders the six labeled states, filters by state and pages with the worker cursor', async () => {
  const states: FulltextState[] = ['queued', 'downloading', 'analysing', 'ready', 'failed', 'not_found'];
  const labels = ['Đang chờ', 'Đang tải', 'Đang phân tích', 'Sẵn sàng', 'Lỗi', 'Không tìm thấy'];
  const items = states.map(item);
  const cursor = 'a'.repeat(64);
  vi.mocked(listFulltextItems)
    .mockResolvedValueOnce({ items, nextCursor: null })
    .mockResolvedValueOnce({ items: [item('failed', 4)], nextCursor: cursor })
    .mockResolvedValueOnce({ items: [item('failed', 6)], nextCursor: null })
    .mockResolvedValueOnce({ items, nextCursor: null });
  open();
  const table = within(await screen.findByRole('table'));
  for (const label of labels) expect(table.getByText(label)).toBeVisible();
  expect(table.getByRole('link', { name: '10.1234/study-3' })).toHaveAttribute(
    'href',
    'https://doi.org/10.1234/study-3',
  );
  expect(table.getByText('Paper Fetch Hub')).toBeVisible();
  expect(table.getByText('published-paper')).toBeVisible();
  expect(table.getByText(/too_short.*One section/u)).toBeVisible();
  expect(table.getAllByRole('button', { name: 'Tải PDF lên' })).toHaveLength(2);
  expect(screen.getByRole('link', { name: 'Full text' })).toHaveAttribute('href', '/admin/fulltext');
  fireEvent.click(screen.getByRole('button', { name: 'Lỗi' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Trang sau' }));
  expect(await screen.findByText('10.1234/study-6')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả' }));
  await screen.findByText('published-paper');
  expect(listFulltextItems).toHaveBeenCalledWith('token', 'failed', cursor);
  expect(listFulltextItems).toHaveBeenLastCalledWith('token', undefined, undefined);
  expect(screen.queryByRole('button', { name: 'Trang trước' })).toBeNull();
});

it('uploads the chosen PDF for the row and refreshes its state', async () => {
  const missing = item('not_found', 1);
  vi.mocked(listFulltextItems)
    .mockResolvedValueOnce({ items: [missing], nextCursor: null })
    .mockResolvedValueOnce({ items: [item('analysing', 1)], nextCursor: null });
  open();
  const input = await screen.findByLabelText(`Chọn PDF cho ${missing.doi}`);
  const picker = vi.spyOn(input, 'click');
  fireEvent.click(screen.getByRole('button', { name: 'Tải PDF lên' }));
  expect(picker).toHaveBeenCalledOnce();
  expect(input).toHaveAttribute('accept', 'application/pdf,.pdf');
  const file = new File(['%PDF-test'], 'paper.pdf', { type: 'application/pdf' });
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByRole('cell', { name: 'Đang phân tích' })).toBeVisible();
  expect(uploadFulltextPdf).toHaveBeenCalledWith('token', missing.doiKey, file);
  expect(listFulltextItems).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button', { name: 'Tải PDF lên' })).toBeNull();
});

it('shows a Vietnamese list error with technical details and retries', async () => {
  vi.mocked(listFulltextItems)
    .mockRejectedValueOnce(new Error('HTTP 503'))
    .mockResolvedValueOnce({ items: [], nextCursor: null });
  open();
  const alert = within(await screen.findByRole('alert'));
  expect(alert.getByText('Không tải được danh sách toàn văn.')).toBeVisible();
  fireEvent.click(alert.getByText('Chi tiết kỹ thuật'));
  expect(alert.getByText('HTTP 503')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  expect(await screen.findByText('Không có bài báo nào trong danh sách này')).toBeVisible();
});

it('hides the navigation entry and refuses the direct URL for a non-admin', async () => {
  open(false);
  expect(await screen.findByText('Chỉ quản trị viên PaperLab mới xem được trang này')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Full text' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Lọc theo trạng thái' })).toBeNull();
  expect(listFulltextItems).not.toHaveBeenCalled();
});
