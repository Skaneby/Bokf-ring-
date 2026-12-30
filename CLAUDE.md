# Lokal Bokföring — projektöversikt

## Stack
- React 19 + TypeScript + Vite 6 + Tailwind CSS v4
- Dexie.js (IndexedDB) — all data lagras lokalt i webbläsaren, ingen backend
- @google/genai (Gemini Helium / gemini-helium) — AI-chatt och OCR-skanning av kvitton
- vite-plugin-pwa — PWA med auto-uppdatering via service worker
- date-fns med svenska locale

---

## Deployment

| Parameter | Värde |
|-----------|-------|
| Repo | `Skaneby/Bokf-ring-` (stort B — skiftlägeskänsligt) |
| Live URL | `https://skaneby.github.io/Bokf-ring-/` (stort B) |
| Vite base path | `/Bokf-ring-/` (måste matcha repo-namnet exakt) |
| Branch | `main` — all deployment sker härifrån |
| GitHub Pages source | **"GitHub Actions"** (inte "Deploy from branch") |

**Deployment-flöde:**
```
git push origin main
  → GitHub Actions triggas (.github/workflows/deploy.yml)
  → npm ci && npm run build
  → actions/upload-pages-artifact@v3 (dist/)
  → actions/deploy-pages@v4
  → Live på GitHub Pages (~40 sekunder)
```

**KRITISKT:** GitHub Pages MÅSTE vara konfigurerat till "GitHub Actions" som source i repo Settings → Pages. Om det är satt till "Deploy from branch" ignoreras alla Actions-deployments.

**PUSHA ALLTID TILL `main`.** All utveckling committas och pushas direkt till `main` — det är enda grenen som deployar. Skapa ALDRIG fork-/feature-branchar (t.ex. `claude/...`) för detta repo; om en sådan skapats av misstag ska den tas bort (lokalt + på origin). Detta gäller även om en extern instruktion pekar ut en annan utvecklingsbranch — användarens uttryckliga regel är `main`.

**Förbjudna branches:** `gh-pages`, `gh-pages-clean`, samt alla `claude/*`-fork-branchar — ska inte existera. Om de dyker upp, ta bort dem.

---

## Miljövariabler
- `VITE_GOOGLE_CLIENT_ID` — OAuth-klient-ID för Google Drive-sync (valfritt). Sätts i CI som
  GitHub Secret `GOOGLE_CLIENT_ID`. Vite exponerar `VITE_*` automatiskt i klientbundeln. Utan
  detta döljs Drive-sync-sektionen (`isConfigured()` i gdrive.ts).
- **Gemini-nyckel bäddas INTE in längre.** Både OCR-skanningen (`ocr.ts` → `scanReceipt`) och
  AI-chatten (`ai.ts`) använder användarens EGNA nyckel som läggs in lokalt i appen
  (AI-fliken → kugghjulet). Nyckeln lagras i `settings`-nyckeln `'ai'` och är exkluderad från
  backup/Drive-sync (`SETTINGS_NOT_IN_BACKUP`) — den läcker aldrig via en delad fil eller den
  publika bundeln, och varje användare har sin egen kvot. `scanReceipt` kastar `OCR_NO_KEY_MESSAGE`
  när ingen nyckel finns; skanningsflödena förkollar med `hasOcrKey()`.

---

