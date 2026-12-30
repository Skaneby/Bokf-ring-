import { getAiSettings, GEMINI_MODEL } from './ai';

export interface ReceiptData {
  date?: string;            // YYYY-MM-DD
  amount?: number;          // inkl. moms
  vatRate?: 0 | 6 | 12 | 25;
  vendor?: string;
  vatDir?: 'in' | 'out';   // in = inköp/kvitto, out = försäljning/faktura
}

// Användarvänligt felmeddelande när användaren inte lagt in någon egen
// Gemini-nyckel. Skanningsflödena visar detta direkt, så det pekar exakt
// på var nyckeln matas in. Exponeras som konstant så UI kan känna igen fallet.
export const OCR_NO_KEY_MESSAGE =
  'Ingen Gemini-nyckel. Gå till AI-fliken, klicka på kugghjulet, klistra in ' +
  'din egen (gratis) nyckel och tryck "Validera och spara" — samma nyckel ' +
  'används sedan för att skanna kvitton.';

// Har användaren en egen nyckel inlagd? (Skanningsflödena kan förkolla innan
// de startar en batch, så vi slipper fela på varje enskilt kort.)
export async function hasOcrKey(): Promise<boolean> {
  const { apiKey } = await getAiSettings();
  return apiKey.trim().length > 0;
}

// Sanerar felmeddelanden från OCR-flödet så att varken API-nycklar eller råa
// SDK-detaljer visas i UI:t.
export function sanitizeOcrError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw === OCR_NO_KEY_MESSAGE) return OCR_NO_KEY_MESSAGE;
  const cleaned = raw
    .replace(/AIza[A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]');
  if (/API_KEY_HTTP_REFERRER_BLOCKED|referer/i.test(cleaned)) {
    return 'Gemini-nyckeln blockeras av webbplatsbegränsningen — tillåt https://skaneby.github.io/* i Google Cloud Console.';
  }
  if (/API key not valid|API_KEY_INVALID|400|403/i.test(cleaned)) {
    return 'Gemini-nyckeln avvisades — kontrollera den under AI-fliken.';
  }
  if (/quota|429/i.test(cleaned)) {
    return 'Gemini-kvoten är slut — försök igen senare.';
  }
  if (/JSON|Unexpected token/i.test(cleaned)) {
    return 'Kunde inte tolka svaret från Gemini — försök igen eller fyll i manuellt.';
  }
  return 'Kunde inte läsa kvittot. Kontrollera internetanslutningen och försök igen.';
}

export async function scanReceipt(file: File): Promise<ReceiptData> {
  // Använd användarens EGNA lokalt sparade nyckel (samma som AI-chatten).
  // Ingen nyckel bäddas in i appen — varje användare har sin egen kvot och
  // inget hemligt läcker via den publika bundeln.
  const { apiKey } = await getAiSettings();
  const key = apiKey.trim();
  if (!key) throw new Error(OCR_NO_KEY_MESSAGE);

  try {
    const base64 = await toBase64(file);
    // Ladda SDK:n först när skanning används — hålls utanför startbundeln
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey: key });

    const prompt = `Du är en assistent som läser kvitton och fakturor.
Analysera bilden och extrahera följande information i JSON-format:
{
  "date": "YYYY-MM-DD eller null",
  "amount": totalbelopp inklusive moms som nummer eller null,
  "vatRate": momssats i procent (0, 6, 12 eller 25) eller null,
  "vendor": leverantörens namn eller null,
  "vatDir": "in" om dokumentet är ett inköpskvitto eller leverantörsfaktura (du köper något), "out" om det är en kundfaktura (du säljer något). Butikskvitton är alltid "in".
}
Svara ENBART med giltig JSON, ingen annan text.`;

    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      input: [
        { type: 'text', text: prompt },
        {
          type: 'image',
          data: base64,
          mime_type: (file.type || 'image/jpeg') as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'image/heif',
        },
      ],
      store: false,
    });

    const text = (interaction.output_text ?? '').trim().replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(text);

    return {
      date:    isValidDate(parsed.date) ? parsed.date : undefined,
      amount:  typeof parsed.amount === 'number' ? parsed.amount : undefined,
      vatRate: [0, 6, 12, 25].includes(parsed.vatRate) ? parsed.vatRate : undefined,
      vendor:  typeof parsed.vendor === 'string' ? parsed.vendor : undefined,
      vatDir:  parsed.vatDir === 'out' ? 'out' : 'in', // default 'in' — most scanned docs are purchase receipts
    };
  } catch (err) {
    throw new Error(sanitizeOcrError(err));
  }
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1]);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function isValidDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}
