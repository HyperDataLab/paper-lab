import { useRef, useState } from 'react';
import { useAuth } from '@/shared/auth/authContext';
import { uploadFulltextPdf } from '@/shared/pdfStore/fulltext';
import { Button } from '@/shared/ui/Button';
import { FulltextErrorNote } from './FulltextErrorNote';

export function FulltextUpload({
  doiKey,
  doi,
  onUploaded,
}: {
  doiKey: string;
  doi: string;
  onUploaded: () => void;
}) {
  const { getIdToken } = useAuth();
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function upload(file: File) {
    setBusy(true);
    setError('');
    try {
      await uploadFulltextPdf(await getIdToken(), doiKey, file);
      onUploaded();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        disabled={busy}
        title="Chọn tệp PDF tối đa 25 MB"
        onClick={() => picker.current?.click()}
      >
        {busy ? 'Đang tải PDF lên…' : 'Tải PDF lên'}
      </Button>
      <input
        hidden
        ref={picker}
        type="file"
        accept="application/pdf,.pdf"
        aria-label={`Chọn PDF cho ${doi}`}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void upload(file);
        }}
      />
      {error && <FulltextErrorNote message="Không tải được PDF lên." detail={error} />}
    </>
  );
}
