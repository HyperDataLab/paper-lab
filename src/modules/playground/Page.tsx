import { LockKeyhole } from 'lucide-react';
import { useAuth } from '@/shared/auth/authContext';
import { useAdmin } from '@/shared/auth/useAdmin';
import { ActivityStatus } from '@/shared/ui/ActivityStatus';
import { Card } from '@/shared/ui/Card';
import { PageHeader } from '@/shared/ui/PageHeader';
import styles from './page.module.css';

export default function Page() {
  const { user } = useAuth();
  const { admin, checking } = useAdmin();

  return (
    <div className={styles.page}>
      <PageHeader title="Playground" lead={admin ? 'Chưa có công cụ thử nghiệm.' : undefined} />
      {checking ? (
        <Card className={styles.accessState}>
          <ActivityStatus label="Đang xác minh quyền quản trị…" />
        </Card>
      ) : (
        !admin && (
          <Card className={styles.accessState}>
            <LockKeyhole size={22} aria-hidden="true" />
            <div>
              <h2>Playground chỉ dành cho admin</h2>
              <p>
                {user
                  ? 'Tài khoản hiện tại không có quyền admin. Quyền này được xác nhận bởi máy chủ lab.'
                  : 'Đăng nhập bằng tài khoản lab có quyền admin để truy cập Playground.'}
              </p>
            </div>
          </Card>
        )
      )}
    </div>
  );
}