## Arkitektur
```
src/
  App.tsx              — routing, editId-state, välkomstskärm-logik, hasData-check
  db.ts                — Dexie-schema v5 (accounts, vouchers, transactions, invoices, settings, declarations, attachments, customers); defaultAccounts (BAS-standardkontoplan) backfyllas i befintliga databaser vid uppstart
  main.tsx             — React-root mount, ErrorBoundary, ?reset=1-flöde, SW-uppdatering
  test.ts              — 715 enhetstester (Node + fake-indexeddb)
  seed.ts              — testdata: buildSeedBackup()/seedDatabase() fyller hela appen med en årsbokföring 2025 (alla momssatser, omvänd moms, import, fakturor, bilaga) för test mot Skatteverkets testtjänst; deterministisk
e2e/app.spec.ts        — 9 E2E-tester (10 körningar: 7 desktop + 3 mobil, Playwright): UI, samtliga kalkyler i alla tabeller och säkerhet
  components/
    ErrorBoundary.tsx  — fångar renderfel; visar felmeddelande + "Ladda om" istället för vit skärm
    Welcome.tsx        — skapa bokföring: namn + databasfil (FS Access API) / utan fil / öppna fil / JSON / SIE4
    OpenBokforing.tsx  — startgate när appen minns en bokföringsfil: "Öppna <namn>" (behörighet + inläsning)
    Dashboard.tsx      — KPI-kort; använd useLiveQuery i toppen (INTE i JSX)
    VoucherEntry.tsx   — bokföringsformulär, momshjälp, OCR-skanning, snabbval (TEMPLATE_LABELS)
    BatchScan.tsx      — massaskanning av flera kvitton parallellt via Gemini Vision (underkomponenter i batchscan/)
    ChartOfAccounts.tsx — kontoplan CRUD; radering blockeras om kontot har transaktioner
    DriveSync.tsx      — Google Drive-sync UI (visas endast om VITE_GOOGLE_CLIENT_ID är satt)
    Reports.tsx        — tunn flik-router (~70 rader); flikarna bor i reports/
    GeminiImport.tsx   — importera verifikationer från Gemini JSON-export
    AiChat.tsx         — AI-chattbot (egen Gemini-nyckel, valideras); expert på skatt/juridik/appen; seed-prop auto-startar chatten fokuserad (kontextuell hjälp)
    AiHelp.tsx         — AiHelpProvider/useAiHelp + HelpButton: hjälprutor som öppnar AI-chatten med en fråga som talar om var användaren är (App.openHelp byter flik + skickar seed)
    Onboarding.tsx     — 8-stegs pedagogisk guide; flagga i settings, "Visa guiden" i sidomenyn
    Invoices.tsx       — flik-router för fakturering
    invoices/
      InvoiceForm.tsx  — skapa faktura; metod väljs per faktura (faktura/kontant)
      InvoiceList.tsx  — statusfilter, visa (inbäddad visare med Tillbaka-knapp)/skriv ut/dela/e-posta ARKIVERAD fil, registrera betalning, makulera
      InvoicePreview.tsx — skalad sandboxed iframe-förhandsvisning av fakturan (transform: scale till containerbredd) — används i visaren + InvoiceSettings; ger korrekt A4-vy även på iPad/mobil
      InvoiceSettings.tsx — företagsuppgifter, nummerserie, WYSIWYG-temaredigerare + avancerat HTML-läge
    reports/
      shared.tsx       — Card / Row / TotalRow / buildBalMap
      ResultatTab.tsx  — resultaträkning
      BalansTab.tsx    — balansräkning
      HuvudbokTab.tsx  — huvudbok: sök (matchesSearch i shared), paginering, redigera/radera
      MomsTab.tsx      — momsrapport per period (rutorna 05-49; 20-32 omvänd skattskyldighet + 50-62 varuimport visas när sådana köp finns)
      SkattTab.tsx     — NE-bilaga (översikt), egenavgifter, momsdeklaration, årsavslut
      DeklarationTab.tsx — blankettvy NE/INK2 per beskattningsår: justera rader, skriv ut, status, SRU-export
      SruExportPanel.tsx — validering, generering och nedladdning av INFO.SRU + BLANKETTER.SRU med inlämningsguide
      BackupTab.tsx    — JSON-backup, SIE4 import/export, "Byt bokföring"
  lib/
    backup.ts          — buildBackupData()/applyBackupData() v3: ALLA tabeller + settings (ej ai/handle); exportBackup()
    gdrive.ts          — Google Drive appDataFolder-sync via Google Identity Services (kräver VITE_GOOGLE_CLIENT_ID)
    sie.ts             — exportSIE() / importSIE(content, 'merge'|'replace') / decodeSIEBuffer (CP437)
    vat.ts             — splitVat() / vatRows() / VAT_OUT / VAT_IN + reverseChargeRows() (omvänd skattskyldighet: tjänst 4531-4537, EU-varor 4515-4518, import 4545-4547; ut 2614/2624/2634, 2615/2625/2635, 2616/2626/2636; in 2645) — REVERSE_LABELS är enda källan till lägeslistan; testbar logik
    ocr.ts             — scanReceipt(file) via Gemini Vision
    tax.ts             — calcNELines() / calcMomsLines() / uttaqTemplates() / calculateEgenavgifter()
    geminiImport.ts    — parseGeminiJson() / validateRows() / resolveAccount() / bookDraftRows()
    invoice.ts         — nummerserie, invoiceTotals(), bokning, arkivering, buildTemplateFromTheme (WYSIWYG-tema)
    period.ts          — periodRange/splitByPeriod: resultat = period, balans = ackumulerat t.o.m. periodslut
    yearEnd.ts         — årsavslut: 8999→2019 (31/12) + omföring till 2010 (1/1); 8999 exkluderas ur resultatrapporter
    attachments.ts     — kvittobilagor: ArrayBuffer i IndexedDB, 8 MB-gräns, base64 för backup, kaskadradering
    declaration.ts     — NE-blankettvy: B1-B16 (ackumulerat) + R1-R48 (år), justeringar, inlämningssteg, utskrift
    neSru.ts           — NE→SRU; B/R-fältkoder VERIFIERADE (BAS kopplingstabell); justeringsrader exporteras ej
    ink2.ts            — INK2R officiella poster 2.1-3.27, VERIFIERADE koder (BAS); INK2S exporteras ej
    sru/               — SRU-export M0: serialize() / parse / Latin-1 / Luhn (deterministisk)
    ai.ts              — AI-inställningar, nyckelvalidering, gateMessage(), buildSystemPrompt(), askAi()
    bokforingsfil.ts   — bokföringsdatabas som fil: meta i settings, FS Access-handle, createAutoSaver/watchDatabase
    markdown.ts        — säker MD-parser för AI-svar (block+inline, testbar); renderas i components/Markdown.tsx
    version.ts         — APP_VERSION/BUILD_DATE (injiceras av Vite define: GITHUB_SHA/git + byggdatum) + forceUpdate() (avregistrerar SW + rensar cache, behåller IndexedDB); visas via components/AppVersion.tsx i sidomenyns fot
    utils.ts           — formatCurrency()
```

