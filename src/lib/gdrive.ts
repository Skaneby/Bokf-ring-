// Google Drive sync — lagrar bokföringen i användarens AppData-mapp på Drive.
// Kräver att VITE_GOOGLE_CLIENT_ID är satt (se README och Google Cloud Console).
//
// Så här sätter du upp Google OAuth-klient:
//   1. Google Cloud Console → APIs & Services → Credentials → Create OAuth 2.0 Client ID
//   2. Application type: Web application
//   3. Authorized JavaScript origins: https://skaneby.github.io  (+ http://localhost:5173 för dev)
//   4. Kopiera Client ID → GitHub Secrets → GOOGLE_CLIENT_ID
//   5. Aktivera "Google Drive API" under APIs & Services → Library

import {
  getIdentity, setIdentity, bumpIdentity, compareDb,
  markSynced, getLatestPostTimestamp, subscribeMutations,
} from '../db';
import { buildBackupData, applyBackupData, verifyBackupIntegrity, BackupData } from './backup';

const CLIENT_ID = import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined;
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'bokforing.json';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

export type SyncStatus = 'idle' | 'syncing' | 'error';
export type SyncConflict = 'remote-newer' | 'local-newer' | 'different' | 'empty-local';

export interface PushResult {
  ok: boolean;
  verified?: boolean;
  conflict?: SyncConflict;
}

export interface PullResult {
  ok: boolean;
  conflict?: SyncConflict;
}

export interface DriveState {
  configured: boolean;
  signedIn: boolean;
  status: SyncStatus;
  lastSync: Date | null;
  error: string | null;
  userEmail: string | null;
  verified: boolean;
  hasUnsyncedChanges: boolean;
}

type Listener = (s: DriveState) => void;

// ── Intern state ────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tokenClient: any = null;
let accessToken: string | null = null;
let tokenExpiry = 0;
let userEmail: string | null = null;
let status: SyncStatus = 'idle';
let lastSync: Date | null = null;
let errorMsg: string | null = null;
let verified = false;
let hasUnsyncedChanges = false;
let listeners: Listener[] = [];
let pushTimer: ReturnType<typeof setTimeout> | null = null;
// Förhindrar att pull → DB-ändring → push triggar en onödig upload
let suppressNextPush = false;
// Förhindrar samtidiga push/pull som kan skapa dubblettfiler på Drive
let isSyncing = false;

// Queue av promises som väntar på att inloggningen ska slutföras
let pendingSignIns: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];

function notify() {
  const s = getState();
  listeners.forEach(l => l(s));
}

// Markera osynkade ändringar direkt när en lokal databaspost skapas/ändras/raderas
subscribeMutations(() => {
  hasUnsyncedChanges = true;
  verified = false;
  notify();
});

export function getState(): DriveState {
  return {
    configured: !!CLIENT_ID,
    signedIn: !!accessToken && Date.now() < tokenExpiry,
    status,
    lastSync,
    error: errorMsg,
    userEmail,
    verified,
    hasUnsyncedChanges,
  };
}

export function isConfigured(): boolean {
  return !!CLIENT_ID;
}

export function subscribe(listener: Listener): () => void {
  listeners = [...listeners, listener];
  listener(getState());
  return () => { listeners = listeners.filter(l => l !== listener); };
}

/** Test-hjälpare för automatiserade synktester utan GIS/nätverk. */
export function _setSessionForTest(token: string | null, expiryMs = Date.now() + 3_600_000): void {
  accessToken = token;
  tokenExpiry = token ? expiryMs : 0;
  status = 'idle';
  errorMsg = null;
  verified = false;
  hasUnsyncedChanges = false;
  suppressNextPush = false;
  isSyncing = false;
}

// ── Google Identity Services ────────────────────────────────────────────────

