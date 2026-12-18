import { normalizeDescription } from './merchant.js';

// Built-in rules for common US merchants, so a brand-new user's first import is
// mostly categorized. They are only used when none of the user's own rules match,
// and only for categories the user has (by name). [text in description, short name, category]
const STARTER = [
  // Paying a credit card or moving money between your own accounts: not spending.
  ['PAYMENT TO CHASE CARD', 'Credit card payment', 'Transfer'],
  ['CAPITAL ONE MOBILE PYMT', 'Credit card payment', 'Transfer'],
  ['CAPITAL ONE ONLINE PYMT', 'Credit card payment', 'Transfer'],
  ['CAPITAL ONE AUTOPAY', 'Credit card payment', 'Transfer'],
  ['DISCOVER E-PAYMENT', 'Credit card payment', 'Transfer'],
  ['AMEX EPAYMENT', 'Credit card payment', 'Transfer'],
  ['AMERICAN EXPRESS ACH PMT', 'Credit card payment', 'Transfer'],
  ['CITI AUTOPAY', 'Credit card payment', 'Transfer'],
  ['CITI CARD ONLINE', 'Credit card payment', 'Transfer'],
  ['ONLINE PMT', 'Credit card payment', 'Transfer'],
  ['CREDIT CARD PAYMENT', 'Credit card payment', 'Transfer'],
  ['CRD PAYMENT', 'Credit card payment', 'Transfer'],
  ['AUTOMATIC PAYMENT - THANK', 'Credit card payment', 'Transfer'],
  ['AUTOPAY PAYMENT', 'Credit card payment', 'Transfer'],
  ['PAYMENT THANK YOU', 'Credit card payment', 'Transfer'],
  ['ONLINE TRANSFER TO', 'Transfer', 'Transfer'],
  ['ONLINE TRANSFER FROM', 'Transfer', 'Transfer'],
  ['TRANSFER TO SAV', 'Transfer to savings', 'Transfer'],
  ['TRANSFER FROM SAV', 'Transfer from savings', 'Transfer'],
  ['TRANSFER FROM CHECKING', 'Transfer from checking', 'Transfer'],
  ['TRANSFER TO CHECKING', 'Transfer to checking', 'Transfer'],
  ['WITHDRAWAL TO CHECKING', 'Transfer to checking', 'Transfer'],
  // Income
  ['PAYROLL', 'Paycheck', 'Paycheck'],
  ['DIRECT DEP', 'Paycheck', 'Paycheck'],
  ['DIR DEP', 'Paycheck', 'Paycheck'],
  ['DIVIDEND', 'Dividend', 'Dividend'],
  ['INTEREST PAID', 'Interest', 'Dividend'],
  ['INTEREST EARNED', 'Interest', 'Dividend'],
  // Groceries
  ...['KROGER', 'ALDI', 'TRADER JOE', 'WHOLE FOODS', 'WHOLEFDS', 'PUBLIX', 'SAFEWAY', 'HY-VEE', 'HY VEE', 'FAREWAY', 'MEIJER', 'H-E-B', 'FOOD LION',
    'GIANT EAGLE', 'WEGMANS', 'SPROUTS', 'WINCO', 'COSTCO WHSE', 'SAMS CLUB', 'SAMSCLUB', 'WM SUPERCENTER', 'WAL-MART', 'WALMART', 'INSTACART', 'SHOPRITE', 'STOP & SHOP', 'HARRIS TEETER', 'RALPHS', 'VONS', 'JEWEL OSCO', 'SCHNUCKS']
    .map((p) => [p, p, 'Groceries']),
  // Restaurants
  ...['MCDONALD', 'CHIPOTLE', 'STARBUCKS', 'SUBWAY', 'WENDY', 'CHICK-FIL-A', 'TACO BELL', 'BURGER KING', 'DOMINO', 'PIZZA HUT', 'PANERA', 'DUNKIN',
    'DOORDASH', 'UBER EATS', 'GRUBHUB', 'OLIVE GARDEN', 'APPLEBEE', 'CULVERS', 'JIMMY JOHNS', 'FIVE GUYS', 'RAISING CANES', 'DAIRY QUEEN', 'SONIC DRIVE',
    'PANDA EXPRESS', 'ARBYS', 'POPEYES', 'JERSEY MIKES', 'BUFFALO WILD', 'TEXAS ROADHOUSE', 'CRACKER BARREL', 'QDOBA', 'NOODLES & CO']
    .map((p) => [p, p, 'Restaurants']),
  // Gas
  ...['SHELL OIL', 'SHELL SERVICE', 'EXXON', 'EXXONMOBIL', 'CHEVRON', 'BP#', 'MARATHON PETRO', 'SPEEDWAY', 'CASEYS', "CASEY'S", 'KWIK TRIP', 'KWIK STAR',
    'QUIKTRIP', 'QT ', 'CIRCLE K', 'SUNOCO', 'VALERO', 'WAWA', 'SHEETZ', 'PHILLIPS 66', 'CITGO', 'MOBIL ', 'MURPHY USA', 'LOVES', 'PILOT ']
    .map((p) => [p, p.replace(/[#\s]+$/, ''), 'Gas']),
  // Subscriptions & fun
  ...['NETFLIX', 'SPOTIFY', 'HULU', 'DISNEY PLUS', 'DISNEYPLUS', 'HBO MAX', 'PARAMOUNT+', 'PEACOCK', 'YOUTUBE PREMIUM', 'AMC THEATRES', 'CINEMARK',
    'REGAL CINEMAS', 'STEAMPOWERED', 'PLAYSTATION', 'XBOX', 'NINTENDO', 'TICKETMASTER', 'AUDIBLE']
    .map((p) => [p, p, 'Entertainment']),
  // Bills
  ...['SPECTRUM', 'COMCAST', 'XFINITY', 'DUKE ENERGY', 'AEP OHIO', 'DOMINION ENERGY', 'XCEL ENERGY', 'CONSUMERS ENERGY', 'PG&E', 'CON ED', 'MIDAMERICAN',
    'ALLIANT ENERGY', 'GEORGIA POWER', 'FPL ', 'COX COMM', 'OPTIMUM', 'CENTURYLINK', 'FRONTIER COMM']
    .map((p) => [p, p, 'Utilities']),
  ...['VERIZON', 'T-MOBILE', 'AT&T', 'ATT*', 'CRICKET WIRELESS', 'MINT MOBILE', 'VISIBLE', 'GOOGLE FI'].map((p) => [p, p.replace('*', ''), 'Phone']),
  ...['GEICO', 'STATE FARM', 'PROGRESSIVE', 'ALLSTATE', 'LIBERTY MUTUAL', 'USAA', 'FARMERS INS', 'NATIONWIDE', 'LEMONADE'].map((p) => [p, p, 'Insurance']),
  ...['JIFFY LUBE', 'AUTOZONE', "O'REILLY", 'OREILLY', 'ADVANCE AUTO', 'VALVOLINE', 'DISCOUNT TIRE', 'FIRESTONE', 'CAR WASH', 'DMV'].map((p) => [p, p, 'Auto']),
  ...['CVS', 'WALGREENS', 'RITE AID', 'PHARMACY'].map((p) => [p, p, 'Health']),
  ...['GREAT CLIPS', 'SUPERCUTS', 'SPORT CLIPS', 'ULTA', 'SEPHORA'].map((p) => [p, p, 'Personal Care']),
  ...['OLD NAVY', "KOHL'S", 'KOHLS', 'T J MAXX', 'TJ MAXX', 'T.J. MAXX', 'MARSHALLS', 'ROSS STORES', 'NIKE', 'H&M', 'FOREVER 21', 'AMERICAN EAGLE', 'FAMOUS FOOTWEAR', 'DSW ']
    .map((p) => [p, p, 'Clothing']),
  ...['HOME DEPOT', "LOWE'S", 'LOWES', 'IKEA', 'BED BATH', 'MENARDS', 'ACE HARDWARE', 'WAYFAIR'].map((p) => [p, p, 'Household']),
  ...['AMAZON', 'AMZN', 'TARGET', 'EBAY', 'ETSY', 'BEST BUY', 'DOLLAR GENERAL', 'DOLLAR TREE', 'USPS', 'UPS STORE'].map((p) => [p, p, 'Misc Expense']),
];

const LABELS = { 'WM SUPERCENTER': 'Walmart', 'WAL-MART': 'Walmart', WHOLEFDS: 'Whole Foods', SAMSCLUB: 'Sams Club', AMZN: 'Amazon', 'BP#': 'BP', 'ATT*': 'AT&T', DISNEYPLUS: 'Disney+', STEAMPOWERED: 'Steam' };
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s&'-])([a-z])/g, (m) => m.toUpperCase()).trim();

const RULES = STARTER.map(([pattern, label, category]) => ({
  pattern: normalizeDescription(pattern) + (pattern.endsWith(' ') ? ' ' : ''),
  payee: LABELS[pattern] || (label === pattern ? titleCase(label.replace(/[#*]+$/, '')) : label),
  category,
}));

/**
 * Best built-in match for a bank description, mapped to the user's own category
 * of the same name. Returns { category_id, payee } or null.
 */
export function starterMatch(description, categories) {
  const text = ` ${normalizeDescription(description)} `;
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  let best = null;
  for (const r of RULES) {
    const cat = byName.get(r.category.toLowerCase());
    if (!cat || !text.includes(r.pattern)) continue;
    if (!best || r.pattern.length > best.pattern.length) best = { ...r, category_id: cat.id };
  }
  return best && { category_id: best.category_id, payee: best.payee };
}
