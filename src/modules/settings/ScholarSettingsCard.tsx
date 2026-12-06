import { useState } from 'react';
import {
  getOpenAlexKey,
  getScholarEmail,
  saveOpenAlexKey,
  saveScholarEmail,
} from '@/shared/scholar/settings';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { TextField } from '@/shared/ui/TextField';
import styles from './page.module.css';

export function ScholarSettingsCard() {
  const [scholarEmail, setScholarEmail] = useState(() => getScholarEmail() ?? '');
  const [scholarMessage, setScholarMessage] = useState('');
  const [openAlexKey, setOpenAlexKey] = useState(() => getOpenAlexKey() ?? '');
  const [keyMessage, setKeyMessage] = useState('');
  return (
    <Card>
      <div className={styles.section}>
        <header>
          <h2>Tra cứu bài báo</h2>
          <p>
            Email được lưu trên trình duyệt này. Nếu nhập email, PaperLab sẽ gửi địa chỉ này tới Unpaywall khi
            tìm bản mở và tới OpenAlex hoặc Crossref khi dùng các công cụ tra cứu nghiên cứu. Nếu để trống,
            bạn vẫn có thể tra cứu qua OpenAlex, Crossref và Europe PMC.
          </p>
        </header>
        <div className={styles.fields}>
          <TextField
            label="Email tra cứu bài báo"
            type="email"
            value={scholarEmail}
            onChange={(event) => setScholarEmail(event.target.value)}
          />
          <div className={styles.start}>
            <Button
              onClick={() =>
                setScholarMessage(saveScholarEmail(scholarEmail) ? 'Đã lưu email.' : 'Email chưa hợp lệ.')
              }
            >
              Lưu email
            </Button>
          </div>
          {scholarMessage && <p role="status">{scholarMessage}</p>}
          <TextField
            label="Khoá API OpenAlex"
            type="password"
            autoComplete="off"
            value={openAlexKey}
            onChange={(event) => setOpenAlexKey(event.target.value)}
            hint="Khoá chỉ lưu trong trình duyệt này và chỉ gửi tới api.openalex.org."
          />
          <p className={styles.hint}>
            Lấy khoá miễn phí tại{' '}
            <a href="https://openalex.org/settings/api" target="_blank" rel="noreferrer">
              openalex.org/settings/api
            </a>
            . Khi chưa có khoá, OpenAlex giới hạn số lượt tra cứu ở mức rất thấp.
          </p>
          <div className={styles.start}>
            <Button
              onClick={() => {
                if (saveOpenAlexKey(openAlexKey)) {
                  setOpenAlexKey(openAlexKey.trim());
                  setKeyMessage(openAlexKey.trim() ? 'Đã lưu khoá OpenAlex.' : 'Đã xoá khoá OpenAlex.');
                } else {
                  setKeyMessage('Không thể lưu khoá. Khoá có tối đa 128 ký tự và không chứa khoảng trắng.');
                }
              }}
            >
              Lưu khoá OpenAlex
            </Button>
          </div>
          {keyMessage && <p role="status">{keyMessage}</p>}
        </div>
      </div>
    </Card>
  );
}
