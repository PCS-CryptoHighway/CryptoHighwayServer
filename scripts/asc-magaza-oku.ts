/**
 * ASC — SALT OKUR (2026-10-03, Recla isteği). Hiçbir şey YAZMAZ (yalnız GET).
 * Anahtar değeri basılmaz; yalnız Apple'ın döndürdüğü veri.
 */
import fs from 'fs';
import jwt from 'jsonwebtoken';

const API = 'https://api.appstoreconnect.apple.com';
const t = jwt.sign(
  { iss: process.env.ASC_ISSUER_ID, aud: 'appstoreconnect-v1', exp: Math.floor(Date.now() / 1000) + 900 },
  fs.readFileSync(process.env.ASC_KEY_PATH ?? `secrets/AuthKey_${process.env.ASC_KEY_ID}.p8`),
  { algorithm: 'ES256', keyid: process.env.ASC_KEY_ID },
);
type Govde = { data?: any; included?: any[]; errors?: any[]; links?: any } | null;
const g = async (u: string): Promise<{ s: number; j: Govde }> => {
  const r = await fetch(API + u, { headers: { Authorization: `Bearer ${t}` } });
  return { s: r.status, j: (await r.json().catch(() => null)) as Govde };
};
const hata = (j: Govde) => JSON.stringify(j?.errors ?? '').slice(0, 160);

(async () => {
  const app = await g('/v1/apps?filter[bundleId]=com.pcs.cryptohighway&limit=1');
  const appId = app.j?.data?.[0]?.id;
  console.log('## UYGULAMA', app.s, appId ? `id=${appId}` : hata(app.j));
  if (!appId) return;

  // 1) Son build'ler — 398 Apple'a ulaştı mı?
  const b = await g(`/v1/builds?filter[app]=${appId}&sort=-uploadedDate&limit=5&fields[builds]=version,uploadedDate,processingState`);
  console.log('\n## SON BUILDLER', b.s);
  for (const x of b.j?.data ?? []) console.log(`  ${x.attributes.version} · ${x.attributes.uploadedDate} · ${x.attributes.processingState}`);

  // 2) Mağaza sürümleri + durum
  const v = await g(`/v1/apps/${appId}/appStoreVersions?limit=6&fields[appStoreVersions]=versionString,appStoreState,createdDate`);
  console.log('\n## SÜRÜMLER', v.s);
  for (const x of v.j?.data ?? []) console.log(`  ${x.attributes.versionString} · ${x.attributes.appStoreState} · ${x.attributes.createdDate}`);

  // 3) Yayındaki sürümün mağaza metni (en-US + tr)
  const yayinda = (v.j?.data ?? []).find((x: any) => x.attributes.appStoreState === 'READY_FOR_SALE') ?? v.j?.data?.[0];
  if (yayinda) {
    const l = await g(`/v1/appStoreVersions/${yayinda.id}/appStoreVersionLocalizations?limit=10`);
    console.log(`\n## MAĞAZA METNİ (${yayinda.attributes.versionString})`, l.s);
    const metin: Record<string, unknown> = {};
    for (const x of l.j?.data ?? []) {
      metin[x.attributes.locale] = {
        description: x.attributes.description, keywords: x.attributes.keywords,
        promotionalText: x.attributes.promotionalText, whatsNew: x.attributes.whatsNew,
      };
      console.log(`  ${x.attributes.locale} · açıklama ${String(x.attributes.description ?? '').length} karakter`);
    }
    fs.writeFileSync(process.env.CIKTI_METIN ?? '/dev/null', JSON.stringify(metin, null, 2));
  }
  const ai = await g(`/v1/apps/${appId}/appInfos?limit=2`);
  const aiId = ai.j?.data?.[0]?.id;
  if (aiId) {
    const ail = await g(`/v1/appInfos/${aiId}/appInfoLocalizations?limit=10`);
    for (const x of ail.j?.data ?? []) console.log(`  ad/altbaşlık ${x.attributes.locale}: ${x.attributes.name} — ${x.attributes.subtitle ?? '-'}`);
  }

  // 4) Oyuncu yorumları
  const r = await g(`/v1/apps/${appId}/customerReviews?limit=50&sort=-createdDate`);
  console.log('\n## YORUMLAR', r.s, 'adet:', (r.j?.data ?? []).length, r.s !== 200 ? hata(r.j) : '');
  for (const x of r.j?.data ?? []) console.log(`  ${x.attributes.createdDate?.slice(0, 10)} · ${x.attributes.rating}★ · ${x.attributes.territory} · ${String(x.attributes.title ?? '').slice(0, 60)}`);

  // 5) Analitik raporu talebi var mı (YALNIZ listeleme — yeni talep AÇILMAZ)
  const ar = await g(`/v1/apps/${appId}/analyticsReportRequests?limit=10`);
  console.log('\n## ANALİTİK RAPOR TALEPLERİ', ar.s, 'adet:', (ar.j?.data ?? []).length, ar.s !== 200 ? hata(ar.j) : '');
  for (const x of ar.j?.data ?? []) console.log(`  ${x.id} · ${x.attributes.accessType} · durduruldu:${x.attributes.stoppedDueToInactivity}`);
})();
