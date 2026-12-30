# Todo — Lokal Bokföring

## Status: December 2026

### Skatteverket SRU-verifiering inför deklaration maj 2027 (Enskild firma / NE)
- **Fas 1 — Nu / januari 2027 (format & kodrättningar):**
  - [x] Rättat `#POSTNR` och `#POSTORT` som obligatoriska i `INFO.SRU` (`CompanySettings`, `InvoiceSettings`, `extractCompanyPostal()`, `serialize.ts`, `parse.ts`)
  - [x] Tagit bort `#FIL_SLUT` ur `INFO.SRU` (slutar på `#MEDIELEV_SLUT` enligt Skatteverkets specifikation; `#FIL_SLUT` behålls enbart i `BLANKETTER.SRU`)
  - [x] Ändrat fält `7011`/`7012` till `ÅÅÅÅMMDD` utan bindestreck (`20260101` / `20261231`) i `neSru.ts` och `ink2.ts` samt lagt till explicit `2026: 'P4'`
  - [x] Spärrat tecknet `#` (`0x23`) i `src/lib/sru/encoding.ts`
  - [x] Uppdaterat `SruExportPanel.tsx` för enskild firma (NE) med direktimport i *Min inkomstdeklaration* + länk till Filöverföring/testtjänsten
  - [ ] Ladda ned Skatteverkets `Ändringar från och med 2026P4 (zip)` och kontrollera NE:s fältnamnstabell (`NE-2026P4`, `B1–B16`, `R1–R11`, teckenkonvention `*`/`+`/`-`) samt ta beslut om ev. export av `R12–R48`
- **Fas 2 — Februari 2027 (Skatteverkets testtjänst):**
  - [ ] Testkör `INFO.SRU` + `BLANKETTER.SRU` med officiellt testpersonnummer (aldrig skarpt personnummer) i Skatteverkets testtjänst för Filöverföring — mål: mottagningskvittens utan nivå 1- eller nivå 2-fel
  - [ ] Testa vinst, förlust/negativa belopp, `åäöÅÄÖ` (ISO 8859-1) och utelämnade nollrader; spara testkvittensen
- **Fas 3 — Från 16 mars 2027 (Skarp provimport utan signering):**
  - [ ] Logga in på *Min inkomstdeklaration* → **Bilagor → Importera** vid *NE* → välj enbart `BLANKETTER.SRU`
  - [ ] Verifiera bekräftelsen *"Import av filen har lyckats"*, att `B1–B16` / `R1–R11` matchar appens `Deklaration`-flik på kronan, att `åäö` visas rätt och att balansekvationen (`B9 = B10 + B14 + R47`) stämmer
- **Fas 4 — April / senast 3 maj 2027 (Skarp inlämning):**
  - [ ] Komplettera eventuella skattemässiga justeringar (`R12–R48`, egenavgifter, räntefördelning m.m.) i *Min inkomstdeklaration*
  - [ ] Dubbelkolla exakt sista inlämningsdatum på Skatteverkets "Viktiga datum" (2 maj 2027 är en söndag → troligen 3 maj 2027)
  - [ ] Signera med BankID på *Mina sidor*, spara inlämningskvittensen (PDF) och markera stegen i appens `SruExportPanel`