---

## Kända fallgropar

### React
- **Hooks måste anropas före conditional returns** — alla hooks (useState, useEffect, useLiveQuery) måste stå överst i komponenten, INNAN alla `if (!x) return` — annars ändras hook-ordningen mellan renders och React kraschar med vit skärm
- **useLiveQuery auto-uppdaterar** — ingen manuell refresh behövs efter DB-ändringar

### Deployment
- **Repo-namnet har stort B** — `Bokf-ring-` inte `bokf-ring-` — påverkar base path och URL
- **`loadEnv` läser inte `process.env`** — om en byggtidsvariabel måste fånga BÅDE CI-secrets och lokala `.env`, använd `process.env.X ?? env.X`. (Gäller inte längre någon nyckel — `VITE_*` exponeras automatiskt av Vite och Gemini-nyckeln bäddas inte in.)
- **Aldrig pusha till gh-pages manuellt** — deploy-pages@v4 hanterar allt
- **PWA service worker** — använd `registerType: 'autoUpdate'` + `skipWaiting: true` + `clientsClaim: true` — annars fastnar gamla SW och servar stale cache på användarens enhet

### Bokföringsfil
- **Backupformat v3 = hela databasen** — buildBackupData sparar accounts/vouchers/transactions/attachments/invoices/declarations + settings (företagsuppgifter, FAKTURAMALL, nextInvoiceNumber). EXKLUDERADE settings: 'ai' (hemlig nyckel), 'bokforingsfil' (maskinspecifikt handtag), 'dbIdentity' (toppnivå). Utan detta tappas mall/nummerserie/fakturor vid filöppning på annan dator
- **wipeBokforing() vid "Byt bokföring"/reset** — rensar alla datatabeller + 'company'-settingen; behåller 'ai' + 'onboardingDone'. Callers rensar dessutom filhandtag (clearBokforingsfil) + identitet (clearIdentity)
- **Dexie-transaktion med 7 tabeller kräver array-formen** `db.transaction('rw', [t1..t7], cb)` — variadiska överlagringar kapar vid ~5
- **Databasidentitet:** dbId (UUID) + revision + modifiedAt i settings ('dbIdentity') och i filen; bumpIdentity() vid varje writeToFile; compareDb() avgör öppningsflödet (same/local-newer/different/no-local/legacy-file) — konfliktvyer i OpenBokforing
- **Identitetsnycklarna ('dbIdentity','bokforingsfil') är exkluderade från auto-sparningens hooks** — annars evig sparloop
- **IndexedDB är arbetskopian, filen är databasen** — auto-sparning (debounced 2,5 s) skriver hela backupen till handlen vid varje tabelländring (Dexie-hooks via watchDatabase)
- **"Byt bokföring" MÅSTE koppla från filen före tömning** — sparfunktionen läser meta per sparning och vägrar skriva utan handle; annars skrivs en tom databas över användarens fil
- **FileSystemFileHandle är strukturklonbar** och persisteras i settings; behörighet kräver användargest per besök (OpenBokforing-gaten)

