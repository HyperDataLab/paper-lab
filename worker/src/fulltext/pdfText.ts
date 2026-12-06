import './uint8Hex';
// Registers PDF.js's in-process message handler. Workerd has no browser Worker constructor.
import 'pdfjs-dist/build/pdf.worker.min.mjs';
import { getDocument } from 'pdfjs-dist';
import { readPdfText } from '../../../src/shared/paper/pdfText';

export const extractWorkerPdf = (pdf: ArrayBuffer) =>
  readPdfText(pdf, (data) =>
    getDocument({
      data,
      useWorkerFetch: false,
      isOffscreenCanvasSupported: false,
      useSystemFonts: true,
    }),
  );