### Mall-synk (claude-project-template) & säkerhetsgranskning ✓
- [x] Synkat `.claude/rules/`, `.claude/settings.json`, `.claude/agents/code-reviewer.md`, `.agents/` och `.gemini/` från `claude-project-template` (behöll egna svenska `.claude/commands/*.md`, `dokumentation.md` och `rutinarbete.md`)
- [x] Lagt till `GEMINI.md` och `AGENTS.md` (med pekare till `CLAUDE.md`) samt uppdaterat `.gitignore` (spårar agentträd, ignorerar lokala overrides + `*.key`/`*.pem`/`*.p12`/`*service-account*.json`)
- [x] Uppdaterat `CLAUDE.md` (Dexie v5 + `customers`, `BatchScan`, `DriveSync`, `SruExportPanel`, `gdrive.ts`, `@.claude/rules/*`-importer, 713 tester) och `README.md`
- [x] Lagt till säkerhetskontroll i `.claude/commands/review.md`
- [x] Härdat faktura-HTML (`esc`, `isDataImage` blockerar SVG, `sanitizeInvoiceHtml` inkl. `<base>`/`vbscript:`/`data:text/html`, `injectPrintCsp`, `sandbox="allow-same-origin"` i `InvoicePreview`) och `declaration.ts` (`esc` + `blankettTitle`)
- [x] Blockerat `image/svg+xml` i `attachments.ts` och lagt till `noopener,noreferrer` + tvingad nedladdning för osäkra MIME-typer
- [x] Lagt till `sanitizeOcrError()` i `ocr.ts` och kopplat in i `BatchScan.tsx` så API-nycklar/råa SDK-fel aldrig visas i UI
- [x] Flyttat Google OAuth `access_token` från URL-query till POST-body i `gdrive.ts`
- [x] Förbättrat BYOK-hygien i `AiChat.tsx` (ingen förifylld nyckel, rensas efter validering, `autoComplete="off"`, `data-1p-ignore`, `data-lpignore="true"`)
- [x] Lagt till `no-referrer` i `index.html` och säkerhetsheaders i `netlify.toml`
- [x] Tagit bort oanvända `sharp` (devDep) och kört icke-brytande `npm audit fix` (21 → 4 sårbarheter: **0 critical, 0 high, 4 moderate**)
- [x] Lagt till `src/vite-env.d.ts` (`/// <reference types="vite/client" />`) — `npm run lint` passerar med 0 fel
- [x] Lagt till 11 säkerhetstester i `src/test.ts` (sektion 31) och ett `@desktop` säkerhets-E2E-test i `e2e/app.spec.ts`

- [x] Härdat Google Drive-synk i `src/lib/gdrive.ts` med konfliktskydd (`remote-newer`, `local-newer`, `different`, `empty-local`, tidsstämpel-konflikt vid samma revision), revisionsökning (`bumpIdentity()`), mutex (`isSyncing`), read-back-verifiering efter uppladdning och try/catch i `DriveSync.tsx`
- [x] Infört obligatoriska tidsstämplar (`created_at` + `updated_at`) via Dexie-hooks på alla 7 datatabeller i `src/db.ts`, `latestPostAt` + 64-bitars FNV-1a-kontrollsumma + `verifyBackupIntegrity()` i `src/lib/backup.ts`
- [x] Lagt till responsiv varningsbanner för osynkad DB / synkfel / osynkade ändringar + `beforeunload`-skydd i `src/App.tsx` och verifierad synkstatus i `src/components/DriveSync.tsx`
- [x] Skapat `scripts/verify-all.ts` (`npm run test:verify`) — verifierar samtliga beräkningar (Svit A) samt 11 Google Drive-synk-, tidsstämpel-, checksumma- och read-back-invarianter (Svit B)
- [x] Granskat & härdat UI-kalkyler och tabeller: `formatCurrency()` klämmer `−0,00`/`1e-16`, `ResultatTab`/`BalansTab` använder ren `reduce()` och döljer dammposter (`< 0,005`), `SkattTab` visar nu rutorna `20–32` & `50–62` (matchar `MomsTab` och summerar exakt till ruta `49`), `VoucherEntry` accepterar svenskt decimalkomma, plus `@desktop UI-tabeller` E2E-test över alla 7 rapport-/översiktsvvyer

**Review:**
- **Lint (`tsc --noEmit`):** 0 fel.
- **Enhetstester (`npm run test`):** 715 godkända, 0 misslyckade (inkl. `formatCurrency(-0)` och v1-backup utan checksumma).
- **Verifieringsskript (`npm run test:verify`):** 80 godkända, 0 misslyckade (Svit A beräkningar + Svit B Google Drive-synk, tidsstämplar, checksumma & read-back-verifiering).
- **E2E (`npm run test:e2e`):** 10/10 godkända (7 desktop + 3 mobil, inkl. `@desktop UI-tabeller` som verifierar Översikt, Resultaträkning, Balansräkning, Huvudbok, Moms, Skatt & Deklaration samt Deklaration NE i webbläsaren).
- **Bygge (`npm run build`):** Rent produktionsbygge (PWA `generateSW`, 24 entries / 696,47 KiB).
- **Nyckelskanning (`dist/`):** `CLEAN` — inga AI-nycklar i bundeln eller git-historiken.
- **Kvarvarande beroendeadvisories:** 4 moderate i `glob`/`minimatch` via `vite-plugin-pwa@1.2.0` (kräver `--force` nedgradering till `1.1.0`; lämnas tills uppströms-patch släpps).