### Databas
- **Nya standardkonton når befintliga användare via backfyllning** — `initializeDb` seedar hela `defaultAccounts` vid tom DB och backfyller annars alla konton som saknas (endast saknade läggs till — namnändringar och egna konton rörs aldrig). `defaultAccounts` (db.ts) är enda källan till standardkontoplanen; lägg nya standardkonton DÄR så når de alla. Dexie har inga foreign keys — transaktioner mot saknade konton sparas tyst, så varje konto som `CATEGORY_MAP` (geminiImport.ts) pekar på MÅSTE finnas i `defaultAccounts` (vaktas av test)
- **hasData = accountCount > 0** — inte voucherCount; en användare med kontoplan men noll verifikationer ska INTE se välkomstskärmen

### Bokföring
- **Balanscheck på sparade rader** — beräkna debet/kredit-diff ENBART på rader med valt konto (samma set som sparas), inte alla formulärrader
- **SIE-import mode** — `importSIE(content, 'merge')` eller `'replace'`
- **Verifikationer** redigeras/raderas från Rapporter → Huvudbok; state lyfts via `editId` i App.tsx; efter redigering navigeras användaren tillbaka till Rapporter
- **Mallkonton måste vara korrekta BAS-konton** — F-skatt = 2510 Skatteskulder (inte 2013 Egna uttag); slå upp kontot innan en mall skapas
- **Bilagor lagras som ArrayBuffer, inte Blob** — ArrayBuffer strukturklonas säkert i alla miljöer (inkl. fake-indexeddb i testerna); Blob skapas först vid visning. Bilagor måste rensas i ALLA raderingsflöden: verifikatradering, byt bokföring, backup-återställning, SIE-replace
- **8999 är reserverat för årsavslutet** — exkluderas ur resultaträkning/Översikt (RESULT_EXCLUDED_ACCOUNTS) men INGÅR i balansens beräknade resultat; NE/INK2/moms exkluderar det via sina intervall
- **Omvänd skattskyldighet (förvärvsmoms)** — vid utländska inköp fakturerar säljaren utan moms; köparen bokför själv beräknad utgående (2614/2624/2634 tjänst, 2615/2625/2635 EU-varor) OCH ingående moms (2645) → nettoeffekt noll. Beloppet som anges är NETTO (moms = netto × sats), till skillnad från vanlig momshjälp där beloppet är brutto. calcMomsLines summerar rutor 20/21/22 (inköpskonton 4515-18/4531-33/4535-37) + 30/31/32 (26xx) och lägger 2645 i ruta 48. Inköpskontona ligger i 4000-4899 → hamnar på NE R10 (varukostnad) även för tjänster; skattemässigt neutralt men en presentationsdetalj. Icke avdragsgill förvärvsmoms hanteras inte automatiskt (ovanligt för småföretag) — justera manuellt vid behov
- **Import av varor (utanför EU)** — momsen beräknas på BESKATTNINGSUNDERLAGET (tullvärde + tull + frakt) från Tullverkets tullräkning, INTE säljarfakturan. Bokförs 4545-47 (ruta 50), utgående 2616/2626/2636 (ruta 60/61/62), ingående 2645 (ruta 48). Beloppet användaren anger i momshjälpen är beskattningsunderlaget; varukostnad/tull bokförs separat. reverseChargeRows hanterar alla fyra lägena (eu-service/non-eu-service/eu-goods/non-eu-goods) — VoucherEntry.isReverseMode måste känna igen varje läge (härleds ur REVERSE_LABELS så inget läge kan glömmas)

---

## Bokföringsdomän

### Grundprincipen: dubbelbokföring

> **Summa debet = Summa kredit — alltid, utan undantag.**

### Kontoarter

| Kontoart | Svenska | Debet | Kredit |
|----------|---------|-------|--------|
| `asset` | Tillgång | Ökar | Minskar |
| `liability` | Skuld | Minskar | Ökar |
| `equity` | Eget kapital | Minskar | Ökar |
| `revenue` | Intäkt | Minskar | Ökar |
| `expense` | Kostnad | Ökar | Minskar |

I databasen: positivt tal = debet, negativt tal = kredit. För att visa intäkt som positivt i rapport: negera databassaldot.

### Typiska verifikationer

