import { itemsToLines } from './pdfText.js';

/** The text of a PDF, as lines top to bottom, page after page. Loaded only when a PDF is chosen. */
export async function readPdfLines(file) {
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    if (e?.name === 'PasswordException') throw new Error('This PDF is password-protected. Open it, print or save it without a password, and try again.', { cause: e });
    throw new Error(`This PDF could not be read (${e?.message || e}).`, { cause: e });
  }
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items = content.items
      .filter((i) => typeof i.str === 'string' && i.str.trim())
      .map((i) => ({ text: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || i.height || 10 }));
    lines.push(...itemsToLines(items));
    page.cleanup();
  }
  await task.destroy();
  return lines;
}
