// Omfattande verifieringsskript för Lokal Bokföring:
//   Svit A — Alla beräkningar (moms, omvänd moms, import, fakturor,
//            balansekvation, periodfilter, skatt/egenavgifter, årsavslut, NE/INK2/SRU)
//   Svit B — Google Drive-synk (in-memory mock av Drive v3 API):
//            exakt fidelity, idempotens (ingen dubblering), konfliktskydd
//            (remote-newer, local-newer, different, empty-local), mutex mot
//            dubblettfiler samt AI-nyckelskydd.
//
// Kör: npm run test:verify

import 'fake-indexeddb/auto';
import {
  db, initializeDb, wipeBokforing, getIdentity, newIdentity, setIdentity,
  clearIdentity, bumpIdentity, getLatestPostTimestamp,
} from '../src/db';
import { splitVat, vatRows, reverseVat, reverseChargeRows, ReverseKind } from '../src/lib/vat';
import { calculateEgenavgifter, calcMomsLines, calcNELines, EGENAVGIFTER_RATE } from '../src/lib/tax';
import {
  invoiceTotals, createInvoice, registerPayment, cancelInvoice,
  getCompanySettings, saveCompanySettings,
} from '../src/lib/invoice';
import { seedDatabase, SEED_COMPANY } from '../src/seed';
import { splitByPeriod } from '../src/lib/period';
import { calcYearEnd, performYearEnd, RESULT_EXCLUDED_ACCOUNTS } from '../src/lib/yearEnd';
import { buildNeRows } from '../src/lib/declaration';
import { buildNeSruPackage } from '../src/lib/neSru';
import { buildInk2Rows, buildInk2SruPackage } from '../src/lib/ink2';
import { serialize, decodeLatin1 } from '../src/lib/sru';
import { buildBackupData, applyBackupData, computeBackupChecksum, verifyBackupIntegrity } from '../src/lib/backup';
import { getAiSettings, saveAiSettings } from '../src/lib/ai';
import { addAttachment } from '../src/lib/attachments';
import * as GDrive from '../src/lib/gdrive';