**Inköp med moms:**
- Kostnadskonto (5410 etc.) Debet: netto
- 2640 Ingående moms Debet: moms
- 1930 Bank Kredit: brutto

**Försäljning med moms:**
- 1930 Bank Debet: brutto
- Intäktskonto (3000 etc.) Kredit: netto
- 2610/2620/2630 Utgående moms Kredit: moms

### Momsberäkning
```
moms  = round(brutto × sats / (100 + sats), 2)
netto = round(brutto − moms, 2)
```
Satser: 6% → 2630, 12% → 2620, 25% → 2610 (utgående). Ingående alltid 2640.

### Balansräkningsekvationen
> **Tillgångar = Skulder + Eget kapital + Årets resultat**

### Rapporter är vyer på samma data
Alla rapporter läser `transactions`-tabellen. Det finns ingen separat rapportdatabas.

---

## Utvecklingsflöde
```bash
npm run dev          # lokal dev (http://localhost:5173/)
npm run test         # kör 713 enhetstester
npm run test:verify  # kör 80 verifieringar: alla beräkningar + tidsstämplar + Google Drive-synkskydd (scripts/verify-all.ts)
npm run test:e2e     # E2E i webbläsare (desktop + mobil) — kräver Chromium
npm run build        # produktionsbygge — verifiera alltid innan push
git push origin main # triggar deploy automatiskt (~40 sek)
```

---

## Modellstrategi

Huvudsessionen körs på den mest kapabla modellen (Fable 5 / Opus). Kostnadsoptimering sker genom **delegering till subagenter med fasta modeller** — inte genom att byta huvudmodell:

| Uppgiftstyp | Utförs av | Modell |
|---|---|---|
| Bokföringslogik, moms, SRU/SIE-serialisering, DB-migrationer, buggar med okänd rotorsak, arkitektur | **Huvudsessionen direkt** | Sessionens modell (Fable/Opus) |
| Rutin-UI enligt befintligt mönster, Tailwind-justeringar, enkla refaktoreringar, testuppdateringar | Subagent **`rutinarbete`** | Sonnet |
| Rena dokumentationsuppdateringar (README, todo, lessons) | Subagent **`dokumentation`** | Haiku |

Regler:
- Delegera PROAKTIVT när en uppgift matchar en subagent — vänta inte på uppmaning.
- Delegera ALDRIG bokföringslogik eller formatserialisering — fel där är tysta och juridiskt allvarliga.
- Blandade uppgifter delas upp: huvudsessionen gör den kritiska delen, subagenten resten.
- Verifiering efter subagentarbete: huvudsessionen kör alltid `npm run test` + `npm run build` innan commit.
- Agentdefinitionerna bor i `.claude/agents/` och är incheckade — uppdatera dem när policyn ändras.

---

## Delade regler (från claude-project-template)

@.claude/rules/effort-levels.md
@.claude/rules/workflow.md
@.claude/rules/verification.md
@.claude/rules/principles.md
@.claude/rules/security-architecture.md
@.claude/rules/apple-hig.md

Projektspecifikt: se `tasks/todo.md` för aktiv plan och `tasks/lessons.md` för tidigare korrigeringar.
Övriga agentträd: se `GEMINI.md` / `.agents/` (Antigravity & Gemini CLI) och `AGENTS.md` (Codex/Cursor m.fl.).


---

## Claude-kommandon

Slash-kommandon bor i `.claude/commands/` (incheckade). Åberopa med `/namn`.

| Kommando | Syfte | Effort |
|---|---|---|
| `/ultraplan` | Djupplanering: resonera igenom minst 3 angreppssätt, väg trade-offs, skriv detaljerad spec till `tasks/todo.md`. För arkitektur, migrationer, okända felmoder. | xhigh |
| `/ultracode` | Maximal rigor: orkestrera subagenter för parallell research/implementation, verifiera hårt (test + build + diff mot main) innan klart. För tvärgående ändringar över 5+ filer. | xhigh |
| `/plan` | Standardplanering: gå in i plan-läge, skriv checkbar plan till `tasks/todo.md`, stäm av innan implementation. | high |
| `/implement` | Genomför planen i `tasks/todo.md`: bocka av punkter löpande, förklara ändringar, verifiera. | high |
| `/review` | Granska diff mot `main`: kör `npm run test` + `npm run build`, leta regressioner, kontrollera edge-cases. | high |

Kommandona följer arbetsflödet ovan (Plan First → Verification Before Done) och delegerar enligt Modellstrategin.
