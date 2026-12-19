import { parseDate } from '../dates.js';
import { parseAmount } from '../money.js';

/**
 * Read OFX / QFX / QBO files (the "Quicken" / "Money" download most banks offer).
 * Works for both the old SGML style (unclosed tags) and the XML style.
 */
export function parseOfx(text) {
  const transactions = [];
  const blocks = text.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi) || [];
  for (const block of blocks) {
    const field = (name) => {
      const m = block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i'));
      return m ? decode(m[1].trim()) : '';
    };
    const date = parseDate(field('DTPOSTED').slice(0, 8), 'ymd');
    const amount = parseAmount(field('TRNAMT'));
    if (!date || amount === null) continue;
    const name = field('NAME') || field('PAYEE');
    const memo = field('MEMO');
    const description = memo && !name.includes(memo) ? `${name} ${memo}`.trim() : name || memo;
    transactions.push({
      date,
      amount,
      description: description || field('TRNTYPE'),
      checkNumber: field('CHECKNUM'),
    });
  }
  const acct = text.match(/<ACCTID>([^<\r\n]*)/i);
  return { transactions, accountHint: acct ? acct[1].trim().slice(-4) : '', endingBalance: ledgerBalance(text, transactions) };
}

/** The balance the bank reports (<LEDGERBAL>), as { amount, date }, or null. */
function ledgerBalance(text, transactions) {
  const block = text.match(/<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|<\/CCSTMTRS>|$)/i);
  if (!block) return null;
  const amount = parseAmount(block[1].match(/<BALAMT>([^<\r\n]*)/i)?.[1]?.trim());
  if (amount === null) return null;
  const asOf = parseDate((block[1].match(/<DTASOF>([^<\r\n]*)/i)?.[1] || '').trim().slice(0, 8), 'ymd');
  const last = transactions.map((t) => t.date).sort().at(-1);
  return { amount, date: asOf || last || null };
}

function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&quot;/g, '"');
}

export const looksLikeOfx = (text) => /<OFX>|OFXHEADER/i.test(text.slice(0, 2000));
