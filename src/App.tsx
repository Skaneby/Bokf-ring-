import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Dashboard } from './components/Dashboard';
import { VoucherEntry } from './components/VoucherEntry';
import {
  initializeDb, clearIdentity, wipeBokforing, db, DbIdentity,
  getLastSyncedAt, getLatestPostTimestamp, subscribeMutations,
} from './db';
import { exportBackup } from './lib/backup';
import { isOnboardingDone, markOnboardingDone } from './lib/ai';
import {
  BokforingsfilMeta, SaveStatus, getBokforingsfil, clearBokforingsfil,
  createAutoSaver, watchDatabase, writeToFile, AutoSaver,
} from './lib/bokforingsfil';
import * as GDrive from './lib/gdrive';
import { Welcome } from './components/Welcome';
import { OpenBokforing } from './components/OpenBokforing';
import { FilePrompt } from './components/FilePrompt';
import { AiHelpProvider } from './components/AiHelp';
import { AppVersion } from './components/AppVersion';
import { DriveSync } from './components/DriveSync';
import {
  LayoutDashboard, BookOpen, FileText, List, Download, Menu, Link, FileJson, RefreshCw, Receipt,
  Sparkles, HelpCircle, ScanLine, AlertTriangle, CloudUpload,
} from 'lucide-react';

// Lazy-laddade flikar — hålls utanför startbundeln
const ChartOfAccounts = lazy(() => import('./components/ChartOfAccounts').then(m => ({ default: m.ChartOfAccounts })));
const Reports         = lazy(() => import('./components/Reports').then(m => ({ default: m.Reports })));
const GeminiImport    = lazy(() => import('./components/GeminiImport').then(m => ({ default: m.GeminiImport })));
const Invoices        = lazy(() => import('./components/Invoices').then(m => ({ default: m.Invoices })));
const AiChat          = lazy(() => import('./components/AiChat').then(m => ({ default: m.AiChat })));
const Onboarding      = lazy(() => import('./components/Onboarding').then(m => ({ default: m.Onboarding })));
const BatchScan       = lazy(() => import('./components/BatchScan').then(m => ({ default: m.BatchScan })));

const APP_URL = 'https://skaneby.github.io/Bokf-ring-/';

const NAV = [
  { id: 'dashboard', label: 'Översikt',   icon: LayoutDashboard },
  { id: 'voucher',   label: 'Bokför',     icon: BookOpen },
  { id: 'batch',     label: 'Skanna',     icon: ScanLine },
  { id: 'invoices',  label: 'Fakturor',   icon: Receipt },
  { id: 'accounts',  label: 'Kontoplan',  icon: List },
  { id: 'reports',   label: 'Rapporter',  icon: FileText },
  { id: 'import',    label: 'Importera',  icon: FileJson },
  { id: 'ai',        label: 'AI-hjälp',   icon: Sparkles },
] as const;

type TabId = typeof NAV[number]['id'];

const Loading = () => <div className="text-sm text-slate-400">Laddar…</div>;

// Synlig startskärm (aldrig en tom vit yta) medan databasen initieras
const StartupLoading = () => (
  <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3">
    <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
    <p className="text-sm text-slate-400">Startar bokföringen…</p>
  </div>
);

// Startfel — ersätter den vita skärmen med något åtgärdbart
const StartupError = ({ message }: { message: string }) => (
  <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
    <div className="w-full max-w-md space-y-4 text-center">
      <h1 className="text-2xl font-bold text-slate-900">Kunde inte starta</h1>
      <p className="rounded-lg bg-slate-100 px-4 py-3 text-left text-sm text-slate-600">{message}</p>
      <p className="text-xs text-slate-400">
        Prova att ladda om. Använder du privat/inkognitoläge — stäng av det, eftersom appen
        behöver spara data lokalt.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          onClick={() => window.location.reload()}
          className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-700 transition-colors"
        >
          Ladda om
        </button>
        <a
          href={`${location.pathname}?reset=1`}
          className="rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
        >
          Rensa cache och starta om
        </a>
      </div>
    </div>
  </div>
);

