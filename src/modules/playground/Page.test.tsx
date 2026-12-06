import { render, screen } from '@testing-library/react';
import { AuthContext, type AuthValue } from '@/shared/auth/authContext';
import { useAdmin } from '@/shared/auth/useAdmin';
import Page from './Page';

vi.mock('@/shared/auth/useAdmin');

const auth: AuthValue = {
  user: { uid: '1', email: 'a@lab.test', name: null },
  ready: true,
  error: '',
  signIn: vi.fn(),
  signOut: vi.fn(),
  getIdToken: vi.fn(),
};

function show(access: ReturnType<typeof useAdmin>, user = auth.user) {
  vi.mocked(useAdmin).mockReturnValue(access);
  render(
    <AuthContext.Provider value={{ ...auth, user }}>
      <Page />
    </AuthContext.Provider>,
  );
}

it('PG-07 prompts signed-out visitors to sign in with an admin account', () => {
  show({ admin: false, checking: false }, null);
  expect(screen.getByRole('heading', { name: 'Playground chỉ dành cho admin' })).toBeInTheDocument();
  expect(screen.getByText(/Đăng nhập bằng tài khoản lab có quyền admin/)).toBeInTheDocument();
});

it('blocks direct Playground access for non-admins', () => {
  show({ admin: false, checking: false });
  expect(screen.getByText(/Tài khoản hiện tại không có quyền admin/)).toBeInTheDocument();
  expect(screen.queryByText('Chưa có công cụ thử nghiệm.')).not.toBeInTheDocument();
});

it('waits for the admin check before showing the page content', () => {
  show({ admin: false, checking: true });
  expect(screen.getByRole('status')).toHaveTextContent('Đang xác minh quyền quản trị…');
  expect(screen.queryByRole('heading', { name: 'Playground chỉ dành cho admin' })).not.toBeInTheDocument();
  expect(screen.queryByText('Chưa có công cụ thử nghiệm.')).not.toBeInTheDocument();
});

it('shows the empty Playground to admins', () => {
  show({ admin: true, checking: false });
  expect(screen.getByRole('heading', { name: 'Playground' })).toBeInTheDocument();
  expect(screen.getByText('Chưa có công cụ thử nghiệm.')).toBeInTheDocument();
});