## Status: Juli 2026

### Kritiskt att göra manuellt

- [ ] **Rensa gammal service worker på Android** — om senaste ändringar inte syns:
  - Öppna Chrome (inte hemskärmsgenvägen)
  - Tre punkter → Inställningar → Webbplatsinställningar → Alla webbplatser
  - Hitta `skaneby.github.io` → Rensa och återställ
  - Alternativ: öppna appen med `?reset=1` i URL:en (OBS: raderar även bokföringsdata)

### Klart ✓

**Kärnfunktioner**
- [x] Dubbelbokföring med balansvalidering
- [x] Balanscheck räknar enbart på rader med valt konto (inte tomma formulärrader)
- [x] Momssplit: 6% / 12% / 25% ingående och utgående
- [x] OCR-skanning med Gemini Vision — kvitton klassificeras korrekt som ingående
- [x] Dashboard med KPI-kort
- [x] Rapporter: Resultat, Balans, Huvudbok, Skatt & Deklaration, Säkerhetskopiering
- [x] SIE4-export och import (merge/replace, CP437-avkodning)
- [x] JSON-backup export och import
- [x] "Byt bokföring" — tvåstegsbekräftelse i Rapporter → Säkerhetskopiering
- [x] SIE4-import på välkomstskärmen (vid tom DB)
- [x] PWA med auto-uppdatering (skipWaiting + clientsClaim + autoUpdate)
- [x] Deployment: GitHub Actions → main → GitHub Pages (~40 sek)

**Skatt & egenföretagare (juli 2026)**
- [x] NE-bilagan (SKV 2161) — automatisk sammanställning R1–R48
- [x] Egenavgifter — beräkning per åldersgrupp + bokning med ett klick (8422/2514)
- [x] Momsdeklaration — rutorna 05, 10, 11, 12, 48, 49
- [x] Snabbval i Bokför: eget uttag, F-skatt (2510), egen insättning, egenavgifter

**Gemini-import (juli 2026)**
- [x] Klistra in JSON från Gemini Gem → granska → bokför
- [x] Kontoförslag i tre nivåer: Gemini → ordbok (25+ nyckelord) → historik
- [x] Huvudboksförhandsvisning per rad innan bokning

**Stabilitet & arkitektur (juli 2026)**
- [x] React ErrorBoundary — renderfel visar felmeddelande istället för vit skärm
- [x] Hooks-bugg fixad — useEffect efter early returns orsakade vit skärm
- [x] DB-patch vid uppstart — befintliga användare får nya standardkonton automatiskt
- [x] F-skatt-mall bokar mot 2510 Skatteskulder (var felaktigt 2013 Egna uttag)
- [x] Reports.tsx uppdelad i 5 flik-komponenter (components/reports/)
- [x] Huvudbok paginerad (25 verifikationer/sida)
- [x] Skyddad kontoradering — konton med transaktioner kan inte raderas
- [x] Auto-navigering tillbaka till Rapporter efter verifikationsredigering
- [x] 584 enhetstester — bokföringsscenarier, SIE, skatt, Gemini-import, fakturering, SRU, deklaration, smoke tests

**Bokför-guiden: databasfil först (juli 2026)**
- [x] Guide överst i Bokför-fliken när bokföringen saknar databasfil: förklarar risken pedagogiskt
- [x] "Skapa databasfil"-knapp kopplar den PÅGÅENDE bokföringen till fil direkt (ingen omväg via Byt bokföring) — auto-sparningen startar omedelbart
- [x] Fallback utan FS-stöd: "Ladda ned backup nu"-knapp istället
- [x] Avfärdbar per session ("Senare — jag förstår risken"); onboarding + AI-guiden förklarar flödet

**Databasidentitet & synkkontroll (juli 2026)**
- [x] Varje bokföring får unikt databas-ID + revision + tidsstämpel (stämplas i filen vid varje sparning)
- [x] Vid öppning jämförs fil ↔ webbläsare: samma & synkad → tyst; filen nyare (annan dator) → tyst
- [x] Webbläsaren nyare → pedagogisk konfliktvy med versionskort och två säkra val
- [x] Annat ID → tydlig varning "Det här är en annan bokföring" innan webbläsarkopian ersätts
- [x] Identiteten adopteras vid inläsning; äldre filer utan ID får nytt; "Byt bokföring" ger nytt ID
- [x] Sparloop-skydd: identitets-/filmeta-skrivningar triggar inte auto-sparning
- [x] Sidomenyn visar synkstatus med version: "Synkad med fil · v128"

