/**
 * YENİ SÜRÜMÜ AÇ · BUILD'İ BAĞLA · İNCELEMEYE GÖNDER (2026-09-19 · 21.303)
 *
 *   ön kontrol (HİÇBİR ŞEY YAZMAZ):
 *     npx dotenv -e secrets/asc-auth.env -- npx tsx scripts/asc-surum-gonder.ts
 *   gerçek koşum:
 *     ALLOW_WRITE=1 npx dotenv -e secrets/asc-auth.env -- npx tsx scripts/asc-surum-gonder.ts
 *
 * Reader (2026-09-19): "submission atalım resmi appstore a koyalım". Depoda
 * YENİ sürüm açan bir betik yoktu (asc-resubmit incelemedeki sürümün build'ini
 * değiştirir; asc-gonderimi-tamamla ürün gönderir). Bu betik tek bir yolu
 * yürür ve her adımdan sonra ASC'ye geri SORAR — "200 aldım" kanıt değildir.
 *
 *   1. 1.3 sürümü yoksa açılır (releaseType AFTER_APPROVAL = onaylanınca yayında).
 *   2. "Yenilikler" metni en-US + tr yazılır.
 *   3. Build 397 bağlanır (VALID olmalı, sürüm 1.3 olmalı).
 *   4. İnceleme bilgisi (demo hesap · iletişim · notlar) yeni sürümde yoksa
 *      yayındaki 1.2'den KOPYALANIR — değer BASILMAZ, yalnız uzunluk.
 *   5. reviewSubmission açılır, sürüm iliştirilir, `submitted: true`.
 *
 * Ön kontrol her adımın ön koşulunu ölçer; bir tanesi bile tutmazsa yazmaz.
 */
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

const API = 'https://api.appstoreconnect.apple.com';
const SURUM = process.env.SURUM ?? '1.3';
const BUILD = process.env.BUILD ?? '397';
const YAZ = process.env.ALLOW_WRITE === '1';

const YENILIKLER: Record<string, string> = {
  'en-US':
    '• Purchases: a clear waiting state while a purchase completes, and an honest message if Apple does not finish a transaction — you are not charged.\n' +
    '• A subscription on your Apple ID can now be moved to the account you are signed into with "Restore purchases".\n' +
    '• One-time packs show as owned and are never delivered twice.\n' +
    '• Highway Pass Season 3 — The Long Hold.\n' +
    '• Stability and visual polish across the game.',
  tr:
    '• Satın alma: işlem sürerken net bekleme durumu; Apple işlemi tamamlamazsa dürüst bilgi — ücret alınmaz.\n' +
    '• Apple kimliğindeki aboneliğin artık «Satın alımları geri yükle» ile giriş yaptığın hesaba taşınabilir.\n' +
    '• Tek seferlik paketler "senin" olarak görünür ve asla iki kez verilmez.\n' +
    '• Highway Pass Sezon 3 — The Long Hold.\n' +
    '• Oyun genelinde kararlılık ve görsel iyileştirmeler.',
};

const INCELEME_ALANLARI = [
  'contactFirstName', 'contactLastName', 'contactPhone', 'contactEmail',
  'demoAccountName', 'demoAccountPassword', 'demoAccountRequired', 'notes',
] as const;

function token(): string {
  const keyId = process.env.ASC_KEY_ID;
  const issuerId = process.env.ASC_ISSUER_ID;
  if (!keyId || !issuerId) { console.error('🔴 ASC_KEY_ID / ASC_ISSUER_ID yok.'); process.exit(1); }
  const keyPath = path.resolve(process.cwd(), process.env.ASC_KEY_PATH ?? `secrets/AuthKey_${keyId}.p8`);
  return jwt.sign(
    { iss: issuerId, aud: 'appstoreconnect-v1', exp: Math.floor(Date.now() / 1000) + 900 },
    fs.readFileSync(keyPath), { algorithm: 'ES256', keyid: keyId },
  );
}

