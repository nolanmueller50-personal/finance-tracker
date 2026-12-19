// Helpers for the browser scenario tests. These drive the real app against the real
// Supabase project using a throwaway test login given in E2E_EMAIL / E2E_PASSWORD.
// Never point them at a real person's login: resetTestUser() deletes everything.

import fs from 'node:fs';
import path from 'node:path';
import { chromium, devices } from 'playwright';
import { createClient } from '@supabase/supabase-js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const env = Object.fromEntries(
  fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => l.split(/=(.*)/s).slice(0, 2)),
);
export const BASE = process.env.E2E_URL || 'http://localhost:4173/finance-tracker/';
export const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
export const SHOTS = process.env.E2E_SHOTS || path.join(root, 'e2e', 'screenshots');
export const fixture = (name) => path.join(root, 'e2e', 'fixtures', name);

if (!EMAIL || !PASSWORD) throw new Error('Set E2E_EMAIL and E2E_PASSWORD to a throwaway test login.');
if (!/test|example/i.test(EMAIL)) throw new Error('E2E_EMAIL must be a test login (contain "test" or "example"); resetTestUser deletes all its data.');

/** Delete every row the test login owns, so a scenario starts like a brand-new user. */
export async function resetTestUser() {
  const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  if (error) throw error;
  const uid = data.user.id;
  for (const t of ['net_worth_snapshots', 'budget_items', 'import_profiles', 'category_rules', 'accounts', 'categories', 'settings']) {
    const r = await sb.from(t).delete().eq('user_id', uid);
    if (r.error) throw new Error(`${t}: ${r.error.message}`);
  }
  return sb;
}

/** Results collected across scenarios. */
export const log = [];
export function note(scenario, kind, text) {
  log.push({ scenario, kind, text });
  console.log(`[${scenario}] ${kind.toUpperCase()}: ${text}`);
}

/** Browsers still open; closed by closeAll() even when a scenario stops early. */
const open = new Set();
export async function closeAll() {
  for (const b of open) await b.close().catch(() => {});
  open.clear();
}

export async function openApp({ phone = false } = {}) {
  const browser = await chromium.launch();
  open.add(browser);
  browser.on('disconnected', () => open.delete(browser));
  const context = await browser.newContext(phone ? devices['iPhone 13'] : { viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  page.on('dialog', (d) => (page.onDialog ? page.onDialog(d) : d.accept()));
  await page.goto(BASE);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.topbar').waitFor();
  await page.locator('.loading-screen').first().waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
  return { browser, page };
}

export async function shot(page, name) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

export async function go(page, hash) {
  await page.goto(`${BASE}#${hash}`);
  await page.locator('.main').waitFor();
  await page.waitForFunction(() => !document.querySelector('.main .loading-screen'), null, { timeout: 15000 });
}

/** Import a statement file through the Import page. Returns the review summary and result text.
 *  Give `account` (existing), `newAccount` ({ name, type }) or neither (the file names its accounts). */
export async function importFile(page, { account, newAccount, file, beforeContinue, beforeImport }) {
  await go(page, 'import');
  if (newAccount) {
    await page.getByRole('button', { name: '+ Add a new account' }).click();
    await page.getByPlaceholder(/Account name/).fill(newAccount.name);
    await page.locator('.inline-form select').selectOption(newAccount.type);
    await page.locator('.inline-form').getByRole('button', { name: 'Add', exact: true }).click();
    await page.waitForFunction((n) => [...document.querySelectorAll('select option:checked')].some((o) => o.textContent === n), newAccount.name);
  } else if (account) {
    await page.getByLabel('Account', { exact: true }).selectOption({ label: account });
  } // neither: a file that names its own accounts
  await page.locator('input[type=file]').setInputFiles(file);
  const mapping = page.getByRole('heading', { name: '2. Check the columns' });
  const review = page.getByRole('heading', { name: '3. Review and import' });
  const error = page.locator('.notice.error');
  await Promise.race([mapping.waitFor(), review.waitFor(), error.waitFor()]);
  if (await error.isVisible()) return { error: await error.innerText() };
  let mappingInfo = null;
  if (await mapping.isVisible()) {
    mappingInfo = await page.locator('section.card').filter({ has: mapping }).innerText();
    if (beforeContinue) await beforeContinue(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    await Promise.race([review.waitFor(), error.waitFor()]);
    if (await error.isVisible()) return { mappingInfo, error: await error.innerText() };
  }
  const reviewCard = page.locator('section.card').filter({ has: review });
  const summary = await reviewCard.locator('p').first().innerText();
  const reviewText = await reviewCard.innerText();
  if (beforeImport) await beforeImport(page);
  const button = page.getByRole('button', { name: /^Import \d+ transaction/ });
  if (await button.isDisabled()) return { mappingInfo, summary, reviewText, result: 'nothing new to import' };
  await button.click();
  const done = page.locator('.notice.success').filter({ hasText: 'Imported' });
  await Promise.race([done.waitFor(), error.waitFor()]);
  if (await error.isVisible()) return { mappingInfo, summary, reviewText, error: await error.innerText() };
  return { mappingInfo, summary, reviewText, result: await done.innerText() };
}
