/**
 * APPLE İLE GİRİŞ — uygulama kimliğindeki yetenek YAPILANDIRMASI (salt-okur · 2026-09-19)
 *
 *   npx dotenv -e secrets/asc-auth.env -- npx tsx scripts/asc-apple-giris-yetenegi.ts
 *
 * 45 günde gerçek cihazda `apple.1000` ×57 (6 kurulum, hepsi iOS 26.6.1) ve kod tarafı
 * standart (istek · nonce · çapa · temsilci tutuluyor); imza yetkisi hem uygulamada hem
 * gömülü profilde VAR. Sıradaki şüpheli Apple Developer'daki App ID yapılandırması —
 * yeteneğin kendisi açık mı, ayarı ne (birincil App ID mi, bir gruba mı bağlı).
 * Hiçbir şey yazmaz.
 */
import fs from 'fs';
import jwt from 'jsonwebtoken';
const API = 'https://api.appstoreconnect.apple.com';
const t = jwt.sign(
  { iss: process.env.ASC_ISSUER_ID, aud: 'appstoreconnect-v1', exp: Math.floor(Date.now() / 1000) + 600 },
  fs.readFileSync(process.env.ASC_KEY_PATH ?? `secrets/AuthKey_${process.env.ASC_KEY_ID}.p8`),
  { algorithm: 'ES256', keyid: process.env.ASC_KEY_ID },
);
// ⚠ `fetch(...).json()` `unknown` döner; `?.` ile daraltılınca TS onu `{}` yapar ve
// `.data` erişimi tip kapısında patlar. ASC gövdesi şemasız JSON'dur — biçim BURADA
// bilinemez, o yüzden zarf açıkça `any` ilan edilir (sessiz `as` DEĞİL: cast bir iddiadır).
type AscGovde = { data?: any[]; included?: any[]; errors?: any[] } | null;
const g = async (u: string): Promise<{ s: number; j: AscGovde }> => {
  const r = await fetch(API + u, { headers: { Authorization: `Bearer ${t}` } });
  return { s: r.status, j: (await r.json().catch(() => null)) as AscGovde };
};
(async () => {
  const b = await g('/v1/bundleIds?filter[identifier]=com.pcs.cryptohighway&include=bundleIdCapabilities&limit=5');
  console.log('bundleIds HTTP', b.s);
  const bid = (b.j?.data ?? []).find((x: any) => x.attributes.identifier === 'com.pcs.cryptohighway');
  if (!bid) { console.log('🔴 App ID bulunamadı (tam eşleşme yok) — ÖLÇÜLEMEDİ', JSON.stringify(b.j?.errors ?? '').slice(0, 200)); return; }
  console.log('App ID:', bid.attributes.identifier, '· platform', bid.attributes.platform, '· ad', bid.attributes.name);
  console.log('sorgunun döndürdüğü App ID\'ler:', (b.j?.data ?? []).map((x: any) => x.attributes.identifier).join(' · '));
  // `included` TÜM dönen App ID'lerin yeteneklerini karıştırır — yalnız BİZİMKİNE bağlı olanlar.
  const bizimIdler = new Set((bid.relationships?.bundleIdCapabilities?.data ?? []).map((d: any) => d.id));
  const yetenekler = (b.j?.included ?? []).filter((i: any) => i.type === 'bundleIdCapabilities' && bizimIdler.has(i.id));
  console.log('yetenek sayısı:', yetenekler.length);
  for (const y of yetenekler) {
    const tip = y.attributes.capabilityType;
    const ayar = JSON.stringify(y.attributes.settings ?? null);
    console.log(`  · ${tip}${tip === 'APPLE_ID_AUTH' ? '   ⬅ APPLE İLE GİRİŞ' : ''}  ayar=${ayar.slice(0, 200)}`);
  }
  if (!yetenekler.some((y: any) => y.attributes.capabilityType === 'APPLE_ID_AUTH')) {
    console.log('🔴 APPLE_ID_AUTH YOK — App ID\'de Apple ile Giriş kapalı.');
  }
})();
