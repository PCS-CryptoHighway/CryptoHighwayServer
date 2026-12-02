/**
 * ASC İNCELEME HAZIRLIĞI NÖBETİ — salt okur, hiçbir şey yazmaz.
 *
 *   npx tsx scripts/asc-review-hazirlik.ts
 *
 * ═══ NEDEN VAR (2026-08-26) ══════════════════════════════════════════════
 * Envanterde ÜÇ ayrı READER-EL kalemi aynı şeyi soruyordu ve hiçbiri
 * ölçülmemişti:
 *   · "Demo hesap (e-posta+şifre) girilmezse uygulama kilitli kalır ve
 *      Guideline 2.1'den OTOMATİK RED yer"
 *   · "ASC → App Review Information → Sign-In Information alanına
 *      appreview@… + out-of-band şifre girilecek"
 *   · "ASC: Privacy/Terms URL + kategori Games + Review Notes girilecek"
 *
 * Üçü de *"girilecek"* diyordu — ama **girilip girilmediğini kimse sormamıştı.**
 * Ve bunlar submission'ın en ucuz ölüm biçimi: reviewer giriş yapamazsa
 * uygulama açılmaz, inceleme başlamadan biter ve kuyruk yeniden başlar.
 *
 * ═══ ⚠ SIR DEĞERİ ASLA BASILMAZ ══════════════════════════════════════════
 * Demo hesabın ŞİFRESİ okunabilir bir alandır. Bu script onu **hiçbir koşulda
 * yazdırmaz** — yalnız *"dolu mu"* sorusunu cevaplar. Bir denetim aracının
 * çıktısı, denetlediği sırrı sızdırmamalıdır; aksi hâlde araç, kapattığı
 * riskin taşıyıcısı olur.
 */
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

const API = 'https://api.appstoreconnect.apple.com';

function token(): string {
  const keyId = process.env.ASC_KEY_ID;
  const issuerId = process.env.ASC_ISSUER_ID;
  if (!keyId || !issuerId) {
    console.error('🔴 ÖLÇÜLEMEDİ: ASC_KEY_ID / ASC_ISSUER_ID yok — auth env dosyasını source et.');
    console.error('   set -a && . ~/Documents/CryptoHighwayIOS/scripts/.asc-auth.env && set +a');
    process.exit(1);
  }
  // ⚠ Yol ELLE YAZILMAZ, kardeş scriptlerin kanonuyla AYNI olur: `ASC_KEY_PATH`
  // env'i varsa o, yoksa `secrets/AuthKey_<keyId>.p8`. İlk yazımda yolu tahmin
  // ettim ve dosya bulunamadı — kanon zaten `asc-app-status.ts`te yazılıydı.
  const keyPath = path.resolve(
    process.cwd(),
    process.env.ASC_KEY_PATH ?? `secrets/AuthKey_${keyId}.p8`,
  );
  if (!fs.existsSync(keyPath)) {
    console.error(`🔴 ÖLÇÜLEMEDİ: anahtar dosyası yok — ${keyPath}`);
    process.exit(1);
  }
  return jwt.sign(
    { iss: issuerId, aud: 'appstoreconnect-v1', exp: Math.floor(Date.now() / 1000) + 900 },
    fs.readFileSync(keyPath),
    { algorithm: 'ES256', keyid: keyId },
  );
}

