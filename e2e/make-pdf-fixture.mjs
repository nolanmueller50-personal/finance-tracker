// Makes e2e/fixtures/bank-statement.pdf: a made-up checking statement laid out like a
// typical bank PDF (separate withdrawal / deposit columns and a running balance).
//   node e2e/make-pdf-fixture.mjs
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const rows = [
  ['11/17', 'ACME CORP PAYROLL PPD ID: 9911223344', '', '2,450.00'],
  ['11/18', 'TARGET 00012345 SPRINGFIELD IL', '54.21', ''],
  ['11/20', 'SPECTRUM 855-707-7328 MO', '79.99', ''],
  ['11/25', 'Online Transfer to SAV ...8812', '300.00', ''],
  ['11/28', 'STARBUCKS STORE 08842 SPRINGFIELD IL', '6.45', ''],
  ['11/30', 'KROGER #0412 SPRINGFIELD IL', '112.40', ''],
  ['12/01', 'ACME CORP PAYROLL PPD ID: 9911223344', '', '2,450.00'],
  ['12/03', 'AEP OHIO UTILITY PAYMENT PPD ID: 445', '94.17', ''],
  ['12/05', 'CHECK 1043', '1,200.00', ''],
  ['12/08', 'CHIPOTLE 1123 SPRINGFIELD IL', '13.85', ''],
  ['12/12', 'NETFLIX.COM 866-579-7172 CA', '15.49', ''],
  ['12/14', 'KROGER #0412 SPRINGFIELD IL', '86.19', ''],
];
let balance = 1250;
const body = rows.map(([d, desc, out, inn]) => {
  balance += (inn ? Number(inn.replace(/,/g, '')) : 0) - (out ? Number(out.replace(/,/g, '')) : 0);
  const b = balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `<tr><td>${d}</td><td>${desc}</td><td class="n">${out}</td><td class="n">${inn}</td><td class="n">${b}</td></tr>`;
}).join('');

const html = `<!doctype html><html><head><style>
body { font: 11px Helvetica, Arial, sans-serif; margin: 40px; }
h1 { font-size: 16px; } table { width: 100%; border-collapse: collapse; margin-top: 12px; }
td, th { padding: 4px 6px; border-bottom: 1px solid #ccc; text-align: left; } .n { text-align: right; }
</style></head><body>
<h1>Springfield Community Bank</h1>
<p>Example Customer · Everyday Checking ...4821</p>
<p>Statement Period: 11/15/2026 through 12/14/2026</p>
<h2>Account summary</h2>
<p>Beginning Balance $1,250.00</p>
<h2>Transaction detail</h2>
<table><thead><tr><th>Date</th><th>Description</th><th class="n">Withdrawals</th><th class="n">Deposits</th><th class="n">Balance</th></tr></thead>
<tbody>${body}</tbody></table>
<p>Ending Balance $${balance.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
<p>Questions? Call 1-800-555-0100. Page 1 of 1</p>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);
await page.pdf({ path: path.join(root, 'e2e', 'fixtures', 'bank-statement.pdf'), format: 'Letter' });
await browser.close();
console.log('wrote e2e/fixtures/bank-statement.pdf, ending balance', balance.toFixed(2));
