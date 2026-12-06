import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
import { readPdfText } from './pdfText';

export { itemsToLines, removeRunningHeaders, type TextItemLike, type PdfLine, type PdfPage } from './pdfText';

export function extractPdfText(data: ArrayBuffer, onProgress?: (done: number, total: number) => void) {
  return readPdfText(
    data,
    (bytes) => {
      if (!GlobalWorkerOptions.workerPort) GlobalWorkerOptions.workerPort = new PdfWorker();
      return getDocument({ data: bytes });
    },
    onProgress,
  );
}
