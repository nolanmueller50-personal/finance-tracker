import { describe, expect, it } from 'vitest';
import { descriptionSimilarity, duplicateLevel, findDuplicates, matchExisting, shiftDate } from './duplicates.js';

let n = 0;
const tx = (date, amount, description, extra = {}) => ({ id: `t${++n}`, account_id: 'chk', date, amount, description, payee: '', category_id: null, note: '', import_batch_id: 'A', ...extra });

describe('duplicate transactions', () => {
  it('moves dates by days', () => {
    expect(shiftDate('2026-03-01', -4)).toBe('2026-02-25');
    expect(shiftDate('2026-12-30', 4)).toBe('2027-01-03');
  });

  it('compares bank descriptions', () => {
    expect(descriptionSimilarity('Sams Club #6568', 'SAMS  CLUB #6568')).toBe(1);
    expect(descriptionSimilarity('WITHDRAWAL DEBIT CARD VISA DEBIT SAMS CLUB #6568 SPRINGFIELD', 'SAMS CLUB #6568 SPRINGFIELD')).toBeGreaterThanOrEqual(0.9);
    expect(descriptionSimilarity('PENDING - TACO PALACE 221', 'TACO PALACE')).toBeGreaterThanOrEqual(0.5);
    expect(descriptionSimilarity('FUEL STOP 221', 'GROCERY MART')).toBe(0);
  });

  it('needs the same account and amount, close in time', () => {
    const a = tx('2026-11-02', -54.2, 'GROCERY MART');
    expect(duplicateLevel(a, { ...a, amount: -54.21 })).toBe(null);
    expect(duplicateLevel(a, { ...a, account_id: 'card' })).toBe(null);
    expect(duplicateLevel(a, { ...a, date: '2026-11-07' })).toBe(null);
    expect(duplicateLevel(a, { ...a, date: '2026-11-05' })).toBe('same');
    expect(duplicateLevel(a, { ...a, description: 'FUEL STOP', date: '2026-11-03' })).toBe('possible');
    expect(duplicateLevel(a, { ...a, description: 'FUEL STOP', date: '2026-11-04' })).toBe(null);
  });

  it('finds the overlap day of two statements, written differently the second time', () => {
    const list = [
      tx('2026-11-01', -10, 'START A'), tx('2026-12-02', -54.2, 'DEBIT CARD GROCERY MART #88'), // statement A: Nov 1 - Dec 2
      tx('2026-12-02', -54.2, 'GROCERY MART #88', { import_batch_id: 'B' }), tx('2026-12-20', -5, 'END B', { import_batch_id: 'B' }), // B: Dec 2 - Dec 20
    ];
    const [pair, ...rest] = findDuplicates(list);
    expect(rest).toEqual([]);
    expect(pair).toMatchObject({ likely: true, level: 'similar', apart: 0 });
    expect([pair.keep.id, pair.remove.id].sort()).toEqual([list[1].id, list[2].id].sort());
  });

  it('never pairs two identical charges from the same statement', () => {
    expect(findDuplicates([tx('2026-11-03', -4.5, 'COFFEE CART'), tx('2026-11-03', -4.5, 'COFFEE CART')])).toEqual([]);
  });

  it('catches a pending charge at the end of one statement that posted, reworded, in the next', () => {
    const list = [
      tx('2026-11-02', -1, 'A START'), tx('2026-12-01', -23.4, 'PENDING TACO PALACE'), // A: Nov 2 - Dec 1
      tx('2026-12-01', -9, 'B START', { import_batch_id: 'B' }), tx('2026-12-03', -23.4, 'TACO PALACE 221', { import_batch_id: 'B' }),
      tx('2026-12-30', -9, 'B END', { import_batch_id: 'B' }),
    ];
    expect(findDuplicates(list)).toMatchObject([{ likely: true, level: 'similar', apart: 2 }]);
  });

  it("doesn't call real repeat purchases on either side of where two statements meet likely", () => {
    const list = [
      tx('2026-11-01', -1, 'A START'), tx('2026-11-09', -4.5, 'COFFEE CART'), tx('2026-11-10', -1, 'A END'), // A: Nov 1-10
      tx('2026-11-10', -2, 'B START', { import_batch_id: 'B' }), tx('2026-11-11', -4.5, 'COFFEE CART', { import_batch_id: 'B' }), // B: Nov 10-30
      tx('2026-11-30', -2, 'B END', { import_batch_id: 'B' }),
    ];
    expect(findDuplicates(list).map((p) => p.likely)).toEqual([false]);
    expect(findDuplicates(list, { includePossible: false }).filter((p) => p.likely)).toEqual([]);
  });

  it('pairs a typed-in transaction with the imported one, keeping the one filled in more', () => {
    const typed = tx('2026-11-14', -142.75, 'City utilities', { import_batch_id: null, category_id: 'util', note: 'water + power' });
    const imported = tx('2026-11-16', -142.75, 'CITY UTILITIES ONLINE PMT');
    const [pair] = findDuplicates([tx('2026-11-01', -1, 'A START'), imported, typed, tx('2026-11-30', -1, 'A END')]);
    expect(pair).toMatchObject({ likely: true, keep: { id: typed.id }, remove: { id: imported.id }, apart: 2 });
  });

  it('pairs one to one: three charges and two copies leave one charge alone', () => {
    const list = [
      tx('2026-11-05', -20, 'GAS STATION 1'), tx('2026-11-05', -20, 'GAS STATION 1'),
      tx('2026-11-05', -20, 'GAS STATION 1', { import_batch_id: 'B' }),
    ];
    expect(findDuplicates(list)).toHaveLength(1);
  });

  it('ignores paychecks two weeks apart and weekly subscriptions', () => {
    const list = [
      tx('2026-11-05', 2400, 'ACME PAYROLL'), tx('2026-11-19', 2400, 'ACME PAYROLL', { import_batch_id: 'B' }),
      tx('2026-11-01', -9.99, 'STREAMING CO'), tx('2026-11-08', -9.99, 'STREAMING CO', { import_batch_id: 'B' }),
    ];
    expect(findDuplicates(list)).toEqual([]);
  });

  it('flags rows of a new file already saved under another description, only inside the dates the file covers', () => {
    const rows = [
      { accountKey: 'chk', date: '2026-12-02', amount: -54.2, description: 'GROCERY MART #88' }, // saved earlier as a pending charge
      { accountKey: 'chk', date: '2026-12-03', amount: -4.5, description: 'COFFEE CART' }, // a new coffee, not the one from Nov 29
      { accountKey: 'chk', date: '2026-12-05', amount: -38.1, description: 'FUEL STOP', duplicate: true }, // exact repeat, already handled
      { accountKey: 'chk', date: '2026-12-09', amount: -12, description: 'BOOK SHOP' },
    ];
    const saved = [
      tx('2026-12-01', -54.2, 'PENDING GROCERY MART #88'),
      tx('2026-11-29', -4.5, 'COFFEE CART'),
      tx('2026-12-07', -12, 'BOOK SHOP'), // inside the file's dates, same description, but two days off: a date change
    ];
    const found = matchExisting(rows, saved);
    expect([...found.keys()].sort()).toEqual([0, 3]);
    expect(found.get(0).description).toBe('PENDING GROCERY MART #88');
  });
});
