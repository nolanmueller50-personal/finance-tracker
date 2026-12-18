import Papa from 'papaparse';
import { looksLikeOfx, parseOfx } from './ofx.js';

/**
 * Read an uploaded statement file.
 * Returns either { kind: 'ofx', transactions, accountHint }
 * or { kind: 'table', sheets: [{ name, rows }] } where rows are arrays of cells.
 */
export async function readStatementFile(file) {
  const name = file.name.toLowerCase();

  if (name.endsWith('.xls')) {
    throw new Error('Old-style .xls files cannot be read. Open it in Excel and "Save As" .xlsx or .csv, or download CSV from your bank.');
  }
  if (name.endsWith('.pdf')) {
    throw new Error('PDF statements are not supported yet. Most banks let you download transactions as CSV, Excel or OFX/QFX instead.');
  }

  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) {
    const { default: readExcelFile } = await import('read-excel-file/browser');
    const sheets = await readExcelFile(file);
    return { kind: 'table', sheets: sheets.map((s) => ({ name: s.sheet, rows: s.data })) };
  }

  const text = (await file.text()).replace(/^\uFEFF/, '');
  if (name.endsWith('.ofx') || name.endsWith('.qfx') || name.endsWith('.qbo') || looksLikeOfx(text)) {
    return { kind: 'ofx', ...parseOfx(text) };
  }
  return { kind: 'table', sheets: [{ name: file.name, rows: parseCsvText(text) }] };
}

export function parseCsvText(text) {
  const result = Papa.parse(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' });
  return result.data;
}
