import { useEffect, useState } from 'react';
import type { FulltextState } from '@/core/schemas/fulltext';
import { useAuth } from '@/shared/auth/authContext';
import { listFulltextItems } from '@/shared/pdfStore/fulltext';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Empty, Loading } from '@/shared/ui/StateNote';
import { FulltextErrorNote } from './FulltextErrorNote';
import { FulltextUpload } from './FulltextUpload';
import { fulltextStates } from './fulltextStates';
import styles from './admin.module.css';

const sources = { r2: 'R2', openalex: 'OpenAlex', hub: 'Paper Fetch Hub', upload: 'Tải lên' };
const updated = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
type Page = Awaited<ReturnType<typeof listFulltextItems>>;

export function FulltextList({ state }: { state?: FulltextState }) {
  const { getIdToken } = useAuth();
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const nextCursor = page?.nextCursor;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let current = true;
    getIdToken()
      .then((token) => listFulltextItems(token, state, cursor))
      .then(
        (result) => {
          if (current) setPage(result);
        },
        (cause: unknown) => {
          if (current) setError(cause instanceof Error ? cause.message : String(cause));
        },
      );
    return () => {
      current = false;
    };
  }, [getIdToken, state, cursor, revision]);

  function reload() {
    setPage(null);
    setError('');
    setRevision((value) => value + 1);
  }

  function changePage(history: string[]) {
    setPage(null);
    setError('');
    setNotice('');
    setCursors(history);
  }

  return (
    <>
      {notice && <p role="status">{notice}</p>}
      {error ? (
        <>
          <FulltextErrorNote message="Không tải được danh sách toàn văn." detail={error} />
          <Button onClick={reload}>Thử lại</Button>
        </>
      ) : !page ? (
        <Loading label="Đang tải danh sách toàn văn…" />
      ) : !page.items.length ? (
        <Empty title="Không có bài báo nào trong danh sách này" />
      ) : (
        <DataTable aria-label="Trạng thái toàn văn" className={styles.fulltext}>
          <thead>
            <tr>
              <th scope="col">DOI</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Nguồn</th>
              <th scope="col">Lý do / chi tiết</th>
              <th scope="col">Cập nhật</th>
              <th scope="col">Mã bài báo</th>
              <th scope="col">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((item) => {
              const { label, icon: Icon } = fulltextStates[item.state];
              const path = item.doi.split('/').map(encodeURIComponent).join('/');
              return (
                <tr key={item.doiKey}>
                  <th scope="row">
                    <a href={`https://doi.org/${path}`}>{item.doi}</a>
                  </th>
                  <td>
                    <Badge icon={<Icon size={14} aria-hidden="true" />}>{label}</Badge>
                  </td>
                  <td>{item.source ? sources[item.source] : '—'}</td>
                  <td>{[item.reason, item.detail].filter(Boolean).join(' · ') || '—'}</td>
                  <td>
                    <time dateTime={item.updatedAt}>{updated.format(new Date(item.updatedAt))}</time>
                  </td>
                  <td>{item.state === 'ready' && item.paperId ? <code>{item.paperId}</code> : '—'}</td>
                  <td>
                    {(item.state === 'failed' || item.state === 'not_found') && (
                      <FulltextUpload
                        doiKey={item.doiKey}
                        doi={item.doi}
                        onUploaded={() => {
                          setNotice(`Đã gửi PDF của ${item.doi} để phân tích.`);
                          reload();
                        }}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
      {(cursor || nextCursor) && (
        <div className={styles.actions} role="group" aria-label="Phân trang">
          {cursor && <Button onClick={() => changePage(cursors.slice(0, -1))}>Trang trước</Button>}
          {nextCursor && <Button onClick={() => changePage([...cursors, nextCursor])}>Trang sau</Button>}
        </div>
      )}
    </>
  );
}
