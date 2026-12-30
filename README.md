# Lokal Bokföring

Ett komplett bokföringsprogram för svenska enskilda firmor — helt i webbläsaren. All data lagras lokalt (IndexedDB), ingen backend, inga konton, ingen prenumeration.

**Live:** https://skaneby.github.io/Bokf-ring-/

## Funktioner

- **Bokföringsdatabas som fil** — namnge din bokföring och välj var `.bokforing.json` sparas; appen minns filen, auto-sparar varje ändring och öppnar den med ett klick vid nästa besök (Chrome/Edge; annars webbläsarlagring med namn)
- **Dubbelbokföring** med automatisk balansvalidering (debet = kredit, alltid)
- **BAS-kontoplan** med 76 standardkonton, fullt redigerbar
- **Momshjälp** — ange bruttobelopp och momssats (6/12/25 %), raderna fylls i automatiskt
- **Omvänd skattskyldighet & import** — bokför inköp från utlandet (tjänst från EU/utanför EU, varor från EU samt import av varor från land utanför EU) med ett klick; appen beräknar utgående och ingående moms och fyller momsdeklarationens rutor 20–32 samt 50–62 automatiskt
- **OCR-skanning & massaskanning** — fota ett eller flera kvitton samtidigt, Gemini Vision läser datum, belopp, moms och leverantör parallellt; bilderna sparas automatiskt som bilagor
- **Kvittobilagor** — bifoga bilder/PDF:er till verifikat, öppna dem från huvudboken; följer med i backupen
- **Gemini-import** — klistra in JSON från en Gemini Gem och bokför flera verifikationer i ett svep, med kontoförslag från AI, ordbok och bokföringshistorik
- **Fakturering** — löpande nummerserie (obruten enligt bokföringslagen), egen HTML-mall eller standardmall; fakturafilen arkiveras som den skapades och laddas ned lokalt; skicka via e-post/dela/utskrift; registrera betalning bokför enligt faktura- eller kontantmetoden
- **Snabbval** — eget uttag, egen insättning, F-skatt och egenavgifter med ett klick
- **Rapporter** — resultaträkning, balansräkning, huvudbok (sök + paginering), momsrapport — allt filtrerbart per år/kvartal/månad
- **Skatt & deklaration** — NE-bilagan (SKV 2161) sammanställs automatiskt, egenavgifter beräknas per åldersgrupp, momsdeklarationens rutor summeras, årsavslut med ett klick
- **SIE4** — import och export för utbyte med Fortnox, Visma och redovisningsbyråer
- **JSON-backup** — ladda ned och återställ hela bokföringen som en fil
- **Google Drive-sync** *(valfritt)* — om `VITE_GOOGLE_CLIENT_ID` är konfigurerat kan du synka bokföringen privat mellan dina enheter via din dolda `appDataFolder` på Google Drive (exkluderar alltid din AI-nyckel)
- **AI-hjälp** — inbyggd chattbot som kan svensk skatt, juridik och bokföring och känner din kontoplan; kräver din egen (gratis) Gemini-nyckel som valideras och lagras lokalt. Kontextuella hjälprutor (t.ex. vid omvänd moms) startar chatten fokuserad på det du håller på med
- **Onboarding** — pedagogisk 8-stegsguide vid första start, alltid tillgänglig via "Visa guiden"
- **PWA** — installeras på hemskärmen, uppdateras automatiskt
- **Deklaration via fil** *(beta)* — NE-bilagan (enskild firma) och INK2R/INK2S (aktiebolag) exporteras som SRU-filer (INFO.SRU + BLANKETTER.SRU) med inlämningsguide; fältkoder för NE och INK2R verifierade mot BAS kopplingstabeller

## Kom igång lokalt

Kräver Node.js 20+.

```bash
npm install
npm run dev        # http://localhost:3000/
```

OCR-skanning och AI-chatten använder din **egna** Gemini-nyckel som du lägger in direkt i appen (AI-fliken → kugghjulet → "Validera och spara"). Nyckeln hämtas gratis på https://aistudio.google.com/apikey och lagras bara lokalt i din webbläsare — ingen nyckel bäddas in i appen. Utan nyckel fungerar allt utom skanning och chatt.

## Utveckling

```bash
npm run test          # 715 enhetstester (tsx + fake-indexeddb)
npm run test:verify   # 80 verifieringar: alla beräkningar + tidsstämplar + Google Drive-synk (scripts/verify-all.ts)
npm run test:e2e      # 9 E2E-tester (10 körningar: desktop 1280px + mobil 375px, Playwright)
npm run lint          # typkontroll (tsc --noEmit)
npm run build         # produktionsbygge till dist/
```

## Deployment

Push till `main` triggar GitHub Actions som bygger och deployar till GitHub Pages (~40 sekunder). Ingen manuell hantering — se `.github/workflows/deploy.yml`.

## Teknikstack

| | |
|---|---|
| UI | React 19 + TypeScript + Tailwind CSS v4 |
| Bygge | Vite 6 + vite-plugin-pwa |
| Lagring | Dexie.js (IndexedDB) — allt stannar i din webbläsare |
| AI | @google/generative-ai (Gemini 2.5 Flash) |
| Datum | date-fns med svensk locale |

## Dataintegritet

All bokföringsdata lagras enbart i din webbläsares IndexedDB (samt ev. i din lokala `.bokforing.json`-fil). Ingenting skickas till någon server med två valfria undantag:
- **Google Gemini API** vid OCR-skanning eller AI-chatt, om du lagt in din egen API-nyckel och använder funktionen. Nyckeln lagras enbart lokalt i webbläsaren och inkluderas aldrig i backup-filer eller Drive-sync.
- **Google Drive (`appDataFolder`)** om Google Drive-sync är konfigurerat och du aktivt loggar in.

Ta regelbunden JSON-backup — webbläsardata kan raderas av dig själv eller systemet.
