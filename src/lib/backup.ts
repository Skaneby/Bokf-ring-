import {
  db, Account, Voucher, Transaction, Invoice, Declaration, Setting, Customer,
  getIdentity, setIdentity, newIdentity, withSyncSuppressed, markSynced,
} from '../db';
import { bufferToBase64, base64ToBuffer } from './attachments';

// v2: kvittobilagor följer med som base64. v1-backuper (utan attachments)
// återställs fortsatt utan fel — bilagetabellen töms då bara.
export interface BackupAttachment {
  voucherId: number;
  name: string;
  type: string;
  created_at: number;
  updated_at?: number;
  dataBase64: string;
}

// Inställningsnycklar som INTE hör till bokföringen och därför INTE sparas i
// filen/backupen: filhandtaget (maskinspecifikt, ej serialiserbart),
// databasidentiteten (sparas separat på toppnivå), lastSyncedAt (lokal
// synkstatus) och AI-nyckeln (hemlighet som inte ska följa med en delad fil).
const SETTINGS_NOT_IN_BACKUP = new Set(['bokforingsfil', 'dbIdentity', 'ai', 'lastSyncedAt']);

export interface BackupData {
  version: number;
  exported_at: string;
  // Databasidentitet — gör att fil och webbläsare kan verifieras som SAMMA bokföring
  dbId?: string;
  revision?: number;
  modifiedAt?: string;
  latestPostAt?: number;        // högsta tidsstämpel (updated_at/created_at) bland alla poster
  checksum?: string;            // deterministisk integritetskontrollsumma (FNV-1a 64-bit hex)
  bokforingName?: string;
  accounts: Account[];
  vouchers: Voucher[];
  transactions: Transaction[];
  attachments?: BackupAttachment[];
  invoices?: Invoice[];         // fakturor (inkl. arkiverad HTML, nummerserie)
  declarations?: Declaration[]; // NE/INK2-justeringar + inlämningssteg
  settings?: Setting[];         // företagsuppgifter + FAKTURAMALL + nästa nummer
  customers?: Customer[];       // återanvändbara kunduppgifter
}

// Deterministisk, synkron 64-bitars FNV-1a-kontrollsumma (två 32-bitars lanes)
// — fungerar identiskt i webbläsare och Node utan SubtleCrypto-beroenden.
function fnv1a64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 16) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function computeBackupChecksum(data: BackupData): string {
  const canonical = JSON.stringify({
    accounts: data.accounts,
    vouchers: data.vouchers,
    transactions: data.transactions,
    attachments: data.attachments ?? [],
    invoices: data.invoices ?? [],
    declarations: data.declarations ?? [],
    settings: data.settings ?? [],
    customers: data.customers ?? [],
  });
  return fnv1a64Hex(canonical);
}

export function verifyBackupIntegrity(data: BackupData): { ok: boolean; error?: string } {
  if (
    !data ||
    !Array.isArray(data.accounts) ||
    !Array.isArray(data.vouchers) ||
    !Array.isArray(data.transactions)
  ) {
    return { ok: false, error: 'Ogiltig backup-fil – saknar accounts, vouchers eller transactions.' };
  }

  if (data.checksum !== undefined) {
    const expected = computeBackupChecksum(data);
    if (data.checksum !== expected) {
      return { ok: false, error: 'Integritetskontroll misslyckades – filen är skadad eller ofullständig.' };
    }
  }

  // Kontrollera att varje verifikation balanserar (debet = kredit)
  const voucherSums = new Map<number, number>();
  for (const t of data.transactions) {
    if (typeof t.amount !== 'number' || !Number.isFinite(t.amount)) {
      return { ok: false, error: 'Ogiltigt belopp hittades i transaktion.' };
    }
    if (t.created_at !== undefined && (typeof t.created_at !== 'number' || !Number.isFinite(t.created_at))) {
      return { ok: false, error: 'Ogiltig tidsstämpel i transaktion.' };
    }
    voucherSums.set(t.voucherId, (voucherSums.get(t.voucherId) ?? 0) + t.amount);
  }
  for (const v of data.vouchers) {
    if (v.created_at !== undefined && (typeof v.created_at !== 'number' || !Number.isFinite(v.created_at))) {
      return { ok: false, error: 'Ogiltig tidsstämpel i verifikation.' };
    }
    if (v.id !== undefined) {
      const sum = voucherSums.get(v.id) ?? 0;
      if (Math.abs(sum) >= 0.005) {
        return { ok: false, error: `Verifikation #${v.id} balanserar inte (diff ${sum.toFixed(2)} kr).` };
      }
    }
  }

  return { ok: true };
}

function stampFallback<T extends { created_at?: number; updated_at?: number }>(row: T, fallback: number): T {
  const created = typeof row.created_at === 'number' && Number.isFinite(row.created_at) ? row.created_at : fallback;
  const updated = typeof row.updated_at === 'number' && Number.isFinite(row.updated_at) ? row.updated_at : created;
  return { ...row, created_at: created, updated_at: updated };
}