export default function App() {
  const [tab, setTab]       = useState<TabId>('dashboard');
  const [mobile, setMobile] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  // Kontextuell AI-hjälp: fråga som skickas till AI-chatten när en hjälpruta öppnas
  const [aiSeed, setAiSeed] = useState<string | null>(null);
  const openHelp = (seed: string) => { setAiSeed(seed); setTab('ai'); setMobile(false); };
  const [ready,   setReady]   = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [hasData, setHasData] = useState(false);
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  // Bokföringsdatabasen (fil): meta + öppningsläge + sparstatus
  const [filMeta, setFilMeta] = useState<BokforingsfilMeta | null>(null);
  const [filOpened, setFilOpened] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saver, setSaver] = useState<AutoSaver | null>(null);
  const [dbRevision, setDbRevision] = useState<number | null>(null);
  const [driveState, setDriveState] = useState<GDrive.DriveState>(() => GDrive.getState());
  const [mutationTick, setMutationTick] = useState(0);
  const [syncTimes, setSyncTimes] = useState<{ latest: number; synced: number | null }>({ latest: 0, synced: null });
  const voucherCount = useLiveQuery(() => (ready ? db.vouchers.count() : 0), [ready]) ?? 0;
  const invoiceCount = useLiveQuery(() => (ready ? db.invoices.count() : 0), [ready]) ?? 0;

  useEffect(() => GDrive.subscribe(setDriveState), []);
  useEffect(() => subscribeMutations(() => setMutationTick(t => t + 1)), []);

  useEffect(() => {
    if (!ready || !hasData) return;
    let active = true;
    Promise.all([getLatestPostTimestamp(), getLastSyncedAt()])
      .then(([latest, synced]) => { if (active) setSyncTimes({ latest, synced }); })
      .catch(() => {});
    return () => { active = false; };
  }, [ready, hasData, mutationTick, driveState.lastSync, saveStatus]);

  const hasRecords = voucherCount > 0 || invoiceCount > 0;
  const hasSyncError = driveState.status === 'error' || saveStatus === 'error';
  const isUnsynced = hasRecords && (
    hasSyncError ||
    driveState.hasUnsyncedChanges ||
    syncTimes.latest > (syncTimes.synced ?? 0)
  );

  // Varna innan användaren stänger fliken om det finns osynkade poster
  useEffect(() => {
    if (!isUnsynced) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isUnsynced]);

  useEffect(() => {
    let done = false;
    // Om IndexedDB hänger (känt iOS Safari-läge) surfar vi ett fel i stället
    // för en oändlig vit skärm efter en timeout.
    const timeout = setTimeout(() => {
      if (!done) setInitError('Databasen svarar inte. Detta kan hända i privat surfläge eller när lagringen är blockerad.');
    }, 10_000);
    initializeDb()
      .then(async ({ hasData }) => {
        done = true; clearTimeout(timeout);
        try { setFilMeta(await getBokforingsfil()); } catch { /* filminne ej kritiskt */ }
        setHasData(hasData);
        setInitError(null);
        setReady(true);
      })
      .catch(err => {
        done = true; clearTimeout(timeout);
        console.error(err);
        setInitError(err instanceof Error ? err.message : 'Kunde inte starta appen.');
      });
    return () => clearTimeout(timeout);
  }, []);

  // Auto-sparning till bokföringsfilen när den är öppnad
  useEffect(() => {
    if (!filMeta?.handle || !filOpened) return;
    const s = createAutoSaver(async () => {
      // Läs meta vid varje sparning — "Byt bokföring" kopplar från filen
      // och då får INGET skrivas (annars skrivs en tom databas till filen)
      const current = await getBokforingsfil();
      if (!current?.handle) return;
      await writeToFile(current.handle, current.name);
      const identity = (await db.settings.get('dbIdentity'))?.value as DbIdentity | undefined;
      setDbRevision(identity?.revision ?? null);
    });
    watchDatabase(s);
    const unsub = s.subscribe(setSaveStatus);
    setSaver(s);
    const flushOnHide = () => { if (document.visibilityState === 'hidden') s.flush(); };
    document.addEventListener('visibilitychange', flushOnHide);
    return () => { unsub(); document.removeEventListener('visibilitychange', flushOnHide); };
  }, [filMeta?.handle, filOpened]);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(id);
  }, [copied]);

  // Pusha till Drive när användaren lämnar appen (byter flik, stänger, bakgrundssätter)
  useEffect(() => {
    if (!hasData) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden' && GDrive.getState().signedIn) {
        GDrive.push();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [hasData]);

  // Visa guiden automatiskt första gången appen används med data
  useEffect(() => {
    if (!ready || !hasData) return;
    isOnboardingDone().then(done => { if (!done) setShowGuide(true); });
  }, [ready, hasData]);

  if (!ready && initError) return <StartupError message={initError} />;
  if (!ready) return <StartupLoading />;

  // Appen minns en bokföringsfil → be om ett klick för att öppna den
  if (filMeta?.handle && !filOpened) {
    return (
      <OpenBokforing
        meta={filMeta}
        onOpened={async name => {
          setFilMeta({ name, handle: filMeta.handle });
          setFilOpened(true);
          setHasData(true);
        }}
        onDisconnected={async () => {
          setFilMeta(await getBokforingsfil());
          setFilOpened(false);
        }}
      />
    );
  }

  if (!hasData) return (
    <Welcome
      onLoaded={async () => { setFilMeta(await getBokforingsfil()); setFilOpened(true); setHasData(true); }}
      onStartFresh={async () => { setFilMeta(await getBokforingsfil()); setFilOpened(true); setHasData(true); }}
    />
  );

  const editVoucher = (id: number) => { setEditId(id); setTab('voucher'); setMobile(false); };

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(APP_URL);
    } catch {
      prompt('Kopiera länken:', APP_URL);
    }
    setCopied(true);
  };

  const handleSwitchBooks = async () => {
    // Koppla från filen FÖRST — annars auto-sparas den tömda databasen dit
    saver?.suspend();
    await clearBokforingsfil();
    await clearIdentity(); // nästa bokföring är en ANNAN databas → nytt ID
    setFilMeta(null);
    setFilOpened(false);
    await wipeBokforing(); // rensar även fakturor, deklarationer och företagsuppgifter/mall
    setConfirmSwitch(false);
    setMobile(false);
    setHasData(false);
  };

  const go = (id: TabId) => { setTab(id); setMobile(false); };

  return (
    <AiHelpProvider value={{ openHelp }}>
    <div className="min-h-screen bg-slate-50 flex">

      {/* ── Sidebar ───────────────────────────────────────────────── */}
      <aside className={`
        fixed inset-y-0 left-0 z-30 flex w-56 flex-col bg-slate-900
        pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)]
        transition-transform duration-200
        ${mobile ? 'translate-x-0' : '-translate-x-full'}
        md:relative md:translate-x-0
      `}>
        {/* Logo + aktiv bokföring */}
        <div className="px-6 py-6 border-b border-slate-800">
          <p className="text-[10px] font-semibold tracking-[0.15em] text-slate-500 uppercase mb-0.5">Lokal</p>
          <h1 className="text-lg font-bold text-white tracking-tight">Bokföring</h1>
          {filMeta && (
            <div className="mt-2 min-w-0">
              <p className="truncate text-xs font-medium text-slate-300" title={filMeta.name}>{filMeta.name}</p>
              {filMeta.handle ? (
                <button
                  onClick={() => saver?.flush()}
                  className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 hover:text-slate-300 transition-colors"
                  title="Klicka för att spara nu"
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${
                    saveStatus === 'saving' ? 'animate-pulse bg-amber-400'
                    : saveStatus === 'error' ? 'bg-red-500'
                    : 'bg-emerald-500'
                  }`} />
                  {saveStatus === 'saving' ? 'Sparar till fil…'
                   : saveStatus === 'error' ? 'Sparfel — klicka för nytt försök'
                   : `Synkad med fil${dbRevision !== null ? ` · v${dbRevision}` : ''}`}
                </button>
              ) : (
                <p className="mt-0.5 text-[11px] text-slate-500">Endast i webbläsaren — ta backup!</p>
              )}
            </div>
          )}
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-4 space-y-0.5">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => go(id)}
              className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                tab === id
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {label}
            </button>
          ))}
        </nav>

        {/* Google Drive sync */}
        <DriveSync />

        {/* Quick backup */}
        <div className="px-3 py-4 border-t border-slate-800">
          <p className="px-3 mb-1.5 text-[10px] font-semibold tracking-[0.15em] text-slate-500 uppercase">
            Säkerhet
          </p>
          <button
            onClick={() => { setShowGuide(true); setMobile(false); }}
            className="w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <HelpCircle className="h-4 w-4 shrink-0" />
            Visa guiden
          </button>
          <button
            onClick={() => exportBackup()}
            className="w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <Download className="h-4 w-4 shrink-0" />
            Ladda ned backup
          </button>
          <button
            onClick={handleShare}
            className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
              copied
                ? 'bg-emerald-900/40 text-emerald-400'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Link className="h-4 w-4 shrink-0" />
            {copied ? 'Länk kopierad!' : 'Dela appen'}
          </button>
          {confirmSwitch ? (
            <div className="mt-1 rounded-lg bg-red-900/30 p-3 space-y-2">
              <p className="text-xs text-red-300">All data raderas. Säkert?</p>
              <div className="flex gap-2">
                <button
                  onClick={handleSwitchBooks}
                  className="flex-1 rounded-md bg-red-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-red-700 transition-colors"
                >
                  Ja, radera
                </button>
                <button
                  onClick={() => setConfirmSwitch(false)}
                  className="flex-1 rounded-md bg-slate-800 px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-700 transition-colors"
                >
                  Avbryt
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setConfirmSwitch(true)}
              className="w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-400 hover:bg-red-900/40 hover:text-red-400 transition-colors"
            >
              <RefreshCw className="h-4 w-4 shrink-0" />
              Byt bokföring
            </button>
          )}
        </div>

        {/* Version + tvinga uppdatering */}
        <AppVersion />
      </aside>

      {/* Mobile overlay */}
      {mobile && (
        <div
          className="fixed inset-0 z-20 bg-black/40 md:hidden"
          onClick={() => setMobile(false)}
        />
      )}

      {/* ── Main ──────────────────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="flex items-center justify-between bg-slate-900 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white md:hidden">
          <span className="font-bold tracking-tight">Bokföring</span>
          <button
            onClick={() => setMobile(true)}
            aria-label="Öppna meny"
            className="p-2 text-slate-400 hover:text-white"
          >
            <Menu className="h-5 w-5" />
          </button>
        </header>

        <main className="flex-1 overflow-auto p-5 md:p-8 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto max-w-5xl">
            {hasSyncError && hasRecords && (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                  <span className="min-w-0 break-words">
                    {driveState.status === 'error'
                      ? (driveState.error ?? 'Synkfel mot Google Drive.')
                      : 'Kunde inte spara till bokföringsfilen.'}
                  </span>
                </div>
                <button
                  onClick={() => {
                    if (driveState.status === 'error' && driveState.signedIn) GDrive.push();
                    if (saveStatus === 'error') saver?.flush();
                  }}
                  className="shrink-0 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 transition-colors"
                >
                  Försök igen
                </button>
              </div>
            )}
            {!hasSyncError && isUnsynced && (driveState.signedIn || filMeta?.handle) && (
              <div
                role="status"
                className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span className="min-w-0">
                    Osynkade ändringar — dina senaste poster är inte verifierat sparade ännu.
                  </span>
                </div>
                <button
                  onClick={() => {
                    if (driveState.signedIn) GDrive.push();
                    if (filMeta?.handle) saver?.flush();
                  }}
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 transition-colors"
                >
                  <CloudUpload className="h-3.5 w-3.5" /> Synka nu
                </button>
              </div>
            )}
            {!hasSyncError && isUnsynced && !driveState.signedIn && !filMeta?.handle && (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span className="min-w-0">
                    Databasen är inte synkad — dina poster finns bara lokalt i webbläsaren.
                  </span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {GDrive.isConfigured() && (
                    <button
                      onClick={() => { GDrive.signIn().catch(() => {}); }}
                      className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 transition-colors"
                    >
                      Synka med Drive
                    </button>
                  )}
                  <button
                    onClick={() => exportBackup()}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 transition-colors"
                  >
                    Säkerhetskopiera nu
                  </button>
                </div>
              </div>
            )}
            <Suspense fallback={<Loading />}>
              {tab === 'dashboard' && <Dashboard />}
              {/* VoucherEntry hålls monterad — halvskrivna verifikationer
                  överlever flikbyten (göms med CSS istället för unmount) */}
              <div className={tab === 'voucher' ? '' : 'hidden'}>
                {/* Guide: bokföring utan databasfil → erbjud att skapa en innan man bokför */}
                <FilePrompt
                  meta={filMeta}
                  onConnected={m => { setFilMeta(m); setFilOpened(true); }}
                />
                <VoucherEntry editId={editId} onEditDone={() => { setEditId(null); if (editId) setTab('reports'); }} />
              </div>
              {tab === 'batch'     && <BatchScan />}
              {tab === 'invoices'  && <Invoices />}
              {tab === 'accounts'  && <ChartOfAccounts />}
              {tab === 'reports'   && <Reports onEditVoucher={editVoucher} onReset={() => setHasData(false)} />}
              {tab === 'import'    && <GeminiImport />}
              {tab === 'ai'        && <AiChat seed={aiSeed} onSeedConsumed={() => setAiSeed(null)} />}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Onboarding-guide */}
      {showGuide && (
        <Suspense fallback={null}>
          <Onboarding onClose={() => { setShowGuide(false); markOnboardingDone(); }} />
        </Suspense>
      )}
    </div>
    </AiHelpProvider>
  );
}
