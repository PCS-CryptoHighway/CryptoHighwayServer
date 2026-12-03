/**
 * iOS SÖZLEŞMESİ — sunucu yanıtını uygulamanın KENDİ model dosyasıyla sınar.
 *
 * `JSONDecoder` eksik zorunlu alanda ya da yanlış tipte TÜM yanıtı reddeder: bir
 * alan eksikliği bir hücreyi değil bütün ekranı boşaltır. Alan listesi burada elle
 * yazılmaz, Swift dosyasından okunur; model değişirse nöbet onunla değişir.
 *
 * Yol: `CHW_IOS_KOK` (varsayılan bu makinedeki depo). Dosya yoksa HATA — sessiz
 * atlama yok (emsal: `tests/season/kavsak-haritasi.test.ts`).
 */
import fs from 'fs';
import path from 'path';

const IOS_KOK = process.env.CHW_IOS_KOK ?? '/Users/ustareader/Documents/CryptoHighwayIOS';

export type SwiftAlan = { ad: string; tip: string; istegeBagli: boolean };

/** iOS dosyası — yorumlar ayıklanmış. */
export function iosOku(goreliYol: string): string {
  const tam = path.join(IOS_KOK, goreliYol);
  if (!fs.existsSync(tam)) {
    throw new Error(`iOS DOSYASI YOK: ${tam} ⇒ sözleşme DOĞRULANAMADI (yol için CHW_IOS_KOK).`);
  }
  return fs
    .readFileSync(tam, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/** `struct <yapi>` içinde SAKLANAN alanlar (hesaplanan `var … { }` sayılmaz). */
export function swiftAlanlari(kaynak: string, yapi: string): SwiftAlan[] {
  const bas = kaynak.search(new RegExp(`\\bstruct\\s+${yapi}\\b`));
  if (bas < 0) throw new Error(`iOS yapısı yok: struct ${yapi}`);
  const ac = kaynak.indexOf('{', bas);
  let derinlik = 0;
  let son = ac;
  for (; son < kaynak.length; son++) {
    if (kaynak[son] === '{') derinlik++;
    else if (kaynak[son] === '}' && --derinlik === 0) break;
  }
  const govde = kaynak.slice(ac + 1, son);
  // Özel çözücü alan adlarını/tipleri değiştirebilir; o gün bu okuma yalan söyler.
  if (/\bCodingKeys\b|\binit\s*\(\s*from\b/.test(govde)) {
    throw new Error(`struct ${yapi} özel çözücü taşıyor — bu nöbet onu okuyamaz, güncelle.`);
  }
  return [...govde.matchAll(/^\s*(?:let|var)\s+(\w+)\s*:\s*([^\n={]+?)\s*$/gm)].map(m => ({
    ad: m[1],
    tip: m[2].replace(/\?$/, ''),
    istegeBagli: m[2].endsWith('?'),
  }));
}

function tipUyar(tip: string, deger: unknown): boolean {
  if (tip === 'String') return typeof deger === 'string';
  if (tip === 'Int') return Number.isInteger(deger);
  if (tip === 'Double') return typeof deger === 'number';
  if (tip === 'Bool') return typeof deger === 'boolean';
  if (/^\[\w+\]$/.test(tip)) return Array.isArray(deger);
  throw new Error(`nöbet bu Swift tipini tanımıyor: ${tip}`);
}

/**
 * `JSONDecoder`ın düşeceği yerler (boş = çözülür). Fazladan anahtar serbest; isteğe
 * bağlı alan eksik/`null` olabilir ama YANLIŞ TİPTE gelirse o da düşürür.
 */
export function swiftCozumHatalari(alanlar: SwiftAlan[], nesne: Record<string, unknown>): string[] {
  const hatalar: string[] = [];
  for (const { ad, tip, istegeBagli } of alanlar) {
    const deger = nesne[ad];
    if (deger === undefined || deger === null) {
      if (!istegeBagli) hatalar.push(`${ad}: yok (zorunlu ${tip})`);
    } else if (!tipUyar(tip, deger)) {
      hatalar.push(`${ad}: ${JSON.stringify(deger)} — ${tip} değil`);
    }
  }
  return hatalar;
}
