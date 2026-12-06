import type { ReactNode } from 'react';
import { useAdmin } from '@/shared/auth/useAdmin';
import { PageHeader } from '@/shared/ui/PageHeader';
import { Empty, Loading } from '@/shared/ui/StateNote';

export function AdminGate({ title, children }: { title: string; children: ReactNode }) {
  const { admin, checking } = useAdmin();
  if (checking) return <Loading label="Đang kiểm tra quyền quản trị…" />;
  if (admin) return children;
  return (
    <>
      <PageHeader title={title} />
      <Empty
        title="Chỉ quản trị viên PaperLab mới xem được trang này"
        hint="Máy chủ lab xác nhận quyền quản trị theo tài khoản lab đang đăng nhập."
      />
    </>
  );
}
