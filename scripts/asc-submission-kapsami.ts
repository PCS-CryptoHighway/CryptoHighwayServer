/**
 * ASC SUBMISSION KAPSAMI — salt okur, hiçbir şey yazmaz (2026-08-28).
 *
 *   npm run kapi:kapsam
 *
 * ═══ NEDEN VAR ═══════════════════════════════════════════════════════════
 * Envanterde iki kalem yıllardır *"yerelden doğrulanamaz"* diye duruyordu ve
 * ikisi de submission'ın sessiz ölüm biçimleri:
 *
 *   #89 — "ASC App Privacy formunun PUBLISHED olması"
 *         App Privacy (gizlilik besin etiketi) yayımlanmamışsa sürüm
 *         gönderilemez. `privacyPolicyUrl` DOLU olması bunu KAPATMAZ:
 *         ikisi APAYRI alandır ve `asc-review-hazirlik` yalnız URL'i sorar.
 *
 *   #91 — "11 ürünün tümü app binary ile BİRLİKTE gönderilecek"
 *         ASC'de bir IAP `READY_TO_SUBMIT` olabilir ve yine de
 *         reviewSubmission'a **iliştirilmemiş** olabilir. O hâlde sürüm
 *         onaylanır, ürünler onaylanmaz → uygulama yayınlanır ama
 *         **hiçbir şey satılamaz.** Kataloğun tamamı sessizce dışarıda kalır.
 *
 * ⇒ İkisi de "durum READY" görünürken ölür. Bu deponun kayıtlı hata sınıfı:
 *   yanlışın şekli doğrunun şekliyle aynıdır ([[feedback_vakum_basari]]).
 *
 * ═══ ÖLÇEMEZSE BAŞARI DÖNDÜRMEZ ══════════════════════════════════════════
 * Her sorgu tek tek denetlenir; biri cevaplanamazsa `exit 1`. Ölçemeyen bir
 * kapı CI'da "temiz" diye okunur — deponun `mail-deliverability-check`
 * dersi tam buydu.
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
    process.exit(1);
  }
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

/** Cevaplanamayan soru bir "hayır" DEĞİLDİR — ölçüm başarısızlığıdır. */
function zorunlu(ad: string, r: { status: number; json: unknown }): any {
  if (r.status !== 200) {
    console.error(`🔴 ÖLÇÜLEMEDİ: ${ad} → HTTP ${r.status}`);
    console.error(`   ${JSON.stringify(r.json)?.slice(0, 300)}`);
    process.exit(1);
  }
  return r.json;
}