**Bokföringsdatabas som fil (juli 2026)**
- [x] Skapa bokföring: namnge + välj var .bokforing.json-filen sparas (File System Access API)
- [x] Appen minns filen: vid nästa besök visas "Öppna <namn>" — ett klick läser in databasen
- [x] Auto-sparning till filen vid varje ändring (debounced) med sparstatus i sidomenyn
- [x] Bokföringens namn visas i sidomenyn; "utan fil"-läge med backup-varning för Firefox/Safari
- [x] Skydd: "Byt bokföring" kopplar från filen FÖRST — en tömd databas skrivs aldrig till filen
- [x] Öppna befintlig bokföringsfil från startskärmen (flytta mellan datorer)

**Full dataintegritet i bokföringsfilen (juli 2026)**
- [x] Backup/fil (v3) sparar nu ALLT: fakturor, deklarationer OCH företagsinställningar (fakturamall, uppgifter, nästa fakturanummer) — tidigare tappades dessa vid filöppning/återställning
- [x] Nummerserien bevaras över datorer (nextInvoiceNumber i backupen) — ingen dubblett/lucka
- [x] AI-nyckeln (hemlighet) och filhandtaget ingår EJ i filen; manipulerad backup kan inte injicera dem
- [x] wipeBokforing: "Byt bokföring"/återställning rensar även fakturor/deklarationer/företagsuppgifter (ny bokföring ärver inget); AI-nyckel + onboarding behålls
- [x] applyBackupData rensar+återställer invoices/declarations korrekt (tidigare stale-data kvar)

**iOS/Safari vit skärm-fix + robust start (juli 2026)**
- [x] crypto.randomUUID (Safari <15.4) → genId() med UUID v4-fallback, kraschar aldrig
- [x] Aldrig oändlig vit skärm: synlig startspinner + felskärm med "Ladda om"/"Rensa cache" vid init-timeout (10 s) eller fel
- [x] Automatisk återhämtning från förlegad service worker/borttagna chunkar (main.tsx) — rensar SW+cache och laddar om en gång (loop-skydd)
- [x] E2E: WYSIWYG-fakturadesign verifierad på mobil (375px) — färg/rubrik/live-förhandsvisning + ingen horisontell scroll

**WYSIWYG-fakturamall (juli 2026)**
- [x] Visuell temaredigerare: accentfärg, rubrikfärg, typsnitt, rubriktext, fottext, logotyp
- [x] Live-förhandsvisning (iframe) uppdateras direkt medan man justerar
- [x] Mallen GENERERAS från temat (buildTemplateFromTheme) → kopplingarna kan aldrig brytas visuellt
- [x] Logotyp bäddas in som data-URI (max 500 kB, fungerar offline); temavärden saneras mot injektion
- [x] Avancerat HTML-läge kvar för proffs (rå template vinner över temat), med kopplingskontroll
- [x] Grundmall = temat med standardvärden; "Återställ grundmall" nollställer båda

**Anpassbar fakturamall (juli 2026)**
- [x] Grundmallen med alla {{kopplingar}} är standard; användaren anpassar färg/text/typsnitt/layout i appen
- [x] HTML-import BORTTAGEN — godtycklig HTML kan inte garantera fältkopplingar; man redigerar grundmallen istället
- [x] Kritiska kopplingar (number/date/customerName/rows/grossTotal/companyName) BLOCKERAR sparning om de tas bort
- [x] Rekommenderade fält (förfallodatum/moms/orgnr/momsnr/adress) VARNAR men tillåts
- [x] Live-validering i editorn, förhandsgranska ändringar, börja om från grundmallen

**Ny fakturamall (juli 2026)**
- [x] Professionell designmall som standard (navy/teal), självständig inline-CSS — arkivfilen renderas offline långt senare (ingen CDN)
- [x] Nya fält: kontaktperson (Vår referens), bank, IBAN, F-skatt-flagga; per faktura: Er referens (kundreferens)
- [x] Statusbadge på fakturan speglar obetald/betald/makulerad; tomma valfria fält döljs
- [x] Förhandsgranskning i Inställningar uppdaterad; fältvärden HTML-escapas