async function get(t: string, url: string) {
  const res = await fetch(API + url, { headers: { Authorization: `Bearer ${t}` } });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

/** Dolu mu — DEĞERİ basmadan. */
function dolu(v: unknown): string {
  if (typeof v !== 'string') return '🔴 BOŞ';
  const s = v.trim();
  if (!s) return '🔴 BOŞ';
  // Köşeli parantezli yer tutucu, doldurulmuş sayılmaz: `review-notes.md`nin
  // kendi uyarısı — "[DEMO_EMAIL] gönderimden önce doldurulmalı".
  if (/^\[.*\]$/.test(s)) return `🔴 YER TUTUCU (${s})`;
  return `✅ dolu (${s.length} kar.)`;
}

async function main(): Promise<void> {
  const t = token();
  let eksik = 0;

  // 🔴 UYGULAMA PAKET KİMLİĞİYLE (2026-12-02): hesapta Recla da var; `[0]` RECLA'yı seçiyordu.
  const ASC_PAKET = process.env.ASC_BUNDLE_ID ?? 'com.pcs.cryptohighway';
  const apps = await get(t, `/v1/apps?filter[bundleId]=${encodeURIComponent(ASC_PAKET)}&limit=2`);
  if (apps.status !== 200) {
    console.error(`🔴 ÖLÇÜLEMEDİ: /v1/apps → ${apps.status}`);
    process.exit(1);
  }
  const app = (apps.json.data ?? []).find((a: { attributes?: { bundleId?: string } }) => a.attributes?.bundleId === ASC_PAKET);
  if (!app) { console.error(`🔴 ${ASC_PAKET} bulunamadı.`); process.exit(2); }
  if (!app) {
    console.error('🔴 ÖLÇÜLEMEDİ: hesapta uygulama görünmüyor.');
    process.exit(1);
  }
  console.log(`\n═══ ASC İNCELEME HAZIRLIĞI — ${app.attributes?.name} (${app.attributes?.bundleId})\n`);

  // ── 1. SÜRÜM + REVIEW DETAIL
  const ver = await get(t, `/v1/apps/${app.id}/appStoreVersions?limit=1`);
  const v = (ver.json?.data ?? [])[0];
  if (!v) {
    console.log('🔴 ÖLÇÜLEMEDİ: sürüm bulunamadı.');
    process.exit(1);
  }
  console.log(`▸ SÜRÜM ${v.attributes?.versionString} — ${v.attributes?.appStoreState}\n`);

  const rd = await get(t, `/v1/appStoreVersions/${v.id}/appStoreReviewDetail`);
  console.log('▸ APP REVIEW INFORMATION');
  if (rd.status !== 200 || !rd.json?.data) {
    console.log('   🔴 REVIEW DETAIL YOK — reviewer iletişim bilgisi hiç girilmemiş.');
    eksik++;
  } else {
    const a = rd.json.data.attributes ?? {};
    const gerekli = a.demoAccountRequired === true;
    console.log(`   demo hesap GEREKLİ mi : ${gerekli ? '✅ evet (giriş kapılı uygulama)' : '⚠ hayır işaretli'}`);
    // 🔴 ŞİFRE DEĞERİ BASILMAZ — yalnız doluluk.
    console.log(`   demoAccountName       : ${dolu(a.demoAccountName)}`);
    console.log(`   demoAccountPassword   : ${dolu(a.demoAccountPassword)}`);
    console.log(`   contactEmail          : ${dolu(a.contactEmail)}`);
    console.log(`   contactPhone          : ${dolu(a.contactPhone)}`);
    console.log(`   notes (review notes)  : ${dolu(a.notes)}`);

    if (gerekli && (!a.demoAccountName || !a.demoAccountPassword)) {
      console.log('\n   🔴 GUIDELINE 2.1 RİSKİ: uygulama giriş kapılı ama demo hesap EKSİK.');
      console.log('      Reviewer içeri giremez ⇒ inceleme başlamadan RED, kuyruk sıfırlanır.');
      eksik++;
    }
    if (!a.contactEmail) {
      console.log('   🔴 İletişim e-postası boş — Apple soru soramaz, doğrudan reddeder.');
      eksik++;
    }
  }

  // ── 2. APP INFO: kategori + gizlilik
  const info = await get(t, `/v1/apps/${app.id}/appInfos?limit=1`);
  const ai = (info.json?.data ?? [])[0];
  console.log('\n▸ APP INFO');
  if (!ai) {
    console.log('   ❓ ÖLÇÜLEMEDİ: appInfo okunamadı — "sorun yok" DEMEK DEĞİL.');
  } else {
    const cats = await get(t, `/v1/appInfos/${ai.id}?include=primaryCategory,secondaryCategory`);
    const inc = cats.json?.included ?? [];
    const kat = inc.map((x: { id?: string }) => x.id).filter(Boolean);
    console.log(`   kategori              : ${kat.length ? '✅ ' + kat.join(' · ') : '🔴 BOŞ'}`);
    if (!kat.length) eksik++;
    // Gizlilik politikası URL'i sürüm yerelleştirmesinde yaşar.
    const loc = await get(t, `/v1/appInfos/${ai.id}/appInfoLocalizations?limit=10`);
    for (const l of loc.json?.data ?? []) {
      const la = l.attributes ?? {};
      console.log(`   [${(la.locale ?? '?').padEnd(5)}] privacyPolicyUrl : ${dolu(la.privacyPolicyUrl)}`);
      if (!la.privacyPolicyUrl) eksik++;
    }
  }

  console.log(
    eksik === 0
      ? '\n✅ İNCELEME HAZIRLIĞI TAM — reviewer içeri girebilir, iletişim ve gizlilik yerinde.'
      : `\n🔴 ${eksik} EKSİK — yukarıdakiler gönderimden ÖNCE doldurulmalı.`,
  );
  console.log('⚠ SINIR: alanların DOLU olduğu ölçüldü, DOĞRU olduğu değil.');
  console.log('  Demo hesabın gerçekten giriş yaptığı ancak o hesapla denenerek bilinir.\n  ⇒ O deneme artık BİR ARAÇ: npx tsx scripts/asc-demo-hesap-dogrula.ts\n');
  process.exitCode = eksik === 0 ? 0 : 1;
}

main().catch(e => {
  console.error('🔴 ÖLÇÜLEMEDİ:', e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
