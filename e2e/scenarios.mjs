// Browser scenarios: each one plays a different kind of user from an empty account.
//   E2E_EMAIL=... E2E_PASSWORD=... node e2e/scenarios.mjs [scenario names...]
import path from 'node:path';
import { SHOTS, closeAll, fixture, go, importFile, log, note, openApp, resetTestUser, shot } from './lib.mjs';

const scenarios = {
  /** Never tracked before: adds a checking account and a credit card from two different banks. */
  async newcomer() {
    const S = 'newcomer';
    await resetTestUser();
    const { browser, page } = await openApp();
    await shot(page, `${S}-1-first-dashboard`);
    note(S, 'info', `first screen: ${(await page.locator('.main').innerText()).replace(/\s+/g, ' ').slice(0, 300)}`);

    const checking = await importFile(page, { newAccount: { name: 'Chase Checking', type: 'checking' }, file: fixture('chase-checking.csv') });
    note(S, 'info', `checking import → ${checking.error || checking.summary} | ${checking.result || ''}`);
    await shot(page, `${S}-2-after-checking-import`);

    const card = await importFile(page, {
      newAccount: { name: 'Capital One Card', type: 'credit_card' },
      file: fixture('capitalone-card.csv'),
      beforeImport: async (p) => shot(p, `${S}-3-card-review`),
    });
    note(S, 'info', `card import → ${card.error || card.summary} | ${card.result || ''}`);
    if (card.reviewText?.includes('new and will be created')) note(S, 'issue', `bank's own categories would be created: ${card.reviewText.match(/created[\s\S]*?(?=Show|Date)/)?.[0].replace(/\s+/g, ' ')}`);

    // Categorize what's left, the way a new user would: one at a time.
    await go(page, 'transactions?filter=uncategorized');
    const before = await page.locator('.tx').count();
    note(S, 'info', `uncategorized after both imports: ${before}`);
    await shot(page, `${S}-4-needs-category`);
    const picks = { KROGER: 'Groceries', SHELL: 'Gas', NETFLIX: 'Entertainment', 'ACME CORP': 'Paycheck', AEP: 'Utilities' };
    let clicks = 0;
    for (const [text, category] of Object.entries(picks)) {
      const row = page.locator('.tx').filter({ hasText: text }).first();
      if (!(await row.count())) continue;
      await row.locator('.tx-cat').selectOption({ label: category });
      clicks++;
      await page.waitForTimeout(1200);
    }
    await go(page, 'transactions?filter=uncategorized');
    const after = await page.locator('.tx').count();
    note(S, 'info', `after ${clicks} category picks: ${after} still need a category`);

    // Budget from scratch
    await go(page, 'budget');
    await shot(page, `${S}-5-empty-budget`);
    page.onDialog = (d) => d.accept('Home');
    await page.getByRole('button', { name: '+ Add group' }).click();
    await page.locator('.budget-items li').first().waitFor();
    const line = page.locator('.budget-items li').first();
    await line.getByLabel('Line name').fill('Rent');
    await line.getByLabel('Line name').press('Enter');
    await page.waitForTimeout(800);
    await line.getByLabel('Category').selectOption({ label: 'Rent' });
    await page.waitForTimeout(800);
    await line.getByLabel('Monthly amount').fill('1200');
    await line.getByLabel('Monthly amount').press('Enter');
    await page.waitForTimeout(1200);
    note(S, 'info', `budget after one line: ${(await page.locator('.tiles').innerText()).replace(/\s+/g, ' ')}`);

    // Net worth
    await go(page, 'networth');
    await page.getByRole('button', { name: '+ Update balances' }).click();
    await page.getByLabel('Chase Checking').fill('6120.11');
    await page.getByLabel('Capital One Card').fill('254.31');
    await shot(page, `${S}-6-balances-form`);
    await page.getByRole('button', { name: 'Save' }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    note(S, 'info', `net worth: ${(await page.locator('.tiles').innerText()).replace(/\s+/g, ' ')}`);

    await go(page, 'dashboard');
    await shot(page, `${S}-7-dashboard`);
    note(S, 'info', `dashboard tiles: ${(await page.locator('.tiles').innerText()).replace(/\s+/g, ' ')}`);
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Coming from another app (Monarch/Mint style): one file with several accounts and its own categories. */
  async switcher() {
    const S = 'switcher';
    await resetTestUser();
    const { browser, page } = await openApp();
    const r = await importFile(page, {
      file: fixture('monarch-export.csv'),
      beforeContinue: async (p) => shot(p, `${S}-1-mapping`),
      beforeImport: async (p) => shot(p, `${S}-2-review`),
    });
    const accountsPart = r.mappingInfo?.match(/Accounts in this file[\s\S]*?(?=Your file's columns)/)?.[0].replace(/\s+/g, ' ');
    note(S, 'info', `accounts matched: ${accountsPart || '(none shown)'}`);
    note(S, 'info', `→ ${r.error || r.summary} | ${r.result || ''}`);
    if (!accountsPart) note(S, 'bug', 'the Account column was not recognised');
    await go(page, 'settings');
    const names = await page.locator('.settings-list').first().locator('li input').evaluateAll((els) => els.map((e) => e.value));
    note(S, 'info', `accounts after import: ${names.join(', ')}`);
    await go(page, 'dashboard');
    note(S, 'info', `dashboard tiles: ${(await page.locator('.tiles').innerText()).replace(/\s+/g, ' ')}`);
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Brand-new user following the Getting started checklist from top to bottom. */
  async setup() {
    const S = 'setup';
    await resetTestUser();
    const { browser, page } = await openApp();
    const progress = async () => (await page.locator('.checklist-card .card-head').innerText()).replace(/\s+/g, ' ');
    await shot(page, `${S}-1-checklist-empty`);
    note(S, 'info', `start: ${await progress()}`);

    // Step 1 + 5 at once: accounts are added inside the balance form.
    await go(page, 'networth');
    await page.getByRole('button', { name: '+ Update balances' }).click();
    for (const [name, type] of [['Everyday Checking', 'checking'], ['Rewards Card', 'credit_card']]) {
      await page.locator('dialog').getByRole('button', { name: /\+ Add (an|another) account/ }).click();
      await page.locator('dialog').getByLabel('Account name').fill(name);
      await page.locator('dialog').getByLabel('Account type').selectOption(type);
      await page.locator('dialog').getByRole('button', { name: 'Add', exact: true }).click();
      await page.locator('dialog').getByLabel(name, { exact: true }).waitFor();
    }
    await page.locator('dialog').getByLabel('Everyday Checking', { exact: true }).fill('4187.25');
    await page.locator('dialog').getByLabel('Rewards Card', { exact: true }).fill('320');
    await shot(page, `${S}-2-balances-with-new-accounts`);
    await page.getByRole('button', { name: 'Save' }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    note(S, 'info', `net worth: ${(await page.locator('.tiles').innerText()).replace(/\s+/g, ' ')}`);

    // Step 2: import (a PDF statement this time)
    const r = await importFile(page, { account: 'Everyday Checking', file: fixture('bank-statement.pdf') });
    note(S, 'info', `PDF import → ${r.error || r.summary} | ${r.result || ''}`);
    await go(page, 'dashboard');
    note(S, 'info', `after import: ${await progress()}`);
    const badge = await page.locator('.nav-badge').innerText().catch(() => '');
    note(S, 'info', `menu badge: "${badge.replace(/\s+/g, ' ')}"`);

    // Step 3: categorize by store
    await page.locator('.checklist').getByRole('link', { name: 'Categorize' }).click();
    await page.getByRole('heading', { name: 'Categorize by store' }).waitFor();
    await page.waitForFunction(() => !document.querySelector('.main .loading-screen'));
    await shot(page, `${S}-3-categorize`);
    const stores = await page.locator('.store').count();
    note(S, 'info', `stores to categorize: ${stores} — ${(await page.locator('.store-name').evaluateAll((els) => els.map((e) => e.value))).join(', ')}`);
    let picks = 0;
    while (await page.locator('.store').count()) {
      const first = page.locator('.store').first();
      const name = (await first.locator('.store-name').inputValue()).toLowerCase();
      const category = /check/.test(name) ? 'Rent' : /spectrum/.test(name) ? 'Utilities' : 'Misc Expense';
      await first.locator('.store-cat').selectOption({ label: category });
      picks++;
      await page.locator('.notice.success').waitFor();
      await page.waitForTimeout(500);
      if (picks > 15) { note(S, 'bug', 'store list does not shrink'); break; }
    }
    note(S, 'info', `categorized everything with ${picks} pick(s)`);
    const undoVisible = await page.getByRole('button', { name: 'Undo' }).isVisible();
    if (!undoVisible) note(S, 'issue', 'no Undo after categorizing a store');

    // Step 4: budget from spending
    await go(page, 'budget');
    await page.getByRole('button', { name: 'Fill from my spending' }).click();
    await page.locator('.fill-list li, dialog .empty').first().waitFor();
    await shot(page, `${S}-4-fill-budget`);
    note(S, 'info', `suggested: ${(await page.locator('.fill-list li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join(' | ')}`);
    await page.locator('dialog').getByRole('button', { name: /^Add \d+ line/ }).click();
    await page.locator('dialog').waitFor({ state: 'detached' });
    await page.locator('.budget-items li').first().waitFor();
    note(S, 'info', `budget: ${(await page.locator('.tiles').innerText()).replace(/\s+/g, ' ')}`);
    await shot(page, `${S}-5-budget-filled`);

    await go(page, 'dashboard');
    const end = await page.locator('.checklist-card').count() ? await progress() : '(checklist gone)';
    note(S, 'info', `end: ${end}`);
    await shot(page, `${S}-6-dashboard`);
    if (end !== '(checklist gone)') note(S, 'bug', `checklist still showing at the end: ${end}`);
    if (await page.locator('.nav-badge').count()) note(S, 'bug', 'menu badge still showing after everything is categorized');
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Only has PDF statements. */
  async pdf() {
    const S = 'pdf';
    await resetTestUser();
    const { browser, page } = await openApp();
    const r = await importFile(page, {
      newAccount: { name: 'Everyday Checking', type: 'checking' },
      file: fixture('bank-statement.pdf'),
      beforeContinue: async (p) => shot(p, `${S}-1-mapping`),
      beforeImport: async (p) => shot(p, `${S}-2-review`),
    });
    note(S, 'info', `→ ${r.error || r.summary} | ${r.result || ''}`);
    if (!/12 new transactions/.test(r.summary || '')) note(S, 'bug', 'expected 12 transactions from the PDF');
    if (!/in \$4,900\.00 · out \$1,962\.75/.test(r.summary || '')) note(S, 'bug', `money in/out wrong: ${r.summary}`);
    const again = await importFile(page, { account: 'Everyday Checking', file: fixture('bank-statement.pdf') });
    note(S, 'info', `same PDF again → ${again.error || again.summary}`);
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Statement ending balances go into net worth after each import. */
  async balances() {
    const S = 'balances';
    await resetTestUser();
    const { browser, page } = await openApp();
    const prompt = page.locator('section.add-networth');
    const addBalance = async (label) => {
      await prompt.waitFor();
      const text = (await prompt.innerText()).replace(/\s+/g, ' ');
      note(S, 'info', `${label}: ${text}`);
      await prompt.getByRole('button', { name: /to net worth/ }).click();
      await page.locator('.notice.success').filter({ hasText: 'Added to net worth' }).waitFor();
      return text;
    };

    // A retirement account typed in by hand at the end of November.
    await go(page, 'networth');
    await page.getByRole('button', { name: '+ Update balances' }).click();
    const dialog = page.locator('dialog');
    await dialog.getByLabel('Date').fill('2026-11-30');
    await dialog.getByRole('button', { name: /\+ Add (an|another) account/ }).click();
    await dialog.getByLabel('Account name').fill('Roth IRA');
    await dialog.getByLabel('Account type').selectOption('retirement');
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await dialog.getByLabel('Roth IRA', { exact: true }).fill('10000');
    await page.getByRole('button', { name: 'Save' }).click();
    await dialog.waitFor({ state: 'detached' });

    // 1. A CSV with a Balance column: starts a new update, Roth carried over.
    const r1 = await importFile(page, {
      newAccount: { name: 'Chase Checking', type: 'checking' }, file: fixture('chase-checking.csv'),
      beforeContinue: async (p) => shot(p, `${S}-1-mapping`),
    });
    note(S, 'info', `chase → ${r1.error || r1.result}`);
    await shot(page, `${S}-2-prompt`);
    const t1 = await addBalance('chase');
    if (!/4,312\.55/.test(t1) && !/4312\.55/.test(t1)) note(S, 'bug', 'Chase ending balance should be 4,312.55');
    if (!/carry over from Nov 30, 2026/.test(t1)) note(S, 'bug', 'expected a new update carrying over Nov 30');

    // 2. OFX on the same day: goes into that update.
    await importFile(page, { newAccount: { name: 'CU Savings', type: 'savings' }, file: fixture('credit-union.ofx') });
    const t2 = await addBalance('ofx');
    if (!/Goes into your balance update of Dec 15, 2026/.test(t2)) note(S, 'bug', 'OFX balance should join the Dec 15 update');

    // 3. The next month's download: a new update, everything else carried over.
    await importFile(page, { account: 'Chase Checking', file: fixture('chase-checking-next.csv') });
    const t3 = await addBalance('chase next');
    if (!/new balance update on Dec 29, 2026/.test(t3)) note(S, 'bug', 'expected a new Dec 29 update');

    // 4. A PDF statement: its "Ending Balance" line.
    await importFile(page, { newAccount: { name: 'Everyday Checking', type: 'checking' }, file: fixture('bank-statement.pdf') });
    const t5 = await addBalance('pdf');
    if (!/4187\.25|4,187\.25/.test(t5)) note(S, 'bug', 'PDF ending balance should be 4,187.25');

    await go(page, 'networth');
    await shot(page, `${S}-3-networth`);
    const history = (await page.locator('table.grid').innerText()).replace(/\s+/g, ' ');
    note(S, 'info', `history: ${history.slice(0, 400)}`);
    const tiles = (await page.locator('.tiles').innerText()).replace(/\s+/g, ' ');
    note(S, 'info', `tiles: ${tiles}`);
    // Dec 29: checking 6,120.11 + savings 4,254.12 + Roth 10,000 + Everyday Checking 4,187.25
    // (the Dec 14 PDF joins the Dec 15 update and is carried forward to Dec 29).
    if (!/\$24,561/.test(tiles)) note(S, 'bug', `expected latest net worth $24,561, got: ${tiles}`);
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** A sibling moving over from their own copy of the Excel tracker. */
  async tracker() {
    const S = 'tracker';
    await resetTestUser();
    const { browser, page } = await openApp();
    const notice = (text) => page.locator('.notice').filter({ hasText: text });

    // Drops the workbook on the Import page, as most people would.
    await go(page, 'import');
    await page.locator('input[type=file]').setInputFiles(fixture('sibling-tracker.xlsx'));
    await notice('Import all of it').waitFor();
    note(S, 'info', `hint: ${(await notice('Import all of it').innerText()).replace(/\s+/g, ' ')}`);
    await page.getByRole('button', { name: /Import all of it/ }).click();
    await page.getByRole('heading', { name: /Found in/ }).waitFor();
    note(S, 'info', `found: ${(await page.locator('.found-list').innerText()).replace(/\s+/g, ' ')}`);
    await shot(page, `${S}-1-found`);

    // 1. Transactions, through the normal import.
    await page.getByRole('button', { name: /Import the 8 transactions/ }).click();
    await page.getByRole('heading', { name: '2. Check the columns' }).waitFor();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: '3. Review and import' }).waitFor();
    note(S, 'info', `review: ${await page.locator('section.card').filter({ hasText: '3. Review and import' }).locator('p').first().innerText()}`);
    await page.getByRole('button', { name: /^Import \d+ transaction/ }).click();
    await notice('Imported').waitFor();
    note(S, 'info', `transactions: ${(await notice('Imported').innerText()).replace(/\s+/g, ' ')}`);
    await page.getByRole('link', { name: /Next: your net worth history and budget/ }).click();

    // 2. Balances and budget.
    await page.getByText('✓ Transactions imported').waitFor();
    const checkingTo = await page.getByLabel('Account for Checking').locator('option:checked').innerText();
    note(S, 'info', `"Checking" row goes to: ${checkingTo}`);
    if (!/PRAIRIE CHECKING/i.test(checkingTo)) note(S, 'bug', 'Checking row should go to the account the transactions created');
    const check = await page.locator('.check-ok, .check-warn').allInnerTexts();
    note(S, 'info', `net worth check: ${check.join(' | ')}`);
    if (!check.some((t) => /Matches your sheet's "Non property Net Worth" on all 4 dates/.test(t))) note(S, 'bug', 'net worth should match the sheet on all dates');
    const cats = await page.locator('.budget-lines li').evaluateAll((lis) => lis.map((li) => `${li.querySelector('label').innerText.split('·')[0].trim()}→${li.querySelector('select option:checked')?.textContent}`));
    note(S, 'info', `budget categories: ${cats.join(', ')}`);
    if (!cats.includes('Sam income→Sam Payroll')) note(S, 'bug', 'Sam income should link to the Sam Payroll category from the transactions');
    await shot(page, `${S}-2-review`);
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await notice('balance update').waitFor();
    note(S, 'info', `result: ${(await notice('balance update').innerText()).replace(/\s+/g, ' ')}`);

    await go(page, 'networth');
    const tiles = (await page.locator('.tiles').innerText()).replace(/\s+/g, ' ');
    note(S, 'info', `net worth: ${tiles}`);
    if (!/\$24,100 as of Nov 30, 2026/.test(tiles)) note(S, 'bug', 'latest net worth should be $24,100 on Nov 30, 2026');
    await shot(page, `${S}-3-networth`);
    await go(page, 'budget');
    await shot(page, `${S}-4-budget`);
    const lines = await page.locator('.budget-items li').count();
    if (lines !== 10) note(S, 'bug', `expected 10 budget lines, found ${lines}`);

    // Running it again changes nothing new: accounts are matched and budget lines already there.
    await go(page, 'tracker');
    await page.getByRole('heading', { name: /Found in/ }).waitFor();
    const again = await page.locator('.budget-lines').innerText();
    if ((again.match(/already in your budget/g) || []).length !== 10) note(S, 'issue', 'budget lines should all show as already in the budget');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await notice('balance update').waitFor();
    const second = (await notice('balance update').innerText()).replace(/\s+/g, ' ');
    note(S, 'info', `second run: ${second}`);
    if (!/Imported 0 new accounts/.test(second)) note(S, 'bug', 'second run should not create accounts');
    // Undoing the second run puts back what the first one saved.
    await page.getByRole('button', { name: 'Undo' }).click();
    await notice('balance update').waitFor({ state: 'detached' });
    await go(page, 'networth');
    const after = (await page.locator('.tiles').innerText()).replace(/\s+/g, ' ');
    if (!/\$24,100 as of Nov 30, 2026/.test(after)) note(S, 'bug', `undoing the second run changed net worth: ${after}`);
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Download everything as Excel, then bring that file into an empty login: nothing should be lost. */
  async export() {
    const S = 'export';
    await scenarios.tracker(); // a login with history, a closed account, transactions and a budget
    let { browser, page } = await openApp();
    const notice = (text) => page.locator('.notice').filter({ hasText: text });
    const state = async () => {
      await go(page, 'networth');
      const tiles = (await page.locator('.tiles').innerText()).replace(/\s+/g, ' ');
      await go(page, 'settings');
      const accts = await page.locator('.settings-list').first().locator('li').evaluateAll((lis) => lis.map((li) =>
        `${li.querySelector('input').value}:${li.querySelector('select').value}${li.classList.contains('dim') ? ':closed' : ''}`).sort());
      const goal = await page.getByLabel('Retirement goal').inputValue();
      await go(page, 'budget');
      const budget = await page.locator('.budget-items li').count();
      await go(page, 'transactions?month=all');
      await page.getByText(/\d+ transactions? · in/).waitFor();
      const txs = (await page.getByText(/\d+ transactions? · in/).innerText()).replace(/\s+/g, ' ');
      return { tiles, accts, goal, budget, txs };
    };
    const before = await state();
    note(S, 'info', `before: ${JSON.stringify(before)}`);

    await go(page, 'settings');
    await shot(page, `${S}-1-settings`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download as Excel/ }).click()]);
    const file = path.join(SHOTS, download.suggestedFilename());
    await download.saveAs(file);
    note(S, 'info', `downloaded ${download.suggestedFilename()}`);
    await page.getByText(/Last downloaded/).waitFor();
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();

    // A brand-new login imports the downloaded file as a tracker.
    await resetTestUser();
    ({ browser, page } = await openApp());
    await go(page, 'import');
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('button', { name: /Import all of it/ }).click();
    await page.getByRole('heading', { name: /Found in/ }).waitFor();
    note(S, 'info', `found: ${(await page.locator('.found-list').innerText()).replace(/\s+/g, ' ')}`);
    await page.getByRole('button', { name: /Import the \d+ transactions/ }).click();
    await page.getByRole('heading', { name: '2. Check the columns' }).waitFor();
    await shot(page, `${S}-2-columns`);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: '3. Review and import' }).waitFor();
    await page.getByRole('button', { name: /^Import \d+ transaction/ }).click();
    await page.locator('.notice').filter({ hasText: 'Imported' }).waitFor();
    await page.getByRole('link', { name: /Next: your net worth history and budget/ }).click();
    await page.getByText('✓ Transactions imported').waitFor();
    const check = await page.locator('.check-ok, .check-warn').allInnerTexts();
    note(S, 'info', `net worth check: ${check.join(' | ')}`);
    if (!check.length || !check.every((t) => /^✓/.test(t.trim()))) note(S, 'bug', 'net worth rows should all match');
    await shot(page, `${S}-3-tracker`);
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await notice('balance update').waitFor();

    const after = await state();
    note(S, 'info', `after:  ${JSON.stringify(after)}`);
    for (const k of Object.keys(before)) {
      if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) note(S, 'bug', `${k} differs after the round trip: ${JSON.stringify(before[k])} vs ${JSON.stringify(after[k])}`);
    }
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Overlapping statements where the bank wrote one charge differently the second time. */
  async duplicates() {
    const S = 'duplicates';
    await resetTestUser();
    const { browser, page } = await openApp();
    const first = await importFile(page, { newAccount: { name: 'Chase Checking', type: 'checking' }, file: fixture('chase-checking.csv') });
    note(S, 'info', `first statement → ${first.error || first.result}`);

    // The second statement repeats Dec 12-15; the Kroger charge is reworded and moved a day.
    const second = await importFile(page, {
      account: 'Chase Checking', file: fixture('chase-checking-overlap.csv'),
      beforeImport: async (p) => {
        await shot(p, `${S}-1-review`);
        // Import it anyway, to make a duplicate for the cleanup page.
        await p.getByRole('row').filter({ hasText: 'probably already imported' }).getByLabel('Import anyway').check();
      },
    });
    note(S, 'info', `second statement review: ${second.summary}`);
    if (!/3 already imported/.test(second.summary)) note(S, 'bug', 'the 3 exact repeats should be skipped');
    if (!/1 probably already imported/.test(second.summary)) note(S, 'bug', 'the reworded Kroger charge should be flagged');
    if (!/Saved on Dec 14, 2026 as "KROGER #0412 COLUMBUS OH"/.test(second.reviewText)) note(S, 'bug', 'the flag should show the saved transaction');
    note(S, 'info', `second statement → ${second.error || second.result}`);
    if (!/Imported 4 transactions/.test(second.result || '')) note(S, 'bug', 'expected 4 imported after ticking Import anyway');

    const count = async () => { await go(page, 'transactions?month=all'); return (await page.getByText(/\d+ transactions? · in/).innerText()).match(/\d+/)[0]; };
    const before = await count();
    await page.getByRole('link', { name: 'Find duplicates' }).click();
    await page.getByRole('heading', { name: 'Find duplicates' }).waitFor();
    await page.locator('.dup-list, .empty').first().waitFor();
    await shot(page, `${S}-2-found`);
    const headings = await page.locator('main h2').allInnerTexts();
    note(S, 'info', `found: ${headings.join(' | ')}`);
    if (!headings.includes('Likely duplicates (1)')) note(S, 'bug', 'expected 1 likely duplicate (the Kroger charge)');
    if (headings.some((h) => /Worth a look/.test(h))) note(S, 'issue', `unexpected "worth a look" pairs: ${await page.locator('.dup-list').last().innerText()}`);
    await page.getByRole('button', { name: 'Remove 1 duplicate' }).click();
    await page.locator('.notice').filter({ hasText: 'Removed 1 duplicate' }).waitFor();
    await page.getByText(/No duplicates found/).waitFor();
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('heading', { name: 'Likely duplicates (1)' }).waitFor();
    await page.getByRole('button', { name: 'Remove 1 duplicate' }).click();
    await page.getByText(/No duplicates found/).waitFor();
    const after = await count();
    note(S, 'info', `transactions: ${before} → ${after}`);
    if (Number(before) - Number(after) !== 1) note(S, 'bug', 'removing should delete exactly one transaction');

    // The same statement again: still nothing new, the reworded charge is flagged again.
    const again = await importFile(page, { account: 'Chase Checking', file: fixture('chase-checking-overlap.csv') });
    note(S, 'info', `same statement again: ${again.summary} → ${again.result || again.error}`);
    if (!/^0 new/.test(again.summary)) note(S, 'bug', 'importing the same statement again should add nothing');

    // Phone layout of the cleanup page.
    const phone = await openApp({ phone: true });
    await go(phone.page, 'duplicates');
    await phone.page.locator('.empty, .dup-list').first().waitFor();
    const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 2) note(S, 'bug', `duplicates page is ${overflow}px wider than the phone`);
    for (const pg of [page, phone.page]) if (pg.errors.length) note(S, 'bug', `browser errors: ${pg.errors.join(' | ')}`);
    await phone.browser.close();
    await browser.close();
  },

  /** A bank with separate debit and credit columns; matching columns by menu, drag and tap. */
  async splitbank() {
    const S = 'splitbank';
    await resetTestUser();
    const { browser, page } = await openApp();
    const card = (name) => page.locator('.column-card').filter({ has: page.locator('.column-name', { hasText: new RegExp(`^${name}$`) }) });
    const roleOf = (name) => card(name).getByLabel(`Use "${name}" as`).inputValue();
    const r = await importFile(page, {
      newAccount: { name: 'Family Checking', type: 'checking' }, file: fixture('split-debit-credit.csv'),
      beforeContinue: async (p) => {
        await shot(p, `${S}-1-columns`);
        const guessed = {};
        for (const n of ['Date', 'Description', 'Memo', 'Amount Debit', 'Amount Credit', 'Balance', 'Check Number', 'Transaction Number']) guessed[n] = await roleOf(n);
        note(S, 'info', `guessed: ${JSON.stringify(guessed)}`);
        if (guessed['Amount Debit'] !== 'debit' || guessed['Amount Credit'] !== 'credit') note(S, 'bug', 'debit and credit columns should be guessed');
        const cont = p.getByRole('button', { name: 'Continue' });

        // Menu: un-match the money-out column; importing is blocked and the bar says what's missing.
        await card('Amount Debit').getByLabel('Use "Amount Debit" as').selectOption('');
        const warn = await p.locator('.role-warn').innerText().catch(() => '');
        if (!/money going out won't be imported/.test(warn)) note(S, 'bug', 'should warn that money out would be left out');
        // Drag: the "Money out" label onto its column.
        // Moved like a person would (Playwright's dragTo doesn't start HTML drag and drop reliably).
        const from = await p.locator('.role-chip', { hasText: 'Money out' }).boundingBox();
        const to = await card('Amount Debit').boundingBox();
        await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await p.mouse.down();
        await p.mouse.move(from.x + 20, from.y + 20, { steps: 5 });
        await p.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
        await p.mouse.up();
        if (await roleOf('Amount Debit') !== 'debit') note(S, 'bug', 'dragging "Money out" onto a column should match it');
        // Tap, then tap: "Money in" onto its column, after un-matching it.
        await card('Amount Credit').getByLabel('Use "Amount Credit" as').selectOption('');
        await p.locator('.role-chip', { hasText: 'Money in' }).click();
        await card('Amount Credit').getByRole('button', { name: 'Use as Money in' }).click();
        if (await roleOf('Amount Credit') !== 'credit') note(S, 'bug', 'tapping a label then a column should match it');
        if (await cont.isDisabled()) note(S, 'bug', 'Continue should be ready again');
        const preview = await p.locator('table.grid').first().locator('td.num').allInnerTexts();
        note(S, 'info', `preview amounts: ${preview.join(' ')}`);
        if (!preview.some((t) => /[−-]\$42\.17/.test(t)) || !preview.some((t) => /\$1,250\.00/.test(t))) note(S, 'bug', 'preview should show money out as minus and in as plus');
      },
    });
    note(S, 'info', `import → ${r.error || r.summary} | ${r.result}`);
    if (!/Imported 6 transactions/.test(r.result || '')) note(S, 'bug', 'all 6 transactions should import');
    const offer = await page.locator('.add-networth').innerText().catch(() => '');
    if (!/3,512\.40/.test(offer)) note(S, 'bug', `ending balance $3,512.40 should be offered for net worth: ${offer.replace(/\s+/g, ' ')}`);

    // Phone: the column cards fit the screen.
    const phone = await openApp({ phone: true });
    await go(phone.page, 'import');
    await phone.page.getByLabel('Account', { exact: true }).selectOption({ label: 'Family Checking' });
    await phone.page.locator('input[type=file]').setInputFiles(fixture('split-debit-credit.csv'));
    await phone.page.locator('.column-card').first().waitFor();
    await shot(phone.page, `${S}-2-phone`);
    const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 2) note(S, 'bug', `column screen is ${overflow}px wider than the phone`);
    for (const pg of [page, phone.page]) if (pg.errors.length) note(S, 'bug', `browser errors: ${pg.errors.join(' | ')}`);
    await phone.browser.close();
    await browser.close();
  },

  /** Setting budget amounts with the 3/6/12-month average of what was actually spent beside each line. */
  async budgetavg() {
    const S = 'budgetavg';
    await resetTestUser();
    const { browser, page } = await openApp();
    await importFile(page, { newAccount: { name: 'Chase Checking', type: 'checking' }, file: fixture('chase-checking.csv') });
    await go(page, 'budget');
    await page.getByRole('button', { name: 'Fill from my spending' }).first().click();
    await page.locator('.fill-list li').first().waitFor();
    await page.locator('dialog').getByRole('button', { name: /^Add \d+ line/ }).click();
    await page.locator('.budget-items li').first().waitFor();

    await page.getByRole('group', { name: 'Show average spending' }).getByRole('button', { name: '3 months' }).click();
    await page.locator('.b-avg').first().waitFor();
    note(S, 'info', `period: ${(await page.locator('.average-bar').innerText()).replace(/\s+/g, ' ')}`);
    // Plan too little for one line: the average shows it, and "Use" sets the amount from it.
    const line = page.locator('.budget-items li').filter({ has: page.locator('.b-avg') }).first();
    const name = await line.getByLabel('Line name').inputValue();
    await line.getByLabel('Monthly amount').fill('1');
    await line.getByLabel('Monthly amount').press('Enter');
    await line.locator('.b-avg', { hasText: 'more than planned' }).or(line.locator('.b-avg', { hasText: 'less than planned' })).first().waitFor();
    const text = (await line.locator('.b-avg').innerText()).replace(/\s+/g, ' ');
    note(S, 'info', `${name}: ${text}`);
    const use = text.match(/Use \$([\d,]+)/)?.[1];
    if (!use) note(S, 'bug', 'a line planned too low should offer "Use <average>"');
    else {
      await line.getByRole('button', { name: /^Set .* to/ }).click();
      await page.waitForFunction(([n, v]) => [...document.querySelectorAll('.budget-items li')].some((li) => li.querySelector('[aria-label="Line name"]')?.value === n && li.querySelector('[aria-label="Monthly amount"]')?.value === v), [name, String(Number(use.replace(/,/g, '')))]);
    }
    const tiles = (await page.locator('.tiles').innerText()).replace(/\s+/g, ' ');
    if (!/Averaged/.test(tiles)) note(S, 'bug', 'tiles should show averages');
    await shot(page, `${S}-1-desktop`);
    // Remembered after a reload.
    await go(page, 'budget');
    await page.locator('.b-avg').first().waitFor();
    // Fits a phone (a new browser, so the choice is made again).
    const phone = await openApp({ phone: true });
    await go(phone.page, 'budget');
    await phone.page.getByRole('group', { name: 'Show average spending' }).getByRole('button', { name: '6 months' }).click();
    await phone.page.locator('.b-avg').first().waitFor();
    await shot(phone.page, `${S}-2-phone`);
    const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 2) note(S, 'bug', `budget page is ${overflow}px wider than the phone`);
    for (const pg of [page, phone.page]) if (pg.errors.length) note(S, 'bug', `browser errors: ${pg.errors.join(' | ')}`);
    await phone.browser.close();
    await browser.close();
  },

  /** Net worth lines to choose, the retirement estimate, and the budget chart following typed amounts. */
  async charts() {
    const S = 'charts';
    await scenarios.tracker(); // balance history on 4 dates, a budget, a $2,000,000 goal
    const { browser, page } = await openApp();
    await go(page, 'networth');
    const legend = () => page.locator('.chart .legend').first().innerText();
    await page.locator('.series-picker').waitFor();
    await page.locator('.series-chip', { hasText: 'Total cash' }).click();
    await page.getByRole('button', { name: 'Show Savings on the chart' }).click();
    const lines = (await legend()).replace(/\s+/g, ' ');
    note(S, 'info', `chart lines: ${lines}`);
    if (!/Total cash/.test(lines) || !/Savings/.test(lines)) note(S, 'bug', 'chosen lines should be on the chart');
    // Colours stay with their line when another is hidden.
    const colourOf = (name) => page.locator('.series-chip', { hasText: name }).locator('i').evaluate((i) => i.style.background);
    const before = await colourOf('Savings');
    await page.locator('.series-chip', { hasText: 'Total cash' }).click();
    if (await colourOf('Savings') !== before) note(S, 'bug', 'hiding a line should not recolour the others');
    await shot(page, `${S}-1-lines`);

    // Retirement: change the goal here, enter a birth year, read the verdict.
    const goal = page.locator('.retirement').getByLabel('Goal');
    if (await goal.inputValue() !== '2000000') note(S, 'bug', `goal should show 2000000, shows ${await goal.inputValue()}`);
    await page.getByLabel('Year you were born').fill('1996');
    await page.getByLabel('Year you were born').press('Enter');
    await page.locator('.verdict').waitFor();
    note(S, 'info', `verdict ($2M): ${(await page.locator('.verdict').innerText()).replace(/\s+/g, ' ')}`);
    await goal.fill('300000');
    await goal.press('Enter');
    await page.locator('.verdict', { hasText: '$300,000' }).waitFor();
    note(S, 'info', `verdict ($300k): ${(await page.locator('.verdict').innerText()).replace(/\s+/g, ' ')}`);
    for (const l of ['Invested per year now', 'Added to savings per year now']) {
      note(S, 'info', `${l}: ${await page.getByLabel(l).getAttribute('placeholder')} (${await page.getByLabel(l).locator('xpath=following-sibling::span').innerText()})`);
    }
    note(S, 'info', `footnote: ${(await page.locator('.retirement p.muted.small').last().innerText()).replace(/\s+/g, ' ')}`);
    await shot(page, `${S}-2-retirement`);
    // With nothing added each year, only investments grow: at 65 = investments × 1.07^years + the rest.
    for (const l of ['Invested per year now', 'Added to savings per year now']) { await page.getByLabel(l).fill('0'); await page.getByLabel(l).press('Enter'); }
    await page.locator('.retirement p.muted.small', { hasText: 'plus $0 this year' }).first().waitFor();
    const foot = await page.locator('.retirement p.muted.small').last().innerText();
    const dollars = (t) => Number(t.replace(/[$,]/g, ''));
    const inv = dollars(foot.match(/investments \((-?\$[\d,]+) now/)[1]), rest = dollars(foot.match(/debt \((-?\$[\d,]+) now/)[1]);
    const years = 65 - (new Date().getFullYear() - 1996);
    const at65 = dollars((await page.locator('.verdict').innerText()).match(/(?:at 65 you'd have about|have about) (\$[\d,]+)/)[1]);
    const expected = inv * 1.07 ** years + rest;
    note(S, 'info', `no yearly saving: investments ${inv}, rest ${rest}, ${years} years → shown ${at65}, expected about ${Math.round(expected)}`);
    if (Math.abs(at65 - expected) > Math.max(5, expected * 0.001)) note(S, 'bug', 'savings should not grow, investments should grow 7%');
    for (const l of ['Invested per year now', 'Added to savings per year now']) { await page.getByLabel(l).fill(''); await page.getByLabel(l).press('Enter'); }
    await go(page, 'settings');
    if (await page.getByLabel('Retirement goal').inputValue() !== '300000') note(S, 'bug', 'the goal changed on Net worth should show in Settings');
    await go(page, 'networth');
    if (await page.getByLabel('Year you were born').inputValue() !== '1996') note(S, 'bug', 'birth year should be remembered');

    // Budget: the chart follows a typed amount before it's saved.
    await go(page, 'budget');
    await page.locator('.donut-legend').waitFor();
    const homeValue = () => page.locator('.donut-legend li', { hasText: 'Home' }).locator('.donut-value').innerText();
    const was = await homeValue();
    const rent = page.locator('.budget-items li').filter({ has: page.locator('input[value="Rent"]') }).getByLabel('Monthly amount');
    await rent.fill('2100');
    const now = await homeValue();
    note(S, 'info', `Home in the chart: ${was} → ${now} while typing`);
    if (now !== '$2,250.00') note(S, 'bug', 'the chart should follow the typed rent (2100 + 150 utilities)');
    await rent.press('Enter');
    await shot(page, `${S}-3-budget`);

    const phone = await openApp({ phone: true });
    for (const pg of ['networth', 'budget']) {
      await go(phone.page, pg);
      await shot(phone.page, `${S}-4-phone-${pg}`);
      const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 2) note(S, 'bug', `${pg} is ${overflow}px wider than the phone`);
    }
    for (const pg of [page, phone.page]) if (pg.errors.length) note(S, 'bug', `browser errors: ${pg.errors.join(' | ')}`);
    await phone.browser.close();
    await browser.close();
  },

  /** A bank outside the US: semicolons, day-first dates, 1.234,56 amounts, info lines on top. */
  async abroad() {
    const S = 'abroad';
    await resetTestUser();
    const { browser, page } = await openApp();
    const r = await importFile(page, {
      newAccount: { name: 'Girokonto', type: 'checking' },
      file: fixture('euro-bank.csv'),
      beforeContinue: async (p) => shot(p, `${S}-1-mapping`),
    });
    note(S, 'info', `→ ${r.error || r.summary} | ${r.result || ''}`);
    await go(page, 'transactions?month=2026-11');
    const rows = await page.locator('.tx').allInnerTexts();
    note(S, 'info', `rows: ${rows.map((t) => t.replace(/\s+/g, ' ')).join(' || ')}`);
    if (!rows.some((t) => t.includes('2,150.00'))) note(S, 'bug', 'salary 2.150,00 not read as 2150');
    if (!rows.some((t) => t.includes('Nov 25'))) note(S, 'bug', '25/11/2026 not read as Nov 25');
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Savings account from a credit union's OFX download. */
  async ofx() {
    const S = 'ofx';
    await resetTestUser();
    const { browser, page } = await openApp();
    const r = await importFile(page, { newAccount: { name: 'CU Savings', type: 'savings' }, file: fixture('credit-union.ofx') });
    note(S, 'info', `→ ${r.error || r.summary} | ${r.result || ''}`);
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** The monthly routine: last month is in, a new overlapping download arrives. */
  async monthly() {
    const S = 'monthly';
    await resetTestUser();
    const { browser, page } = await openApp();
    await importFile(page, { newAccount: { name: 'Chase Checking', type: 'checking' }, file: fixture('chase-checking.csv') });
    // Kroger, Shell and payroll are covered by the starter rules; pick a category for one leftover row
    // (if any) the way a user would.
    await go(page, 'transactions?filter=uncategorized');
    const left = page.locator('.tx').filter({ hasText: 'VENMO' }).first();
    if (await left.count()) {
      await left.locator('.tx-cat').selectOption({ label: 'Misc Expense' });
      await page.waitForTimeout(1500);
    }
    const r = await importFile(page, { account: 'Chase Checking', file: fixture('chase-checking-next.csv'), beforeImport: async (p) => shot(p, `${S}-1-review`) });
    note(S, 'info', `second import → ${r.error || r.summary} | ${r.result || ''}`);
    if (!/3 already imported/.test(r.summary || '')) note(S, 'bug', 'overlapping rows not all recognised as already imported');
    if (!/categorized automatically/.test(r.summary || '') || /0 of/.test(r.summary || '')) note(S, 'issue', 'new Kroger row not auto-categorized');
    // Same file again: nothing new.
    const again = await importFile(page, { account: 'Chase Checking', file: fixture('chase-checking-next.csv') }).catch((e) => ({ error: e.message.split('\n')[0] }));
    note(S, 'info', `same file again → ${again.error || again.summary}`);
    await shot(page, `${S}-2-same-file-again`);
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Only wants net worth: accounts and balances, then closes an HSA into savings. */
  async networth() {
    const S = 'networth';
    await resetTestUser();
    const { browser, page } = await openApp();
    await go(page, 'networth');
    await shot(page, `${S}-1-empty`);
    note(S, 'info', `empty page: ${(await page.locator('.main').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
    await go(page, 'settings');
    const add = async (name, type) => {
      await page.getByPlaceholder('New account name').fill(name);
      await page.locator('form.inline-form').first().locator('select').selectOption(type);
      await page.locator('form.inline-form').first().getByRole('button', { name: 'Add' }).click();
      await page.getByText('Account added.').waitFor();
    };
    await add('Checking', 'checking');
    await add('Savings', 'savings');
    await add('HSA', 'hsa');
    await add('Car loan', 'loan');
    await go(page, 'networth');
    for (const [date, vals] of [['2026-10-01', ['3000', '5000', '1200', '9000']], ['2026-11-01', ['3200', '5500', '1300', '8700']]]) {
      await page.getByRole('button', { name: '+ Update balances' }).click();
      await page.getByLabel('Date').fill(date);
      for (const [i, name] of ['Checking', 'Savings', 'HSA', 'Car loan'].entries()) await page.getByLabel(name, { exact: true }).fill(vals[i]);
      await page.getByRole('button', { name: 'Save' }).click();
      await page.locator('dialog').waitFor({ state: 'detached' });
    }
    await page.getByText('as of Nov 1, 2026').waitFor();
    note(S, 'info', `after 2 updates: ${(await page.locator('.tiles').innerText()).replace(/\s+/g, ' ')}`);
    // Close the HSA into savings
    await go(page, 'settings');
    await page.locator('.settings-list li').filter({ has: page.locator('input[value="HSA"]') }).getByRole('button', { name: 'Close…' }).click();
    await page.getByLabel('Closing date').fill('2026-12-01');
    await page.getByLabel('Money moved to').selectOption({ label: 'Savings' });
    await shot(page, `${S}-2-close-hsa`);
    await page.getByRole('button', { name: 'Close account' }).click();
    await page.locator('.notice.success').waitFor();
    note(S, 'info', `close result: ${await page.locator('.notice.success').innerText()}`);
    await go(page, 'networth');
    await page.waitForTimeout(800);
    const tiles = (await page.locator('.tiles').innerText()).replace(/\s+/g, ' ');
    note(S, 'info', `after closing: ${tiles}`);
    if (!/Since last update \+?\$0/.test(tiles) && !/\+\$0/.test(tiles)) note(S, 'bug', 'net worth changed when only moving money between accounts');
    await shot(page, `${S}-3-history`);
    await page.getByRole('button', { name: '+ Update balances' }).click();
    const fields = await page.locator('dialog label').allInnerTexts();
    if (fields.some((f) => f.startsWith('HSA'))) note(S, 'bug', 'closed HSA still asked for in Update balances');
    await page.getByRole('button', { name: 'Cancel' }).click();
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },

  /** Does everything on a phone. */
  async phone() {
    const S = 'phone';
    await resetTestUser();
    const { browser, page } = await openApp({ phone: true });
    await shot(page, `${S}-1-dashboard`);
    if (!(await page.locator('.checklist').count())) note(S, 'bug', 'no Getting started checklist for a new user');
    const r = await importFile(page, { newAccount: { name: 'Chase Checking', type: 'checking' }, file: fixture('chase-checking.csv'), beforeContinue: async (p) => shot(p, `${S}-2-mapping`), beforeImport: async (p) => shot(p, `${S}-3-review`) });
    note(S, 'info', `import → ${r.error || r.summary}`);
    await go(page, 'categorize');
    await shot(page, `${S}-4a-categorize`);
    await go(page, 'transactions?filter=uncategorized');
    await shot(page, `${S}-4-transactions`);
    const open = await page.locator('.tx').count();
    note(S, 'info', `needs a category after import: ${open}`);
    if (open) {
      await page.locator('.tx').first().locator('.tx-cat').selectOption({ label: 'Misc Expense' });
      await page.waitForTimeout(1500);
      const undo = page.getByRole('button', { name: 'Undo' });
      if (await undo.isVisible()) { await undo.click(); await page.waitForTimeout(1000); note(S, 'info', `undo: ${await page.locator('.notice').first().innerText()}`); }
    }
    await go(page, 'budget');
    await page.getByRole('button', { name: 'Fill from my spending' }).click();
    await page.locator('.fill-list li, dialog .empty').first().waitFor();
    await shot(page, `${S}-5a-fill-budget`);
    await page.locator('dialog').getByRole('button', { name: 'Cancel' }).click();
    page.onDialog = (d) => d.accept('Home');
    await page.getByRole('button', { name: '+ Add group' }).click();
    await page.locator('.budget-items li').first().waitFor();
    await shot(page, `${S}-5-budget`);
    await go(page, 'networth');
    await page.getByRole('button', { name: '+ Update balances' }).click();
    await shot(page, `${S}-6-balances`);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await go(page, 'settings');
    await shot(page, `${S}-7-settings`);
    await go(page, 'dashboard');
    await page.waitForTimeout(1500);
    await shot(page, `${S}-8-dashboard-data`);
    // Anything wider than the screen?
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 2) note(S, 'bug', `page is ${overflow}px wider than the phone screen`);
    if (page.errors.length) note(S, 'bug', `browser errors: ${page.errors.join(' | ')}`);
    await browser.close();
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(scenarios);
for (const n of names) {
  try {
    await scenarios[n]();
  } catch (e) {
    note(n, 'bug', `scenario stopped: ${e.message.split('\n')[0]}`);
  } finally {
    await closeAll();
  }
}
console.log(`\n${log.filter((l) => l.kind !== 'info').length} issues/bugs noted`);