**Fakturaarkiv & utskick (juli 2026)**
- [x] Fakturafilen arkiveras i databasen exakt som den skapades — senare ändringar av uppgifter/mall påverkar aldrig arkivet
- [x] "Visa"-knapp öppnar den arkiverade fakturan; alla utskick använder arkivfilen
- [x] Auto-nedladdning av fakturafilen till datorn vid skapande (inställning, på som standard)
- [x] E-post-knappen laddar ned filen + öppnar mailprogrammet förifyllt (mottagare, belopp, bankgiro, förfallodatum) — mailto kan aldrig bifoga filer (webbstandard)
- [x] Statusfilter i fakturalistan: Alla / Obetalda (räknare) / Betalda

**Fakturering (juli 2026)**
- [x] Fakturor med löpande, obruten nummerserie (räknas bara uppåt, återanvänds aldrig)
- [x] Bokföring enligt fakturametoden (vid skapande, 1510) eller kontantmetoden (vid betalning)
- [x] Registrera betalning + makulera (bokför reversering)
- [x] HTML-fakturamall — standard eller importerad egen mall med {{tokens}}
- [x] Skicka: skriv ut/PDF, ladda ned, dela (Web Share), e-post
- [x] Företagsinställningar: orgnr, momsnr, bankgiro, betalningsvillkor
- [x] Nytt konto 1510 Kundfordringar (patchas in i befintliga databaser)

**AI-formatering & skapa bokföring (juli 2026)**
- [x] AI-svaren renderas som formaterad Markdown (egen säker parser, ingen rå HTML): rubriker, listor, konteringstabeller, kodblock, fetstil
- [x] Systemprompten kräver pedagogiskt format: kort svar först, konteringar ALLTID som tabell | Konto | Debet | Kredit |, numrerade appinstruktioner, 💡-tips
- [x] AI:n kan förklara hur man skapar/byter bokföring (startskärmens tre val + "Byt bokföring" med raderingsvarning)
- [x] Ny förslagsfråga "Hur skapar jag en ny bokföring?" + onboarding-tips om bytesflödet

**AI-hjälp & onboarding (juli 2026)**
- [x] AI-chattbot (flik "AI-hjälp"): expert på svensk skatt/juridik/bokföring + appen själv
- [x] Kräver användarens egen Gemini-nyckel — valideras med testanrop, lagras lokalt
- [x] Utan validerad nyckel svarar boten med instruktion om hur nyckeln läggs in
- [x] Systemprompt med användarens kontoplan, datamängd och komplett appguide
- [x] Pedagogisk onboarding: 8-stegsguide (dubbelbokföring, moms, fakturor, deklaration, backup)
- [x] Guiden visas automatiskt första gången + kan öppnas när som helst via "Visa guiden"

**E2E-tester (juli 2026)**
- [x] Playwright-svit (e2e/app.spec.ts): 6 tester × 2 viewports — desktop 1280px + mobil 375px
- [x] Grundflöde: välkomst → onboarding → momsbokning → verifierade KPI-belopp (körs i BÅDA lägena)
- [x] Fakturaflöde: inställningar → skapa → bokförd → betald → resultat/balans/huvudbok stämmer
- [x] Deklaration: NE-rader, justering med live-omräkning, SRU-nedladdning (rätt filnamn), INK2-växel
- [x] Gemini-import UI, AI-gate utan nyckel, backupnedladdning, skyddad kontoradering
- [x] Mobil: hamburgermeny, formuläretiketter, touch-bokning, ingen horisontell scroll
- [x] npm run test:e2e / test:e2e:desktop / test:e2e:mobil

**Optimeringar (juli 2026)**
- [x] Halvskrivna verifikationer överlever flikbyte (VoucherEntry hålls monterad)
- [x] Lazy loading: Gemini SDK + fyra flikar utanför startbundeln (401 → 364 kB)
- [x] Enhetliga inline-bekräftelser (inga window.confirm/alert)
- [x] Mobil: inputMode=decimal, safe-area-insets, större touch-ytor, responsiva fakturarader
- [x] Tillgänglighet: aria-labels på ikonknappar och radväljare
- [x] @types/react installerat — typkontrollen fungerar på riktigt