function loadGIS(): Promise<void> {
  return new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((window as any).google?.accounts?.oauth2?.initTokenClient) return resolve();
    if (document.getElementById('gis-script')) {
      document.getElementById('gis-script')!.addEventListener('load', () => resolve());
      document.getElementById('gis-script')!.addEventListener('error', () => reject(new Error('GIS-laddning misslyckades')));
      return;
    }
    const s = document.createElement('script');
    s.id = 'gis-script';
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Kunde inte ladda Google Identity Services'));
    document.head.appendChild(s);
  });
}

async function getTokenClient() {
  if (tokenClient) return tokenClient;
  if (!CLIENT_ID) throw new Error('VITE_GOOGLE_CLIENT_ID är inte konfigurerat');
  await loadGIS();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tokenClient = (window as any).google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPE,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    callback: (resp: any) => {
      if (resp.error) {
        const err = new Error(resp.error_description ?? resp.error);
        errorMsg = err.message;
        status = 'error';
        pendingSignIns.forEach(p => p.reject(err));
        pendingSignIns = [];
        notify();
        return;
      }
      accessToken = resp.access_token as string;
      tokenExpiry = Date.now() + ((resp.expires_in as number) ?? 3600) * 1000;
      errorMsg = null;
      // Hämta e-postadressen via tokeninfo (POST-body så att token inte hamnar i URL/loggar)
      fetch('https://www.googleapis.com/oauth2/v3/tokeninfo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ access_token: accessToken }),
      })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .then(r => r.json()).then((info: any) => { userEmail = info.email ?? null; })
        .catch(() => {})
        .finally(() => {
          pendingSignIns.forEach(p => p.resolve());
          pendingSignIns = [];
          notify();
        });
    },
  });
  return tokenClient;
}

// ── Auth ────────────────────────────────────────────────────────────────────

export async function signIn(): Promise<void> {
  if (!CLIENT_ID) throw new Error('Google Drive ej konfigurerat');
  if (accessToken && Date.now() < tokenExpiry) return;
  const client = await getTokenClient();
  return new Promise((resolve, reject) => {
    pendingSignIns.push({ resolve, reject });
    client.requestAccessToken({ prompt: '' });
  });
}

export async function signOut(): Promise<void> {
  if (accessToken) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).google?.accounts?.oauth2?.revoke(accessToken, () => {});
  }
  accessToken = null;
  tokenExpiry = 0;
  userEmail = null;
  errorMsg = null;
  status = 'idle';
  notify();
}

// ── Drive REST ──────────────────────────────────────────────────────────────

function authHeader(): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}` };
}

async function findFile(): Promise<string | null> {
  const r = await fetch(
    `${DRIVE_API}/files?spaces=appDataFolder&q=name%3D'${FILE_NAME}'&fields=files(id)`,
    { headers: authHeader() },
  );
  if (!r.ok) throw new Error(`Drive-sökning misslyckades: ${r.status}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const json: any = await r.json();
  return (json.files?.[0]?.id as string) ?? null;
}