export async function buildBackupData(): Promise<BackupData> {
  const now = Date.now();
  const [accountsRaw, vouchersRaw, transactionsRaw, attachmentsRaw, invoicesRaw, declarationsRaw, settings, customersRaw, identity] =
    await db.transaction(
      'r',
      [db.accounts, db.vouchers, db.transactions, db.attachments,
       db.invoices, db.declarations, db.settings, db.customers],
      () => Promise.all([
        db.accounts.toArray(),
        db.vouchers.toArray(),
        db.transactions.toArray(),
        db.attachments.toArray(),
        db.invoices.toArray(),
        db.declarations.toArray(),
        db.settings.toArray(),
        db.customers.toArray(),
        getIdentity(),
      ]),
    );

  const accounts = accountsRaw.map(r => stampFallback(r, now));
  const vouchers = vouchersRaw.map(r => stampFallback(r, now));
  const transactions = transactionsRaw.map(r => stampFallback(r, now));
  const attachments = attachmentsRaw.map(r => {
    const stamped = stampFallback(r, now);
    return {
      voucherId: stamped.voucherId,
      name: stamped.name,
      type: stamped.type,
      created_at: stamped.created_at,
      updated_at: stamped.updated_at,
      dataBase64: bufferToBase64(stamped.data),
    };
  });
  const invoices = invoicesRaw.map(r => stampFallback(r, now));
  const declarations = declarationsRaw.map(r => stampFallback(r, now));
  const customers = customersRaw.map(r => stampFallback(r, now));

  let latestPostAt = 0;
  const track = (r: { created_at?: number; updated_at?: number }) => {
    const t = Math.max(r.created_at ?? 0, r.updated_at ?? 0);
    if (t > latestPostAt) latestPostAt = t;
  };
  for (const r of vouchers) track(r);
  for (const r of transactions) track(r);
  for (const r of attachments) track(r);
  for (const r of invoices) track(r);
  for (const r of declarations) track(r);
  for (const r of customers) track(r);

  const backupSettings = settings.filter(row => !SETTINGS_NOT_IN_BACKUP.has(row.key));
  const name = (backupSettings.find(r => r.key === 'company')?.value as { name?: string } | undefined)?.name
    ?? (settings.find(r => r.key === 'bokforingsfil')?.value as { name?: string } | undefined)?.name;

  const backup: BackupData = {
    version: 3,
    exported_at: new Date().toISOString(),
    dbId: identity?.id,
    revision: identity?.revision,
    modifiedAt: identity?.modifiedAt,
    latestPostAt,
    bokforingName: name,
    accounts, vouchers, transactions,
    attachments,
    invoices,
    declarations,
    settings: backupSettings,
    customers,
  };
  backup.checksum = computeBackupChecksum(backup);
  return backup;
}

export async function applyBackupData(data: BackupData): Promise<{ vouchers: number; transactions: number }> {
  const check = verifyBackupIntegrity(data);
  if (!check.ok) {
    throw new Error(check.error ?? 'Ogiltig backup-fil.');
  }
  await withSyncSuppressed(() =>
    db.transaction(
      'rw',
      [db.accounts, db.vouchers, db.transactions, db.attachments,
       db.invoices, db.declarations, db.settings, db.customers],
      async () => {
        await Promise.all([
          db.transactions.clear(), db.vouchers.clear(), db.accounts.clear(),
          db.attachments.clear(), db.invoices.clear(), db.declarations.clear(),
          db.customers.clear(),
        ]);
        await Promise.all([
          db.accounts.bulkAdd(data.accounts),
          db.vouchers.bulkAdd(data.vouchers),
          db.transactions.bulkAdd(data.transactions),
        ]);
        if (Array.isArray(data.attachments)) {
          await db.attachments.bulkAdd(data.attachments.map(a => {
            const buf = base64ToBuffer(a.dataBase64);
            return {
              voucherId: a.voucherId, name: a.name, type: a.type,
              size: buf.byteLength, data: buf,
              created_at: a.created_at,
              updated_at: a.updated_at ?? a.created_at,
            };
          }));
        }
        if (Array.isArray(data.invoices)) await db.invoices.bulkAdd(data.invoices);
        if (Array.isArray(data.declarations)) await db.declarations.bulkAdd(data.declarations);
        if (Array.isArray(data.customers)) await db.customers.bulkAdd(data.customers);
        // Företagsuppgifter + fakturamall återställs; lokala nycklar (AI-nyckel,
        // filhandtag, identitet, lastSyncedAt) lämnas orörda.
        if (Array.isArray(data.settings)) {
          for (const row of data.settings) {
            if (!SETTINGS_NOT_IN_BACKUP.has(row.key)) await db.settings.put(row);
          }
        }
      },
    ),
  );
  // Adoptera databasens identitet från filen — annars ny (äldre filer utan ID)
  if (data.dbId) {
    await setIdentity({
      id: data.dbId,
      revision: data.revision ?? 0,
      modifiedAt: data.modifiedAt ?? new Date().toISOString(),
    });
  } else {
    await newIdentity();
  }
  await markSynced();
  return { vouchers: data.vouchers.length, transactions: data.transactions.length };
}

export async function exportBackup(): Promise<void> {
  const backup = await buildBackupData();
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bokforing-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function importBackup(file: File): Promise<{ vouchers: number; transactions: number }> {
  const data: BackupData = JSON.parse(await file.text());
  return applyBackupData(data);
}