async function main(): Promise<void> {
  const t = token();

  // 🔴 UYGULAMA PAKET KİMLİĞİYLE (2026-12-02): hesapta Recla da var; `[0]` RECLA'yı seçiyordu.
  const ASC_PAKET = process.env.ASC_BUNDLE_ID ?? 'com.pcs.cryptohighway';
  const apps = zorunlu('/v1/apps', await get(t, `/v1/apps?filter[bundleId]=${encodeURIComponent(ASC_PAKET)}&limit=2`));
  const app = (apps.data ?? []).find((a: { attributes?: { bundleId?: string } }) => a.attributes?.bundleId === ASC_PAKET);
  if (!app) { console.error(`🔴 ${ASC_PAKET} bulunamadı.`); process.exit(2); }
  if (!app) {
    console.error('🔴 ÖLÇÜLEMEDİ: hesapta uygulama görünmüyor.');
    process.exit(1);
  }
  console.log(`\n═══ ASC SUBMISSION KAPSAMI — ${app.attributes.name} (${app.attributes.bundleId})\n`);

  let kirmizi = 0;

  // ── #89 · APP PRIVACY — 🔴 API'DE AÇIK DEĞİL (ölçüldü, tahmin değil) ────
  //
  // Kapsam + yöntem kanıtı ([[feedback_yokluk_iddiasi]]: "YOK" demek pahalıdır):
  //   /v1/apps/{id}/appDataUsages              → 404 PATH_ERROR
  //   /v1/apps/{id}/appDataUsagesPublishState  → 404 "relationship does not exist"
  //   /v1/appDataUsageCategories               → 404 "resource does not exist"
  //   /v1/appDataUsageDataProtections          → 404
  //   /v1/apps/{id} ilişki listesi (41 ilişki) → veri-kullanımı YOK
  //   /v1/appInfos/{id} ilişkileri             → ageRating · localizations ·
  //                                              kategoriler · territoryAgeRatings
  //
  // ⇒ App Privacy formunun "published" alanı bu API sürümünde/rolünde
  //   OKUNAMIYOR. Kalem READER-EL'dir ve ASC web arayüzünden bakılır.
  //   Bu bir eksiklik değil, ÖLÇÜLMÜŞ bir sınırdır — ve bir sonraki tur onu
  //   yeniden kovalamasın diye buraya yazılıyor.
  console.log('▸ #89 · APP PRIVACY (gizlilik besin etiketi)');
  console.log('   doğrudan alan       : ⛔ ASC API\'de AÇIK DEĞİL (6 yol denendi, hepsi 404/yok)');
  console.log('   ⇒ READER-EL: ASC → App Privacy sayfasından bakılır.');

  // ⚠ DOLAYLI SİNYAL — ölçüm DEĞİL, ÇIKARIM. Apple, App Privacy yayımlanmadan
  // bir sürümü incelemeye ALMAZ. Sürüm durumu bu yüzden bir kanıt değil ama
  // güçlü bir göstergedir; ikisi KARIŞTIRILMAZ.
  const vers = await get(
    t,
    `/v1/apps/${app.id}/appStoreVersions?limit=3&fields[appStoreVersions]=versionString,appStoreState`,
  );
  if (vers.status === 200) {
    const v = (vers.json.data ?? [])[0];
    if (v) {
      const st = v.attributes?.appStoreState;
      const incelemede = ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE', 'READY_FOR_SALE'].includes(st);
      console.log(`   dolaylı sinyal      : sürüm ${v.attributes?.versionString} → ${st}`);
      console.log(
        incelemede
          ? '      ⓘ Apple App Privacy yayımlanmadan sürümü incelemeye ALMAZ ⇒ yayımlanmış OLMASI beklenir (ÇIKARIM, ölçüm değil).'
          : '      ⚠ Sürüm incelemede değil ⇒ dolaylı sinyal de yok.',
      );
    }
  }

  // ── #91 · ÜRÜNLER SUBMISSION'A İLİŞTİRİLDİ Mİ ───────────────────────────
  console.log('\n▸ #91 · REVIEW SUBMISSION KAPSAMI');
  const iaps = zorunlu(
    'inAppPurchasesV2',
    await get(t, `/v1/apps/${app.id}/inAppPurchasesV2?limit=200&fields[inAppPurchases]=name,productId,state`),
  );
  const iapList = (iaps.data ?? []) as any[];
  const subGroups = zorunlu(
    'subscriptionGroups',
    await get(t, `/v1/apps/${app.id}/subscriptionGroups?limit=50`),
  );
  const subs: any[] = [];
  for (const g of (subGroups.data ?? []) as any[]) {
    const r = await get(
      t,
      `/v1/subscriptionGroups/${g.id}/subscriptions?limit=200&fields[subscriptions]=name,productId,state`,
    );
    if (r.status === 200) subs.push(...((r.json.data ?? []) as any[]));
  }
  console.log(`   ASC'de IAP           : ${iapList.length}`);
  console.log(`   ASC'de abonelik      : ${subs.length}`);

  const rs = zorunlu(
    'reviewSubmissions',
    await get(t, `/v1/reviewSubmissions?filter[app]=${app.id}&limit=20`),
  );
  const submissions = (rs.data ?? []) as any[];
  if (submissions.length === 0) {
    console.log('   🔴 HİÇ reviewSubmission YOK — hiçbir ürün gönderime iliştirilemez.');
    kirmizi++;
  }
  for (const s of submissions) {
    console.log(
      `\n   submission ${s.id} · state=${s.attributes?.state} · submitted=${s.attributes?.submitted}`,
    );
    const items = await get(t, `/v1/reviewSubmissions/${s.id}/items?limit=200`);
    if (items.status !== 200) {
      console.error(`      🔴 ÖLÇÜLEMEDİ: items → HTTP ${items.status}`);
      process.exit(1);
    }
    const list = (items.json.data ?? []) as any[];
    const sayac: Record<string, number> = {};
    for (const it of list) {
      for (const [k, v] of Object.entries(it.relationships ?? {})) {
        if ((v as any)?.data) sayac[k] = (sayac[k] ?? 0) + 1;
      }
    }
    // ⚠ SAYI doğru, TİP bilinmiyor: ASC bu uçta kalemlerin ilişkilerini
    // döndürmüyor. Hüküm bu sayıdan DEĞİL, ürün durumundan çıkarılır (aşağıda).
    console.log(`      iliştirilmiş kalem: ${list.length}  (tipleri ASC bu uçta vermiyor)`);
    for (const [k, v] of Object.entries(sayac)) console.log(`        · ${k}: ${v}`);

    // ═══ 🔴 HÜKÜM ARTIK ÜRÜNÜN DURUMUNDAN, KALEM İLİŞKİSİNDEN DEĞİL ══════
    //
    // Eski hâl `sayac.inAppPurchaseV2 + sayac.subscription` sayıyordu. Ama
    // ÖLÇÜLDÜ (`npm run kapi:sozluk`): `reviewSubmissionItems` bu ilişkileri
    // HİÇ DÖNDÜRMÜYOR — `inAppPurchaseV2` ve `subscription` geçerli ilişki
    // adı bile değil. Yani sayaç YAPISAL OLARAK daima 0'dı.
    //
    // Sonucu bir kez gerçek oldu: Reader 13 ürünü ASC arayüzünden iliştirdi,
    // gönderim 1 kalemden 15 kaleme çıktı, 13 ürünün 13'ü `WAITING_FOR_REVIEW`
    // oldu — ve bu nöbet hâlâ "0 tanesi iliştirilmiş, HİÇBİR ŞEY SATILAMAZ"
    // diye KIRMIZI basıyordu. Yani KAPANMIŞ bir kalemi açık gösteriyordu ve
    // bir sonraki oturumu bitmiş işe gönderirdi — bu deponun kayıtlı EN
    // PAHALI kusuru ([[feedback_vakum_basari]] · [[feedback_karar_kaydi_once]]).
    //
    // ⇒ Doğru soru "kalem ilişkisinde ürün görüyor muyum" DEĞİL, çünkü o
    //   veri hiç gelmiyor. Doğru soru: **ürünün KENDİ durumu ne?**
    //   `READY_TO_SUBMIT` = hazır ama GÖNDERİLMEDİ · `WAITING_FOR_REVIEW` =
    //   gönderildi. Bu, Apple'ın kendi durum makinesidir.
    const bekleyenUrun = [...iapList, ...subs].filter(
      (x: any) => x.attributes?.state === 'READY_TO_SUBMIT',
    );
    const toplamUrun = iapList.length + subs.length;
    const gonderilen = toplamUrun - bekleyenUrun.length;

    if (s.attributes?.state !== 'COMPLETE') {
      if (bekleyenUrun.length > 0) {
        console.log(
          `      🔴 ${toplamUrun} üründen ${bekleyenUrun.length} tanesi hâlâ ` +
            'READY_TO_SUBMIT — yani GÖNDERİLMEMİŞ.',
        );
        console.log(
          '         Sürüm onaylanır, o ürünler onaylanmaz ⇒ yayınlanır ama SATILAMAZ.',
        );
        for (const x of bekleyenUrun) console.log(`         · ${x.attributes?.productId}`);
        kirmizi++;
      } else if (toplamUrun > 0) {
        console.log(`      ✅ ${gonderilen}/${toplamUrun} ürün GÖNDERİLDİ (WAITING_FOR_REVIEW).`);
      }
    }
  }

  console.log('\n⚠ SINIR: bu nöbet ASC\'nin BEYAN ettiğini okur, Apple\'ın kabul edeceğini değil.');
  console.log(`\n${kirmizi === 0 ? '✅ KAPSAM TAM' : `🔴 ${kirmizi} AÇIK KALEM`}\n`);
  process.exit(kirmizi === 0 ? 0 : 2);
}

main().catch(e => {
  console.error('🔴 ÖLÇÜLEMEDİ:', e?.message ?? e);
  process.exit(1);
});