async function uploadContent(content: string, existingId?: string | null): Promise<string> {
  const metadata = existingId
    ? { name: FILE_NAME }
    : { name: FILE_NAME, parents: ['appDataFolder'] };
  const body = new FormData();
  body.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  body.append('file', new Blob([content], { type: 'application/json' }));
  const url = existingId
    ? `${UPLOAD_API}/files/${existingId}?uploadType=multipart`
    : `${UPLOAD_API}/files?uploadType=multipart`;
  const r = await fetch(url, {
    method: existingId ? 'PATCH' : 'POST',
    headers: authHeader(),
    body,
  });
  if (!r.ok) throw new Error(`Drive-uppladdning misslyckades: ${r.status}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resJson: any = await r.json().catch(() => ({}));
  const id = (resJson?.id as string | undefined) ?? existingId ?? null;
  if (!id) throw new Error('Google Drive returnerade inget fil-ID efter uppladdning.');
  return id;
}

async function downloadContent(fileId: string): Promise<string> {
  const r = await fetch(`${DRIVE_API}/files/${fileId}?alt=media`, { headers: authHeader() });
  if (!r.ok) throw new Error(`Drive-nedladdning misslyckades: ${r.status}`);
  return r.text();
}

// ── Public API ──────────────────────────────────────────────────────────────

/** Laddar upp aktuell bokföring till Drive med konfliktskydd, kontrollsumma och verifiering (read-back). */
export async function push(options?: { force?: boolean }): Promise<PushResult> {
  if (!accessToken || Date.now() >= tokenExpiry) {
    errorMsg = 'Inte inloggad på Google Drive';
    status = 'error';
    verified = false;
    notify();
    return { ok: false, verified: false };
  }
  if (isSyncing) return { ok: false, verified: false };
  if (suppressNextPush) { suppressNextPush = false; return { ok: true, verified }; }
  isSyncing = true;
  status = 'syncing';
  errorMsg = null;
  notify();
  const prevIdentity = await getIdentity();
  try {
    const existingId = await findFile();
    if (existingId && !options?.force) {
      const remoteJson = await downloadContent(existingId);
      const remote: BackupData = JSON.parse(remoteJson);
      const local = await getIdentity();

      if (remote.dbId && local && remote.dbId !== local.id) {
        status = 'error';
        verified = false;
        errorMsg = 'Konflikt: Google Drive innehåller en annan bokföring. Hämta från Drive eller tvinga uppladdning.';
        notify();
        return { ok: false, verified: false, conflict: 'different' };
      }

      if ((remote.revision ?? 0) > (local?.revision ?? 0)) {
        status = 'error';
        verified = false;
        errorMsg = `Konflikt: Google Drive har en nyare version (v${remote.revision} vs lokal v${local?.revision ?? 0}). Hämta från Drive först så inga poster skrivs över.`;
        notify();
        return { ok: false, verified: false, conflict: 'remote-newer' };
      }

      const preview = await buildBackupData();
      if (preview.vouchers.length === 0 && (remote.vouchers?.length ?? 0) > 0) {
        status = 'error';
        verified = false;
        errorMsg = 'Konflikt: lokal bokföring är tom medan Google Drive har verifikationer. Hämta från Drive först.';
        notify();
        return { ok: false, verified: false, conflict: 'empty-local' };
      }
    }

    await bumpIdentity();
    const data = await buildBackupData();
    const preCheck = verifyBackupIntegrity(data);
    if (!preCheck.ok) {
      if (prevIdentity) await setIdentity(prevIdentity);
      status = 'error';
      verified = false;
      errorMsg = preCheck.error ?? 'Databasen passerade inte integritetskontrollen före uppladdning.';
      notify();
      return { ok: false, verified: false };
    }

    const json = JSON.stringify(data, null, 2);
    const uploadedId = await uploadContent(json, existingId);

    // Read-back-verifiering: ladda ned filen direkt och bekräfta att allt sparats säkert
    const verifiedJson = await downloadContent(uploadedId);
    let verifiedData: BackupData;
    try {
      verifiedData = JSON.parse(verifiedJson);
    } catch {
      if (prevIdentity) await setIdentity(prevIdentity);
      status = 'error';
      verified = false;
      hasUnsyncedChanges = true;
      errorMsg = 'Verifiering misslyckades efter uppladdning (ogiltig JSON) — försök igen.';
      notify();
      return { ok: false, verified: false };
    }

    const readBackOk =
      verifyBackupIntegrity(verifiedData).ok &&
      verifiedData.dbId === data.dbId &&
      verifiedData.revision === data.revision &&
      verifiedData.checksum === data.checksum &&
      verifiedData.vouchers.length === data.vouchers.length;

    if (!readBackOk) {
      if (prevIdentity) await setIdentity(prevIdentity);
      status = 'error';
      verified = false;
      hasUnsyncedChanges = true;
      errorMsg = 'Verifiering misslyckades efter uppladdning — kontrollera anslutningen och försök igen.';
      notify();
      return { ok: false, verified: false };
    }

    await markSynced();
    lastSync = new Date();
    hasUnsyncedChanges = false;
    verified = true;
    status = 'idle';
    notify();
    return { ok: true, verified: true };
  } catch (e) {
    if (prevIdentity) await setIdentity(prevIdentity).catch(() => {});
    status = 'error';
    verified = false;
    errorMsg = e instanceof Error ? e.message : 'Synkfel vid uppladdning';
    notify();
    return { ok: false, verified: false };
  } finally {
    isSyncing = false;
  }
}

/** Hämtar bokföringen från Drive och returnerar rådata (utan att skriva till DB). */
export async function pullRaw(): Promise<BackupData> {
  if (!accessToken || Date.now() >= tokenExpiry) throw new Error('Inte inloggad på Google Drive');
  status = 'syncing';
  errorMsg = null;
  notify();
  try {
    const fileId = await findFile();
    if (!fileId) throw new Error('Ingen bokföring hittad på Google Drive');
    const json = await downloadContent(fileId);
    const data: BackupData = JSON.parse(json);
    lastSync = new Date();
    status = 'idle';
    notify();
    return data;
  } catch (e) {
    status = 'error';
    errorMsg = e instanceof Error ? e.message : 'Synkfel vid nedladdning';
    notify();
    throw e;
  }
}

/** Hämtar bokföringen från Drive och skriver till databasen (med integritets- och konfliktskydd). */
export async function pull(options?: { force?: boolean }): Promise<PullResult> {
  if (isSyncing) return { ok: false };
  isSyncing = true;
  try {
    const data = await pullRaw();
    const check = verifyBackupIntegrity(data);
    if (!check.ok) {
      status = 'error';
      verified = false;
      errorMsg = check.error ?? 'Filen på Google Drive är skadad och lästes inte in.';
      notify();
      return { ok: false };
    }
    if (!options?.force) {
      const local = await getIdentity();
      const verdict = compareDb(local, data);
      if (verdict === 'local-newer') {
        status = 'error';
        verified = false;
        errorMsg = `Konflikt: lokal bokföring (v${local!.revision}) är nyare än Google Drive (v${data.revision ?? 0}). Synka till Drive först.`;
        notify();
        return { ok: false, conflict: 'local-newer' };
      }
      if (verdict === 'different') {
        status = 'error';
        verified = false;
        errorMsg = 'Konflikt: Google Drive innehåller en annan bokföring.';
        notify();
        return { ok: false, conflict: 'different' };
      }
      // Samma revision → kontrollera tidsstämplar så att nyare lokala poster inte skrivs över
      if (verdict === 'same' && (data.revision ?? 0) === (local?.revision ?? 0)) {
        const localLatest = await getLatestPostTimestamp();
        if (localLatest > (data.latestPostAt ?? 0)) {
          status = 'error';
          verified = false;
          errorMsg = 'Konflikt: lokala poster har nyare tidsstämpel än Google Drive på samma version. Synka till Drive först.';
          notify();
          return { ok: false, conflict: 'local-newer' };
        }
      }
    }
    suppressNextPush = true;
    await applyBackupData(data);
    suppressNextPush = false;
    hasUnsyncedChanges = false;
    verified = true;
    status = 'idle';
    notify();
    return { ok: true };
  } finally {
    isSyncing = false;
  }
}

/** Logga in + hämta data (används från Välkommen-skärmen). */
export async function signInAndPull(): Promise<BackupData> {
  await signIn();
  return pullRaw();
}

/** Schemalägg en debounced push efter DB-ändringar. */
export function schedulePush(delayMs = 60_000): void {
  if (!accessToken || Date.now() >= tokenExpiry) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { push(); pushTimer = null; }, delayMs);
}