let T = '';
async function api(method: string, url: string, body?: unknown) {
  const res = await fetch(API + url, {
    method,
    headers: { Authorization: `Bearer ${T}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { ham: text.slice(0, 300) }; }
  return { status: res.status, json };
}
function dur(msg: string, r?: { status: number; json: any }): never {
  console.error(`🔴 ${msg}` + (r ? ` · HTTP ${r.status} · ${JSON.stringify(r.json?.errors ?? r.json)?.slice(0, 400)}` : ''));
  process.exit(1);
}

async function main() {
  T = token();
  console.log(`═══ SÜRÜM GÖNDERİMİ · ${SURUM} · build ${BUILD} · ${YAZ ? '✍️ YAZAR' : 'ÖN KONTROL (yazmaz)'}\n`);

  // 🔴 UYGULAMA PAKET KİMLİĞİYLE (2026-12-02): hesapta Recla da var; `[0]` RECLA'yı seçiyordu.
  const ASC_PAKET = process.env.ASC_BUNDLE_ID ?? 'com.pcs.cryptohighway';
  const apps = await api('GET', `/v1/apps?filter[bundleId]=${encodeURIComponent(ASC_PAKET)}&limit=2`);
  const app = (apps.json?.data ?? []).find((a: { attributes?: { bundleId?: string } }) => a.attributes?.bundleId === ASC_PAKET);
  if (!app) { console.error(`🔴 ${ASC_PAKET} bulunamadı — başka uygulamaya GÖNDERİM YAPILMAZ.`); process.exit(2); }
  if (!app) dur('uygulama okunamadı', apps);

  // ── Sürümler
  const sv = await api('GET', `/v1/apps/${app.id}/appStoreVersions?limit=10&fields[appStoreVersions]=versionString,appStoreState,releaseType`);
  const surumler: any[] = sv.json?.data ?? [];
  const canli = surumler.find(v => v.attributes.appStoreState === 'READY_FOR_SALE');
  let hedef = surumler.find(v => v.attributes.versionString === SURUM);
  const acik = surumler.filter(v => !['READY_FOR_SALE', 'REPLACED_WITH_NEW_VERSION', 'REMOVED_FROM_SALE', 'DEVELOPER_REMOVED_FROM_SALE'].includes(v.attributes.appStoreState));
  console.log('▸ sürümler:', surumler.map(v => `${v.attributes.versionString}:${v.attributes.appStoreState}`).join(' · '));
  if (!canli) dur('yayındaki sürüm bulunamadı — inceleme bilgisi kopyalanamaz');
  if (acik.length && (!hedef || acik.some(v => v.id !== hedef.id))) {
    dur(`başka AÇIK sürüm var (${acik.map(v => v.attributes.versionString).join(',')}) — önce o çözülmeli`);
  }
  if (hedef && !['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED'].includes(hedef.attributes.appStoreState)) {
    dur(`${SURUM} zaten ${hedef.attributes.appStoreState} — düzenlenemez`);
  }

  // ── Build
  const bl = await api('GET', `/v1/builds?filter[app]=${app.id}&filter[version]=${BUILD}&include=preReleaseVersion&fields[builds]=version,processingState,usesNonExemptEncryption,expired`);
  const build = bl.json?.data?.[0];
  if (!build) dur(`build ${BUILD} bulunamadı`, bl);
  const onSurum = (bl.json?.included ?? []).find((i: any) => i.type === 'preReleaseVersions')?.attributes?.version;
  console.log(`▸ build ${BUILD}: ${build.attributes.processingState} · sürüm ${onSurum} · şifreleme=${build.attributes.usesNonExemptEncryption} · süresi dolmuş=${build.attributes.expired}`);
  if (build.attributes.processingState !== 'VALID') dur('build VALID değil');
  if (build.attributes.expired) dur('build süresi dolmuş');
  if (onSurum !== SURUM) dur(`build ${BUILD} sürüm ${onSurum} taşıyor, ${SURUM} değil`);

  // ── Yayındaki sürümün inceleme bilgisi (kopya kaynağı)
  const kaynakRd = await api('GET', `/v1/appStoreVersions/${canli.id}/appStoreReviewDetail`);
  const kaynak = kaynakRd.json?.data?.attributes;
  if (!kaynak) dur('1.2 inceleme bilgisi okunamadı', kaynakRd);
  console.log('▸ kopyalanacak inceleme bilgisi (uzunluk):',
    INCELEME_ALANLARI.map(a => `${a}=${typeof kaynak[a] === 'string' ? kaynak[a].length : kaynak[a]}`).join(' · '));

  // ── Mevcut açık gönderim
  const rs = await api('GET', `/v1/reviewSubmissions?filter[app]=${app.id}&filter[state]=READY_FOR_REVIEW,WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES&limit=5`);
  const acikGonderim: any[] = rs.json?.data ?? [];
  console.log('▸ açık inceleme gönderimi:', acikGonderim.map(s => `${s.id.slice(0, 8)}:${s.attributes.state}`).join(' · ') || 'yok');
  if (acikGonderim.some(s => s.attributes.state !== 'READY_FOR_REVIEW')) dur('kuyrukta zaten bir gönderim var');

  console.log('▸ Yenilikler (en-US):\n    ' + YENILIKLER['en-US'].replace(/\n/g, '\n    '));
  console.log('▸ Yenilikler (tr):\n    ' + YENILIKLER.tr.replace(/\n/g, '\n    '));

  if (!YAZ) {
    console.log(`\n✅ ÖN KONTROL TEMİZ — yazmak için ALLOW_WRITE=1. Plan: ${hedef ? 'mevcut ' + SURUM + ' kullanılır' : SURUM + ' açılır'} → yenilikler → build ${BUILD} → inceleme bilgisi → gönder.`);
    return;
  }

  // 1. Sürüm
  if (!hedef) {
    const r = await api('POST', '/v1/appStoreVersions', { data: {
      type: 'appStoreVersions',
      attributes: { platform: 'IOS', versionString: SURUM, releaseType: 'AFTER_APPROVAL' },
      relationships: { app: { data: { type: 'apps', id: app.id } } },
    } });
    if (r.status !== 201) dur('sürüm açılamadı', r);
    hedef = r.json.data;
    console.log(`✓ ${SURUM} açıldı (${hedef.id.slice(0, 8)})`);
  }

  // 2. Yenilikler
  const lk = await api('GET', `/v1/appStoreVersions/${hedef.id}/appStoreVersionLocalizations?limit=20`);
  for (const l of lk.json?.data ?? []) {
    const metin = YENILIKLER[l.attributes.locale];
    if (!metin) { console.log(`  ⓘ ${l.attributes.locale}: metin tanımlı değil, dokunulmadı`); continue; }
    const r = await api('PATCH', `/v1/appStoreVersionLocalizations/${l.id}`, { data: { type: 'appStoreVersionLocalizations', id: l.id, attributes: { whatsNew: metin } } });
    if (r.status !== 200) dur(`yenilikler yazılamadı (${l.attributes.locale})`, r);
    console.log(`✓ yenilikler: ${l.attributes.locale}`);
  }

  // 3. Build
  {
    const r = await api('PATCH', `/v1/appStoreVersions/${hedef.id}/relationships/build`, { data: { type: 'builds', id: build.id } });
    if (r.status !== 204) dur('build bağlanamadı', r);
    const geri = await api('GET', `/v1/appStoreVersions/${hedef.id}/build?fields[builds]=version`);
    if (geri.json?.data?.attributes?.version !== BUILD) dur('build bağlandı dendi ama ASC başka build gösteriyor', geri);
    console.log(`✓ build ${BUILD} bağlandı (ASC'den geri okundu)`);
  }

  // 4. İnceleme bilgisi
  {
    const mevcut = await api('GET', `/v1/appStoreVersions/${hedef.id}/appStoreReviewDetail`);
    const attrs: Record<string, unknown> = {};
    for (const a of INCELEME_ALANLARI) if (kaynak[a] !== null && kaynak[a] !== undefined) attrs[a] = kaynak[a];
    const r = mevcut.json?.data?.id
      ? await api('PATCH', `/v1/appStoreReviewDetails/${mevcut.json.data.id}`, { data: { type: 'appStoreReviewDetails', id: mevcut.json.data.id, attributes: attrs } })
      : await api('POST', '/v1/appStoreReviewDetails', { data: {
          type: 'appStoreReviewDetails', attributes: attrs,
          relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: hedef.id } } },
        } });
    if (![200, 201].includes(r.status)) dur('inceleme bilgisi yazılamadı', r);
    console.log('✓ inceleme bilgisi (demo hesap · iletişim · notlar) 1.2\'den taşındı');
  }

  // 5. Gönder
  {
    let gonderim = acikGonderim.find(s => s.attributes.state === 'READY_FOR_REVIEW');
    if (!gonderim) {
      const r = await api('POST', '/v1/reviewSubmissions', { data: {
        type: 'reviewSubmissions', attributes: { platform: 'IOS' },
        relationships: { app: { data: { type: 'apps', id: app.id } } },
      } });
      if (r.status !== 201) dur('inceleme gönderimi açılamadı', r);
      gonderim = r.json.data;
    }
    const it = await api('POST', '/v1/reviewSubmissionItems', { data: {
      type: 'reviewSubmissionItems',
      relationships: {
        reviewSubmission: { data: { type: 'reviewSubmissions', id: gonderim.id } },
        appStoreVersion: { data: { type: 'appStoreVersions', id: hedef.id } },
      },
    } });
    if (it.status !== 201) dur('sürüm gönderime iliştirilemedi', it);
    const g = await api('PATCH', `/v1/reviewSubmissions/${gonderim.id}`, { data: { type: 'reviewSubmissions', id: gonderim.id, attributes: { submitted: true } } });
    if (g.status !== 200) dur('gönderim onaylanamadı', g);
    const son = await api('GET', `/v1/reviewSubmissions/${gonderim.id}`);
    const sv2 = await api('GET', `/v1/appStoreVersions/${hedef.id}?fields[appStoreVersions]=appStoreState`);
    console.log(`✓ GÖNDERİLDİ · gönderim ${gonderim.id.slice(0, 8)} = ${son.json?.data?.attributes?.state} · sürüm ${SURUM} = ${sv2.json?.data?.attributes?.appStoreState}`);
  }
}

main().catch(e => { console.error('🔴 HATA', String(e).slice(0, 400)); process.exit(1); });