// ── Hjälpare ─────────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail = '') {
  if (cond) {
    console.log(`  ✓  ${label}`);
    passed++;
  } else {
    console.error(`  ✗  ${label}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

function approx(a: number, b: number, eps = 0.01): boolean {
  return Math.abs(a - b) <= eps;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ── In-memory mock av Google Drive v3 API ────────────────────────────────────

interface MockFile {
  id: string;
  name: string;
  content: string;
}

class MockDriveServer {
  files = new Map<string, MockFile>();
  private seq = 1;

  reset() {
    this.files.clear();
    this.seq = 1;
  }

  private jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  async handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const url = new URL(urlStr);

    // GET /drive/v3/files?spaces=appDataFolder&q=name='bokforing.json'
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/drive/v3/files' && method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      const nameMatch = /name='([^']+)'/.exec(q);
      const targetName = nameMatch?.[1];
      const matches = [...this.files.values()]
        .filter(f => !targetName || f.name === targetName)
        .map(f => ({ id: f.id, name: f.name }));
      return this.jsonResponse({ files: matches });
    }

    // GET /drive/v3/files/:id?alt=media
    const dlMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (url.hostname === 'www.googleapis.com' && dlMatch && method === 'GET' && url.searchParams.get('alt') === 'media') {
      const file = this.files.get(dlMatch[1]);
      if (!file) return this.jsonResponse({ error: 'not found' }, 404);
      return new Response(file.content, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // POST /upload/drive/v3/files?uploadType=multipart
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const form = init?.body as FormData;
      const metaBlob = form.get('metadata') as Blob;
      const fileBlob = form.get('file') as Blob;
      const meta = JSON.parse(await metaBlob.text()) as { name: string };
      const content = await fileBlob.text();
      const id = `file-${this.seq++}`;
      this.files.set(id, { id, name: meta.name, content });
      return this.jsonResponse({ id, name: meta.name }, 200);
    }

    // PATCH /upload/drive/v3/files/:id?uploadType=multipart
    const patchMatch = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (url.hostname === 'www.googleapis.com' && patchMatch && method === 'PATCH') {
      const id = patchMatch[1];
      const existing = this.files.get(id);
      if (!existing) return this.jsonResponse({ error: 'not found' }, 404);
      const form = init?.body as FormData;
      const fileBlob = form.get('file') as Blob;
      const content = await fileBlob.text();
      this.files.set(id, { ...existing, content });
      return this.jsonResponse({ id, name: existing.name }, 200);
    }

    return this.jsonResponse({ error: `Unhandled mock request: ${method} ${urlStr}` }, 500);
  }
}

// ── Svit A: Beräkningar ──────────────────────────────────────────────────────

async function runCalculationSuite() {
  console.log('\n════════════════════════════════════════════════════════');
  console.log(' SVIT A — Beräkningar (moms, fakturor, skatt, SRU)');
  console.log('════════════════════════════════════════════════════════\n');

  // A1. Dubbelbokföring & momssplit
  console.log('── A1. Momssplit & vatRows ────────────────────────────');
  const amounts = [100, 99.99, 1234.56, 10000, 0.01];
  const rates = [0, 6, 12, 25];
  let splitOk = true;
  let balanceOk = true;
  for (const gross of amounts) {
    for (const rate of rates) {
      const s = splitVat(gross, rate);
      if (!approx(r2(s.net + s.vat), gross, 0.001)) splitOk = false;
      for (const dir of ['in', 'out'] as const) {
        const rows = vatRows(gross, rate, dir);
        const sum = rows.reduce((acc, row) => acc + (row.debit - row.credit), 0);
        if (!Number.isFinite(sum) || Math.abs(sum) > 0.005) balanceOk = false;
      }
    }
  }
  assert(splitOk, 'A1: net + vat === gross för alla belopp och momssatser (0/6/12/25 %)');
  assert(balanceOk, 'A1: vatRows balanserar (summa = 0) för in/ut och alla satser');
  assert(splitVat(1250, 25).vat === 250 && splitVat(1250, 25).net === 1000, 'A1: 1 250 kr @ 25 % → moms 250, netto 1 000');
  assert(splitVat(1120, 12).vat === 120 && splitVat(1120, 12).net === 1000, 'A1: 1 120 kr @ 12 % → moms 120, netto 1 000');
  assert(splitVat(1060, 6).vat === 60 && splitVat(1060, 6).net === 1000, 'A1: 1 060 kr @ 6 % → moms 60, netto 1 000');

  // A2. Omvänd skattskyldighet & importmoms + momsdeklarationens rutor
  console.log('\n── A2. Omvänd skattskyldighet, import & calcMomsLines ─');
  const revKinds: ReverseKind[] = ['eu-service', 'non-eu-service', 'eu-goods', 'non-eu-goods'];
  let revBalOk = true;
  let revNetZeroOk = true;
  for (const kind of revKinds) {
    for (const rate of [25, 12, 6] as const) {
      const rows = reverseChargeRows(1000, rate, kind).map(r => ({
        accountId: r.accountId,
        amount: r.debit - r.credit,
      }));
      const sum = rows.reduce((a, r) => a + r.amount, 0);
      if (Math.abs(sum) > 0.005) revBalOk = false;
      const vatOut = rows.filter(r => r.accountId >= 2614 && r.accountId <= 2636).reduce((a, r) => a + r.amount, 0);
      const vatIn = rows.filter(r => r.accountId === 2645).reduce((a, r) => a + r.amount, 0);
      if (!approx(vatOut + vatIn, 0, 0.001)) revNetZeroOk = false;
      if (reverseVat(1000, rate) !== rate * 10) revNetZeroOk = false;
    }
  }
  assert(revBalOk, 'A2: alla 4 lägen × 3 satser balanserar (summa = 0)');
  assert(revNetZeroOk, 'A2: utgående förvärvs-/importmoms och 2645 tar ut varandra exakt');

  const toTx = (voucherId: number, rows: ReturnType<typeof reverseChargeRows>) =>
    rows.map(r => ({ voucherId, accountId: r.accountId, amount: r.debit - r.credit }));

  // Bygg syntetiska transaktioner som träffar alla rutor 05–62
  const momsTxs = [
    // Försäljning: 1000 @ 25%, 1000 @ 12%, 1000 @ 6%
    { voucherId: 1, accountId: 1930, amount: 3430 },
    { voucherId: 1, accountId: 3000, amount: -1000 },
    { voucherId: 1, accountId: 2610, amount: -250 },
    { voucherId: 1, accountId: 3001, amount: -1000 },
    { voucherId: 1, accountId: 2620, amount: -120 },
    { voucherId: 1, accountId: 3002, amount: -1000 },
    { voucherId: 1, accountId: 2630, amount: -60 },
    // Vanligt inköp (ingående moms 2640 = 100)
    { voucherId: 2, accountId: 5410, amount: 400 },
    { voucherId: 2, accountId: 2640, amount: 100 },
    { voucherId: 2, accountId: 1930, amount: -500 },
    // EU-vara 25 % (ruta 20=1000, 30=250)
    ...toTx(3, reverseChargeRows(1000, 25, 'eu-goods')),
    // EU-tjänst 12 % (ruta 21=500, 31=60)
    ...toTx(4, reverseChargeRows(500, 12, 'eu-service')),
    // Tjänst utanför EU 6 % (ruta 22=200, 32=12)
    ...toTx(5, reverseChargeRows(200, 6, 'non-eu-service')),
    // Varuimport utanför EU 25% + 12% + 6%
    ...toTx(6, reverseChargeRows(1000, 25, 'non-eu-goods')),
    ...toTx(7, reverseChargeRows(1000, 12, 'non-eu-goods')),
    ...toTx(8, reverseChargeRows(1000, 6, 'non-eu-goods')),
  ];
  const m = calcMomsLines(momsTxs);
  assert(m.box05 === 3000 && m.box10 === 250 && m.box11 === 120 && m.box12 === 60,
    'A2: moms rutor 05/10/11/12 exakta');
  assert(m.box20 === 1000 && m.box21 === 500 && m.box22 === 200,
    'A2: moms rutor 20/21/22 exakta');
  assert(m.box30 === 250 && m.box31 === 60 && m.box32 === 12,
    'A2: moms rutor 30/31/32 exakta');
  assert(m.box50 === 3000 && m.box60 === 250 && m.box61 === 120 && m.box62 === 60,
    'A2: moms rutor 50/60/61/62 exakta');
  // 2640 = 100; 2645 = 250 + 60 + 12 + 250 + 120 + 60 = 752 → totalt 852
  assert(m.box48 === 852, 'A2: moms ruta 48 exakt (852)', `fick ${m.box48}`);
  // box49 = (250+120+60) + (250+60+12) + (250+120+60) - 852 = 330
  assert(m.box49 === 330, 'A2: moms ruta 49 exakt (330)', `fick ${m.box49}`);

  // A3. Fakturering
  console.log('\n── A3. Fakturering (fakturametoden & kontantmetoden) ───');
  await wipeBokforing();
  await initializeDb();
  const multiRows = [
    { description: 'Tjänst 25%', qty: 2, unitPrice: 500, vatRate: 25 as const }, // net 1000, vat 250
    { description: 'Bok 12%', qty: 1, unitPrice: 1000, vatRate: 12 as const },   // net 1000, vat 120
    { description: 'Kurs 6%', qty: 1, unitPrice: 1000, vatRate: 6 as const },   // net 1000, vat 60
    { description: 'Utlägg 0%', qty: 1, unitPrice: 500, vatRate: 0 as const },  // net 500, vat 0
  ];
  const tot = invoiceTotals(multiRows);
  assert(tot.netTotal === 3500 && tot.vatTotal === 430 && tot.grossTotal === 3930 && tot.groups.length === 4,
    'A3: multi-rate fakturasummor exakta (3500 + 430 = 3930)');

  const inv1 = await createInvoice({
    date: '2025-02-01', dueDate: '2025-03-03', customerName: 'Kund 1',
    rows: multiRows, method: 'faktura',
  });
  await registerPayment(inv1.id!, '2025-02-15');
  const inv1Txs = await db.transactions.toArray();
  const bal1510AfterPay = inv1Txs.filter(t => t.accountId === 1510).reduce((a, t) => a + t.amount, 0);
  const bal1930AfterPay = inv1Txs.filter(t => t.accountId === 1930).reduce((a, t) => a + t.amount, 0);
  assert(approx(bal1510AfterPay, 0) && approx(bal1930AfterPay, 3930),
    'A3: fakturametoden skapande+betalning nollar 1510 och ökar 1930 med brutto');

  const inv2 = await createInvoice({
    date: '2025-03-01', dueDate: '2025-03-31', customerName: 'Kund 2',
    rows: [{ description: 'Test', qty: 1, unitPrice: 1000, vatRate: 25 }], method: 'faktura',
  });
  await cancelInvoice(inv2.id!, '2025-03-05');
  const inv2Txs = (await db.transactions.toArray()).filter(
    t => t.voucherId === inv2.createdVoucherId || t.voucherId === (inv2.createdVoucherId! + 1),
  );
  const inv2Net1510 = inv2Txs.filter(t => t.accountId === 1510).reduce((a, t) => a + t.amount, 0);
  assert(approx(inv2Net1510, 0), 'A3: makulerad faktura vänder 1510 till exakt 0');

  const vCountBeforeCash = await db.vouchers.count();
  const inv3 = await createInvoice({
    date: '2025-04-01', dueDate: '2025-05-01', customerName: 'Kund 3',
    rows: [{ description: 'Kontant', qty: 1, unitPrice: 1000, vatRate: 25 }], method: 'kontant',
  });
  const vCountAfterCashCreate = await db.vouchers.count();
  await registerPayment(inv3.id!, '2025-04-10');
  const vCountAfterCashPay = await db.vouchers.count();
  assert(vCountAfterCashCreate === vCountBeforeCash && vCountAfterCashPay === vCountBeforeCash + 1,
    'A3: kontantmetoden bokför först vid betalning');
  assert(inv1.number === 1 && inv2.number === 2 && inv3.number === 3,
    'A3: fakturanummerserie är strikt monoton (1, 2, 3)');

  // A4. Balansekvation & periodfiltrering på komplett 2025-seed
  console.log('\n── A4. Balansekvation & periodfiltrering (seed 2025) ──');
  await seedDatabase();
  const allAccounts = await db.accounts.toArray();
  const allVouchers = await db.vouchers.toArray();
  const allTxs = await db.transactions.toArray();
  const accType = new Map(allAccounts.map(a => [a.id, a.type]));

  // Varje verifikation ska balansera
  let badVouchers = 0;
  for (const v of allVouchers) {
    const sum = allTxs.filter(t => t.voucherId === v.id).reduce((s, t) => s + t.amount, 0);
    if (Math.abs(sum) >= 0.005) badVouchers++;
  }
  assert(badVouchers === 0, `A4: samtliga ${allVouchers.length} verifikationer balanserar (diff < 0,005 kr)`);

  // Grundläggande balansekvation: Tillgångar = Skulder + EK + Årets resultat
  const balByType = (type: string, exclude = new Set<number>()) =>
    allTxs
      .filter(t => accType.get(t.accountId) === type && !exclude.has(t.accountId))
      .reduce((s, t) => s + t.amount, 0);
  const assets = balByType('asset');
  const liabilities = -balByType('liability');
  const equity = -balByType('equity');
  const revenue = -balByType('revenue');
  const expenses = balByType('expense', RESULT_EXCLUDED_ACCOUNTS);
  const netResult = revenue - expenses;
  assert(approx(assets, liabilities + equity + netResult, 0.01),
    'A4: balansekvation håller (Tillgångar = Skulder + EK + Resultat)',
    `assets=${r2(assets)}, RHS=${r2(liabilities + equity + netResult)}`);

  // Periodfiltrering
  const q1 = splitByPeriod(allVouchers, allTxs, { year: 2025, quarter: 1 });
  const fy = splitByPeriod(allVouchers, allTxs, { year: 2025 });
  assert(q1.inPeriod.length > 0 && q1.inPeriod.length <= fy.inPeriod.length,
    'A4: periodfilter Q1 ⊆ helår 2025');
  assert(q1.throughEnd.length >= q1.inPeriod.length,
    'A4: balansräkningens throughEnd >= resultaträkningens inPeriod');

  // A5. Egenavgifter
  console.log('\n── A5. Skatt & egenavgifter ───────────────────────────');
  assert(calculateEgenavgifter(100000, 'full') === r2(100000 * EGENAVGIFTER_RATE.full),
    'A5: egenavgifter hel sats (28,97 %) exakt');
  assert(calculateEgenavgifter(100000, 'young') === r2(100000 * EGENAVGIFTER_RATE.young),
    'A5: egenavgifter ung sats (14,89 %) exakt');
  assert(calculateEgenavgifter(100000, 'senior') === r2(100000 * EGENAVGIFTER_RATE.senior),
    'A5: egenavgifter senior sats (14,88 %) exakt');
  assert(calculateEgenavgifter(0, 'full') === 0 && calculateEgenavgifter(-50000, 'full') === 0,
    'A5: noll eller negativt resultat → 0 kr egenavgifter');
  const schablonNet = 100000 * 0.75; // 25 % schablonavdrag
  assert(calculateEgenavgifter(schablonNet, 'full') === r2(75000 * 0.2897),
    'A5: 25 % schablonavdrag-underlag beräknas exakt');

  // A6. Årsavslut
  console.log('\n── A6. Årsavslut 2025 ─────────────────────────────────');
  const preview = calcYearEnd(allVouchers, allTxs, 2025);
  assert(!preview.alreadyClosed && preview.hasAnything, 'A6: förhandsvisning av årsavslut 2025 redo');
  const createdCount = await performYearEnd(2025);
  assert(createdCount === 2, 'A6: årsavslut skapar 2 verifikat (31/12 + 1/1)');

  const postCloseVouchers = await db.vouchers.toArray();
  const postCloseTxs = await db.transactions.toArray();
  const neAfterClose = calcNELines(postCloseTxs);
  assert(approx(neAfterClose.aretsResultat, netResult, 0.01),
    'A6: NE-resultat 2025 påverkas inte av 8999-disposition');

  let doubleCloseBlocked = false;
  try { await performYearEnd(2025); } catch { doubleCloseBlocked = true; }
  assert(doubleCloseBlocked, 'A6: dubbelårsavslut för 2025 blockeras');

  // Verifiera att även post-avslut-verifikaten balanserar
  const closingVouchers = postCloseVouchers.filter(v => v.description.startsWith('Årsavslut 2025'));
  let closingBalOk = true;
  for (const cv of closingVouchers) {
    const s = postCloseTxs.filter(t => t.voucherId === cv.id).reduce((a, t) => a + t.amount, 0);
    if (Math.abs(s) >= 0.005) closingBalOk = false;
  }
  assert(closingBalOk, 'A6: årsavslutets verifikat balanserar exakt');

  // A7. Deklarationer & SRU (NE + INK2)
  console.log('\n── A7. Deklarationer & SRU (NE + INK2) ────────────────');
  const neRows = buildNeRows(allVouchers, allTxs, 2025);
  const r11 = neRows.find(r => r.id === 'R11');
  const r43 = neRows.find(r => r.id === 'R43');
  const r47 = neRows.find(r => r.id === 'R47');
  assert(
    r11 !== undefined && r43 !== undefined && r47 !== undefined &&
    Math.abs((r11.value - r43.value) - r47.value) <= 1 &&
    Math.abs(r47.value - Math.round(netResult)) <= 2,
    'A7: NE R11 − R43 (egenavgifter) = R47 stämmer med huvudbokens nettoresultat',
    `R11=${r11?.value}, R43=${r43?.value}, R47=${r47?.value}, ledger=${Math.round(netResult)}`,
  );
  const nePkg = buildNeSruPackage({
    taxYear: 2025, rows: neRows, company: SEED_COMPANY,
    createdAt: { date: '20251231', time: '235959' },
    program: { name: 'LokalBokforing', version: '2.0' },
  });
  const neFiles = serialize(nePkg);
  const neBlanketterText = decodeLatin1(neFiles.blanketter);
  assert(neFiles.info.length > 0 && neFiles.blanketter.length > 0 && neBlanketterText.includes('#BLANKETT NE-'),
    'A7: NE SRU serialiserar giltig INFO.SRU + BLANKETTER.SRU');

  // NE balansräkning på enskild-firma-seed: B9 (97 850) = B10 (−5 000) + B14 (43 036) + R47 (59 814)
  const b9 = neRows.find(r => r.id === 'B9')?.value ?? 0;
  const b10 = neRows.find(r => r.id === 'B10')?.value ?? 0;
  const b14 = neRows.find(r => r.id === 'B14')?.value ?? 0;
  assert(Math.abs(b9 - (b10 + b14 + (r47?.value ?? 0))) <= 2,
    'A7: NE balansräkning (B9 = B10 + B14 + R47)',
    `B9=${b9}, B10=${b10}, B14=${b14}, R47=${r47?.value}`);

  // INK2R testas med riktiga AB-konton (2081 Aktiekapital i stället för enskild firmas 2013/2018)
  const abVouchers = [
    { id: 1, date: '2025-01-02', description: 'Aktiekapital', created_at: 1 },
    { id: 2, date: '2025-03-10', description: 'AB Försäljning', created_at: 2 },
    { id: 3, date: '2025-04-05', description: 'AB Inköp', created_at: 3 },
  ];
  const abTxs = [
    { voucherId: 1, accountId: 1930, amount: 25000 },
    { voucherId: 1, accountId: 2081, amount: -25000 },
    { voucherId: 2, accountId: 1930, amount: 12500 },
    { voucherId: 2, accountId: 3000, amount: -10000 },
    { voucherId: 2, accountId: 2610, amount: -2500 },
    { voucherId: 3, accountId: 5410, amount: 2000 },
    { voucherId: 3, accountId: 2640, amount: 500 },
    { voucherId: 3, accountId: 1930, amount: -2500 },
  ];
  const ink2Rows = buildInk2Rows(abVouchers, abTxs, 2025);
  const ink2Assets = ink2Rows.find(r => r.id === 'TS')?.value ?? null;
  const ink2EqLiab = ink2Rows.find(r => r.id === 'ES')?.value ?? null;
  assert(ink2Assets === 35000 && ink2EqLiab === 35000,
    'A7: INK2R balansräkning för AB (TS === ES === 35 000 kr)',
    `TS=${ink2Assets}, ES=${ink2EqLiab}`);
  const ink2Pkg = buildInk2SruPackage({
    taxYear: 2025, rows: ink2Rows, company: SEED_COMPANY,
    createdAt: { date: '20251231', time: '235959' },
    program: { name: 'LokalBokforing', version: '2.0' },
  });
  const ink2Files = serialize(ink2Pkg);
  const ink2BlanketterText = decodeLatin1(ink2Files.blanketter);
  assert(ink2Files.info.length > 0 && ink2BlanketterText.includes('#BLANKETT INK2R-'),
    'A7: INK2R SRU serialiserar giltig INFO.SRU + BLANKETTER.SRU');
}

// ── Svit B: Google Drive DB-synk ─────────────────────────────────────────────

async function runDriveSyncSuite() {
  console.log('\n════════════════════════════════════════════════════════');
  console.log(' SVIT B — Google Drive DB-synk (konflikter & idempotens)');
  console.log('════════════════════════════════════════════════════════\n');

  const mockDrive = new MockDriveServer();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => mockDrive.handle(input, init);
  GDrive._setSessionForTest('mock-oauth-token');

  try {
    // Förbered seed + bilaga + företagsinställningar
    await wipeBokforing();
    await clearIdentity();
    await seedDatabase();
    await newIdentity();
    const firstVoucher = (await db.vouchers.toArray())[0];
    const attBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 42, 99]);
    await addAttachment(firstVoucher.id!, new File([attBytes], 'kvitto-sync.png', { type: 'image/png' }));
    const companyBefore = await getCompanySettings();

    const snapCounts = async () => ({
      accounts: await db.accounts.count(),
      vouchers: await db.vouchers.count(),
      transactions: await db.transactions.count(),
      invoices: await db.invoices.count(),
      attachments: await db.attachments.count(),
      declarations: await db.declarations.count(),
      customers: await db.customers.count(),
      nextInvoiceNumber: (await getCompanySettings()).nextInvoiceNumber,
    });

    const baseCounts = await snapCounts();

    // B1. Push → Wipe → Pull exakt fidelity
    console.log('── B1. Push → Wipe → Pull (exakt fidelity) ────────────');
    const p1 = await GDrive.push();
    assert(p1.ok && mockDrive.files.size === 1, 'B1: första push lyckas och skapar exakt 1 Drive-fil');

    await wipeBokforing();
    await clearIdentity();
    assert((await db.vouchers.count()) === 0, 'B1: lokal databas tömd före pull');

    const pull1 = await GDrive.pull();
    assert(pull1.ok, 'B1: pull till tom lokal DB lyckas');
    const afterPull1 = await snapCounts();
    assert(JSON.stringify(afterPull1) === JSON.stringify(baseCounts),
      'B1: alla tabellräknare och nextInvoiceNumber matchar exakt efter wipe+pull',
      `before=${JSON.stringify(baseCounts)}, after=${JSON.stringify(afterPull1)}`);
    const restoredAtt = (await db.attachments.toArray()).find(a => a.name === 'kvitto-sync.png');
    assert(!!restoredAtt, 'B1: kvitto-sync.png finns kvar efter Drive-synk');
    const restoredBytes = new Uint8Array(restoredAtt!.data);
    assert(restoredBytes.length === attBytes.length && attBytes.every((b, i) => restoredBytes[i] === b),
      'B1: bilagans ArrayBuffer är bit-för-bit identisk efter Drive-synk');
    assert((await getCompanySettings()).name === companyBefore.name,
      'B1: företagsuppgifter bevaras efter Drive-synk');

    // B2. Upprepad pull/push idempotens (ingen dubblering!)
    console.log('\n── B2. Idempotens (ingen dubblering vid upprepning) ───');
    await GDrive.pull();
    await GDrive.pull();
    await GDrive.pull();
    await GDrive.push();
    await GDrive.pull();
    await GDrive.push();
    await GDrive.pull();
    const afterRepeat = await snapCounts();
    assert(JSON.stringify(afterRepeat) === JSON.stringify(baseCounts),
      'B2: 3× pull + push/pull-cykler ger exakt samma antal poster (noll dubblering)');
    assert(mockDrive.files.size === 1, 'B2: exakt 1 bokforing.json på Drive efter upprepade push');

    // B3. Flerenhets-konflikt: remote-newer skyddar mot överskrivning
    console.log('\n── B3. Konfliktskydd: remote-newer ────────────────────');
    const staleBackup = await buildBackupData();
    const staleIdentity = (await getIdentity())!;

    // Device B lägger till en verifikation och pushar (revision + 1)
    const vidB = await db.vouchers.add({
      date: '2025-12-20', description: 'Device B post', created_at: Date.now(),
    }) as number;
    await db.transactions.bulkAdd([
      { voucherId: vidB, accountId: 5410, amount: 500 },
      { voucherId: vidB, accountId: 1930, amount: -500 },
    ]);
    const pB = await GDrive.push();
    assert(pB.ok, 'B3: Device B push lyckas');

    // Återställ Device A:s äldre snapshot och försök pusha → ska blockeras!
    await applyBackupData(staleBackup);
    await setIdentity(staleIdentity);
    const stalePush = await GDrive.push();
    assert(!stalePush.ok && stalePush.conflict === 'remote-newer',
      'B3: gammal Device A-push blockeras med conflict="remote-newer"');

    // Kontrollera att Device B:s post fortfarande finns kvar på Drive
    const remoteFileAfterStale = [...mockDrive.files.values()][0];
    const remoteParsed = JSON.parse(remoteFileAfterStale.content);
    assert(remoteParsed.vouchers.some((v: { description: string }) => v.description === 'Device B post'),
      'B3: Device B:s post finns kvar orörd på Google Drive');

    // Device A hämtar från Drive → får alla poster utan dubblering
    const pullSync = await GDrive.pull();
    assert(pullSync.ok, 'B3: Device A hämtar nyare version från Drive');
    assert((await db.vouchers.count()) === baseCounts.vouchers + 1,
      'B3: Device A har nu exakt N+1 verifikationer (inkl. Device B)');

    // B4. Konfliktskydd: local-newer blockerar pull()
    console.log('\n── B4. Konfliktskydd: local-newer ─────────────────────');
    const vidLocal = await db.vouchers.add({
      date: '2025-12-21', description: 'Lokal ny post', created_at: Date.now(),
    }) as number;
    await db.transactions.bulkAdd([
      { voucherId: vidLocal, accountId: 5410, amount: 250 },
      { voucherId: vidLocal, accountId: 1930, amount: -250 },
    ]);
    await bumpIdentity();
    const blockedPull = await GDrive.pull();
    assert(!blockedPull.ok && blockedPull.conflict === 'local-newer',
      'B4: pull() blockeras med conflict="local-newer" när lokal DB är nyare');
    assert((await db.vouchers.toArray()).some(v => v.description === 'Lokal ny post'),
      'B4: lokal ny post bevaras och skrivs inte över');

    // Synka upp så Drive åter är i fas
    const pushLocalNew = await GDrive.push();
    assert(pushLocalNew.ok, 'B4: push() av lokal nyare version lyckas');

    // B5. Konfliktskydd: different dbId
    console.log('\n── B5. Konfliktskydd: different dbId ──────────────────');
    const remoteBeforeDiff = [...mockDrive.files.values()][0].content;
    await newIdentity(); // nytt unikt dbId
    const diffPush = await GDrive.push();
    const diffPull = await GDrive.pull();
    assert(!diffPush.ok && diffPush.conflict === 'different',
      'B5: push() blockeras vid annat dbId');
    assert(!diffPull.ok && diffPull.conflict === 'different',
      'B5: pull() blockeras vid annat dbId');
    assert([...mockDrive.files.values()][0].content === remoteBeforeDiff,
      'B5: Drive-filen ändrades inte vid dbId-konflikt');
    const forcedPull = await GDrive.pull({ force: true });
    assert(forcedPull.ok, 'B5: pull({ force: true }) lyckas vid uttryckligt tvång');

    // B6. Konfliktskydd: empty-local (samma dbId & revision, men 0 verifikationer lokalt)
    console.log('\n── B6. Konfliktskydd: empty-local ─────────────────────');
    const idNow = (await getIdentity())!;
    await wipeBokforing();
    await setIdentity(idNow);
    const emptyPush = await GDrive.push();
    assert(!emptyPush.ok && emptyPush.conflict === 'empty-local',
      'B6: tom lokal DB blockeras från att skriva över Drive-data');
    const recoverPull = await GDrive.pull();
    assert(recoverPull.ok && (await db.vouchers.count()) === baseCounts.vouchers + 2,
      'B6: återhämtning via pull() återställer alla verifikationer');

    // B7. Mutex mot samtidiga push() (inga dubblettfiler)
    console.log('\n── B7. Concurrency mutex ──────────────────────────────');
    mockDrive.reset();
    const results = await Promise.all([GDrive.push(), GDrive.push(), GDrive.push()]);
    assert(mockDrive.files.size === 1, 'B7: samtidiga push() skapar exakt 1 bokforing.json på Drive');
    assert(results.filter(r => r.ok).length === 1, 'B7: endast en av samtidiga push() går igenom');

    // B8. AI-nyckelskydd i Drive-synk
    console.log('\n── B8. AI-nyckelskydd i Drive-synk ────────────────────');
    const SECRET_KEY = 'AIzaSyDriveSyncSecret123456';
    await saveAiSettings({ apiKey: SECRET_KEY, validatedAt: '2026-12-30' });
    const aiPush = await GDrive.push();
    assert(aiPush.ok, 'B8: push() med lokal AI-nyckel lyckas');
    const driveJson = [...mockDrive.files.values()][0].content;
    assert(!driveJson.includes(SECRET_KEY) && !driveJson.includes('"key": "ai"'),
      'B8: Drive-JSON innehåller inte AI-nyckeln');

    // Manipulera Drive-filen och försök injicera en annan AI-nyckel + höj revisionen
    const f = [...mockDrive.files.values()][0];
    const tampered = JSON.parse(f.content);
    tampered.revision = (tampered.revision ?? 0) + 1;
    tampered.settings = [...(tampered.settings ?? []), { key: 'ai', value: { apiKey: 'ATTACKER-KEY', validatedAt: '2026-01-01' } }];
    tampered.checksum = computeBackupChecksum(tampered);
    mockDrive.files.set(f.id, { ...f, content: JSON.stringify(tampered) });

    const aiPull = await GDrive.pull();
    assert(aiPull.ok, 'B8: pull() av manipulerad Drive-fil lyckas (utan att ta över ai-setting)');
    assert((await getAiSettings()).apiKey === SECRET_KEY,
      'B8: lokal AI-nyckel skyddas och skrivs inte över av Drive-data');

    // B9. Obligatoriska tidsstämplar (created_at + updated_at) på ALLA poster
    console.log('\n── B9. Obligatoriska tidsstämplar på alla poster ──────');
    const [accs, vs, txs, invs, atts, decs, custs] = await Promise.all([
      db.accounts.toArray(),
      db.vouchers.toArray(),
      db.transactions.toArray(),
      db.invoices.toArray(),
      db.attachments.toArray(),
      db.declarations.toArray(),
      db.customers.toArray(),
    ]);
    const hasStamps = (rows: Array<{ created_at?: number; updated_at?: number }>) =>
      rows.every(r =>
        typeof r.created_at === 'number' && Number.isFinite(r.created_at) &&
        typeof r.updated_at === 'number' && Number.isFinite(r.updated_at) &&
        r.updated_at >= r.created_at,
      );
    assert(
      accs.length > 0 && vs.length > 0 && txs.length > 0 &&
      hasStamps(accs) && hasStamps(vs) && hasStamps(txs) &&
      hasStamps(invs) && hasStamps(atts) && hasStamps(decs) && hasStamps(custs),
      'B9: samtliga poster i alla 7 tabeller har giltig created_at och updated_at',
    );
    const sampleV = vs[0];
    await db.vouchers.update(sampleV.id!, { description: `${sampleV.description} (uppdaterad)` });
    const updatedV = (await db.vouchers.get(sampleV.id!))!;
    assert(
      typeof updatedV.updated_at === 'number' && updatedV.updated_at >= updatedV.created_at,
      'B9: updated_at uppdateras och är >= created_at vid ändring',
    );
    // Återställ beskrivningen så efterföljande tester är rena
    await db.vouchers.update(sampleV.id!, { description: sampleV.description });
    const latestTs = await getLatestPostTimestamp();
    assert(latestTs > 0, 'B9: getLatestPostTimestamp() returnerar senaste post-tidsstämpel');

    // B10. Tidsstämpel-konfliktskydd vid samma revision
    console.log('\n── B10. Tidsstämpel-konfliktskydd (samma revision) ────');
    const verifiedPush = await GDrive.push();
    assert(verifiedPush.ok && verifiedPush.verified === true,
      'B10: verifierad push() lyckas och returnerar verified=true');
    assert(!GDrive.getState().hasUnsyncedChanges && GDrive.getState().verified,
      'B10: hasUnsyncedChanges=false och verified=true efter verifierad push');

    // Lägg till en ny lokal post UTAN att höja revisionen (samma revision som Drive)
    const futureTs = Date.now() + 60_000;
    const vidTs = await db.vouchers.add({
      date: '2025-12-22', description: 'Tidsstämpel-konfliktpost',
      created_at: futureTs, updated_at: futureTs,
    }) as number;
    await db.transactions.bulkAdd([
      { voucherId: vidTs, accountId: 5410, amount: 100, created_at: futureTs, updated_at: futureTs },
      { voucherId: vidTs, accountId: 1930, amount: -100, created_at: futureTs, updated_at: futureTs },
    ]);
    assert(GDrive.getState().hasUnsyncedChanges,
      'B10: lokal DB-mutation sätter hasUnsyncedChanges=true omedelbart');
    const tsBlockedPull = await GDrive.pull();
    assert(!tsBlockedPull.ok && tsBlockedPull.conflict === 'local-newer',
      'B10: pull() blockeras när lokal post har nyare tidsstämpel på samma revision');

    // Synka upp så vi är i fas igen
    const tsPushOk = await GDrive.push();
    assert(tsPushOk.ok && tsPushOk.verified === true, 'B10: push() synkar upp tidsstämpel-posten');

    // B11. Checksumma, read-back-verifiering och skydd mot korrupt Drive-data
    console.log('\n── B11. Read-back-verifiering & korruptionsskydd ──────');
    const goodFile = [...mockDrive.files.values()][0];
    const goodParsed = JSON.parse(goodFile.content);
    assert(typeof goodParsed.checksum === 'string' && goodParsed.checksum.length === 16,
      'B11: Drive-filen innehåller en 64-bitars integritetskontrollsumma');
    assert(verifyBackupIntegrity(goodParsed).ok,
      'B11: verifyBackupIntegrity() godkänner orörd Drive-fil');

    const countBeforeCorrupt = await db.vouchers.count();
    const corrupt = JSON.parse(goodFile.content);
    corrupt.revision = (corrupt.revision ?? 0) + 1;
    corrupt.vouchers[0].description = 'KORRUPT DATA';
    // checksum uppdateras INTE → ska upptäckas och blockeras!
    mockDrive.files.set(goodFile.id, { ...goodFile, content: JSON.stringify(corrupt) });
    const corruptPull = await GDrive.pull();
    assert(!corruptPull.ok, 'B11: pull() avvisar korrupt Drive-fil med fel checksumma');
    assert((await db.vouchers.count()) === countBeforeCorrupt,
      'B11: lokal DB rörs inte när korrupt Drive-fil avvisas');
    // Återställ bra Drive-fil
    mockDrive.files.set(goodFile.id, goodFile);

    // Simulera att Drive returnerar skadad/trunkerad fil vid read-back efter upload
    const prevHandler = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const res = await prevHandler(input, init);
      // Låt första GET (konfliktkontroll) passera, korrumpera GET efter PATCH (read-back)
      if (method === 'PATCH') {
        const cur = [...mockDrive.files.values()][0];
        mockDrive.files.set(cur.id, { ...cur, content: '{"corrupt":true' });
      }
      return res;
    };
    const failedReadBack = await GDrive.push();
    globalThis.fetch = prevHandler;
    mockDrive.files.set(goodFile.id, goodFile);
    assert(!failedReadBack.ok && failedReadBack.verified === false,
      'B11: push() misslyckas (verified=false) om read-back returnerar korrupt data');
    assert(GDrive.getState().hasUnsyncedChanges && !GDrive.getState().verified,
      'B11: hasUnsyncedChanges förblir true och verified=false efter misslyckad verifiering');
  } finally {
    globalThis.fetch = originalFetch;
    GDrive._setSessionForTest(null);
  }
}

async function main() {
  await runCalculationSuite();
  await runDriveSyncSuite();

  console.log('\n════════════════════════════════════════════════════════');
  console.log(` Totalresultat: ${passed} godkända  |  ${failed} misslyckade`);
  if (failed === 0) {
    console.log(' Alla beräkningar och Google Drive-synkskydd GODKÄNDA ✓');
  } else {
    console.error(` ${failed} KONTROLL(ER) MISSLYCKADES ✗`);
    process.exit(1);
  }
  console.log('════════════════════════════════════════════════════════\n');
}

main().catch(err => {
  console.error('Kritiskt fel i verify-all.ts:', err);
  process.exit(1);
});