### Deklarationsmodul (planerad — spec klar)

Spec: `docs/deklarationsmodul-spec.md` (SRU-filöverföring + manuell deklaration + framtida API-spår)

- [x] M0: `lib/sru/` — datamodell, serialiserare, golden files, property-tester (32 nya tester)
- [x] M1: Spår 0 — blankettvy NE med manuella justeringar, utskrift, INK1-summering (29 nya tester)
- [x] M2: Spår A — SRU-export (INFO.SRU + BLANKETTER.SRU), validering, inlämningsguide (20 nya tester)
  - NE:s fältkoder VERIFIERADE mot BAS kopplingstabell (B1=7200…B16=7383, R1=7400…R11=7440); underlag: docs/underlag-NE-kopplingstabell-BAS.pdf
  - Blankettvyn utökad med balansposterna B1-B16 (ackumulerade saldon per bokslutsdagen)
  - Justeringsrader (R12-R48) exporteras EJ ännu — saknar verifierade koder, kompletteras i e-tjänsten
- [x] M3 (INK2-delen): blankettvy INK2R/INK2S för aktiebolag + SRU-export
  - INK2R:s fältkoder VERIFIERADE mot BAS kopplingstabell (2.1=7201 … 3.27=7550) inkl. nettoposter med teckenberoende kod; underlag: docs/underlag-INK2-kopplingstabell-BAS.pdf
  - Blankettvyn följer officiell postnumrering (2.1-2.50, 3.1-3.27)
  - INK2S (4.x) exporteras EJ — ej kontomappad, kompletteras i e-tjänsten
  - Byråstöd/roller/auditlogg kräver plattformsspåret (backend, flera användare) — utanför lokal app-scope, se docs/deklarationsmodul-spec.md §3-4
- [ ] M4: Spår B — API-integration mot Skatteverket (kräver avtal + verifierad tjänstebeskrivning)
- [x] Blankettkod NE-2025P4 verifierad mot blankett SKV 2161 utg. 13 (docs/underlag-NE-blankett-SKV2161-2025.pdf)
- [x] Justeringsradernas numrering rättad mot blanketten: R13 kostnader ej avdrag, R14 intäkter ej upptas (R12 = överföring av R11)
- [ ] Verifiera kvarvarande mot Skatteverket: fältkoder för NE:s justeringsrader R12-R48 och INK2S 4.x (kräver SKV:s fältlista), INK2-blankettens P-suffix, encoding — kör första fil i SKV:s testtjänst

### Öppet / Förbättringar (prioriterade)

- [x] **P1 — Sökfunktion i huvudbok**: sök på beskrivning/datum/konto/belopp, träffräknare, filtrering före paginering (via rutinarbete-agenten)
- [x] **P2 — Periodfiltrering i rapporter**: år/kvartal/månad-väljare; resultat/huvudbok/moms = periodens transaktioner, balans = ackumulerat t.o.m. periodslut (lib/period.ts)
- [x] **P3 — Momsrapport per period**: ny flik "Moms (period)" — rutorna 05/10-12/48/49 för vald redovisningsperiod
- [x] **P4 — Årsavslut**: resultatdisposition 8999→2019 (31/12) + omföring 2013/2018/2019→2010 (1/1); resultaträkningen för stängt år opåverkad (8999 exkluderas); dubbelavslut spärrat
- [x] **P5 — Kvittobilagor**: bild/PDF max 8 MB per verifikat (DB v4); bifoga i Bokför (auto vid OCR-skanning) och Huvudbok; öppna/radera; följer med i JSON-backup (v2, base64); kaskadraderas med verifikatet
- [x] Export av NE-bilagan som utskriftsvänlig vy — klar via "Skriv ut underlag" i Deklarationsfliken

### Framtida moduler (underlag finns)

- [ ] KU-filer (kontrolluppgifter KU10-KU81) — XML-format; fältlista uppladdad (Bilaga 2b Fältlista 9.0)
- [ ] Arbetsgivardeklaration på individnivå (AGI) — XML-format; fältlista uppladdad (Bilaga Fältlista 1.1.17.1)
- OBS: dessa är ANDRA format än SRU — inkomstdeklarationens fältkoder verifieras via SKV 269/Fältlistor för inkomstdeklaration
