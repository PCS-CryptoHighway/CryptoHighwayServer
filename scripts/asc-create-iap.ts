/**
 * ASC'DE EKSİK IAP ÜRÜNLERİNİ YARAT — App Store Connect API üzerinden.
 *
 * ═══ NEDEN VAR ═══════════════════════════════════════════════════════════
 * Canlı `/health` şu an **3 vitrin ihlali** bağırıyor ve ÜÇÜ DE aynı sebep:
 * ASC'de var olmayan ürün. Kod tarafı hazır bir gelir makinesi boş depoyla
 * çalışıyor. Bu, kataloğun tek tekrarlanan gelir hattını (Highway Pass) ve
 * $0,99'luk giriş paketini fiilen satılamaz tutuyor.
 *
 * ═══ NEDEN ELLE YAPILMADI ════════════════════════════════════════════════
 * Ürünleri ASC web arayüzünden yaratmak Apple ID parolası ister; asistan
 * parola girmez. API yolu parolasız çalışır — ama sunucudaki mevcut anahtar
 * (`APPLE_KEY_ID=9G84MB7Y2R`) bir **In-App Purchase** anahtarıdır: işlem
 * doğrulaması (`api.storekit...`) için geçerli, YÖNETİM API'si için değil.
 * Ölçüldü: `GET /v1/apps` → **401 NOT_AUTHORIZED**.
 *
 * ═══ GEREKEN TEK ŞEY (bir kez, ~2 dakika) ════════════════════════════════
 * App Store Connect → Users and Access → Integrations → **Team Keys** →
 * "+" → Access: **App Manager** (Admin de olur) → indirilen `.p8` dosyasını
 * `secrets/` altına koy ve üç değeri ver:
 *
 *   ASC_KEY_ID=XXXXXXXXXX          (anahtarın adı: AuthKey_<KEY_ID>.p8)
 *   ASC_ISSUER_ID=xxxxxxxx-....    (aynı sayfanın üstünde yazar)
 *   ASC_KEY_PATH=secrets/AuthKey_XXXXXXXXXX.p8   (opsiyonel, varsayılan bu)
 *
 * Parola YOK, oturum YOK, tarayıcı YOK. Bu anahtar SSH anahtarıyla aynı
 * sınıf: sen üretirsin, ben kullanırım.
 *
 * ═══ KULLANIM ════════════════════════════════════════════════════════════
 *   npx tsx scripts/asc-create-iap.ts                 # DRY RUN (varsayılan)
 *   ALLOW_WRITE=1 npx tsx scripts/asc-create-iap.ts
 *
 * Idempotent: var olan `productId` ATLANIR, asla ikinci kez yaratılmaz
 * (Apple bir Product ID'yi geri VERMEZ — yanlış tiple yaratılan bir ürün
 * o kimliği kalıcı yakar; bu bir kez yaşandı, bkz. hpremium.s1 notu).
 *
 * ⚠ APPLE SINIRI (409 ile öğrenildi): yerelleştirme `description` EN FAZLA
 * 45 KARAKTER, `name` 30. İlk yazımda uzun hukuki/pazarlama cümleleri vardı
 * ve Apple hepsini TOO_LONG ile reddetti. O cümlelerin yeri uygulama
 * disclaimer'ı ve mağaza açıklamasıdır, IAP satırı değil.
 *
 * ⚠ İKİNCİ SESSİZ EKSİK — AVAILABILITY (Sezon 2'de yaşandı): yeni bir IAP
 * yerelleştirme + fiyat + görsel tamamken bile MISSING_METADATA kalabilir.
 * Sebep **ülke listesinin hiç olmaması** (404) ve Apple bunu hiçbir yerde
 * söylemez. Script artık yaratımın hemen ardından var olan bir kardeş
 * ürünün ülke listesini kopyalar.
 *
 * NOT: script ürünü yaratır, ülke listesini kurar ve yerelleştirir. Fiyat
 * tier'ı ve inceleme görseli AYRI adımlardır
 * (`asc-upload-iap-screenshots.ts` ve ASC fiyat çizelgesi).
 */

import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

const BUNDLE_ID = 'com.pcs.cryptohighway';
const API = 'https://api.appstoreconnect.apple.com';

type Loc = { locale: string; name: string; description: string };
type Spec = {
  productId: string;
  referenceName: string;
  /** Apple tipi. NON_CONSUMABLE seçimleri GEREKÇELİ — aşağıya bak. */
  type: 'CONSUMABLE' | 'NON_CONSUMABLE';
  /** İnsan için not; fiyat ASC'de tier ile seçilir (API fiyatı ayrı çağrıdır). */
  priceNote: string;
  localizations: Loc[];
};

/**
 * Kaynak: `docs/asc-product-metadata.md` §9, §10 ve Sezon 2 karşılığı.
 * Metinler ORADAN birebir alınmıştır — iki yerde iki farklı metin olursa
 * hangisinin mağazaya gittiği belirsizleşir.
 */
const SPECS: Spec[] = [
  {
    productId: 'com.cryptohighway.pack.starter099',
    referenceName: 'First Step Pack',
    type: 'NON_CONSUMABLE',
    priceNote: 'Tier 1 (~$0.99)',
    localizations: [
      {
        locale: 'en-US',
        name: 'First Step Pack',
        description:
          '500 Gold + 1 Boost Scroll. One-time.',
      },
      {
        locale: 'tr',
        name: 'İlk Adım Paketi',
        description:
          '500 Gold + 1 Boost Scroll. Tek seferlik.',
      },
    ],
  },
  {
    productId: 'com.cryptohighway.pack.hpremium.s1',
    referenceName: 'Highway Pass Premium S1',
    // ⚠ NON_CONSUMABLE ZORUNLU, DEĞİŞTİRİLEMEZ. Consumable olursa App Store
    // aynı pass'i İKİNCİ KEZ satar; sunucu grant'i idempotenttir (premium
    // zaten açıksa no-op) → oyuncu öder, hiçbir şey almaz = iade/şikâyet.
    // Bu hata bir kez yapıldı ve eski Product ID kalıcı yandı.
    type: 'NON_CONSUMABLE',
    priceNote: 'Tier 5 (~$4.99)',
    localizations: [
      {
        locale: 'en-US',
        name: 'Highway Pass — Premium (Season 1)',
        description:
          'Unlocks the Season 1 premium reward track.',
      },
      {
        locale: 'tr',
        name: 'Highway Pass — Premium (Sezon 1)',
        description:
          'Sezon 1 premium ödül şeridini açar.',
      },
    ],
  },
  {
    // 🔴 BU ÜRÜN HİÇ PLANLANMAMIŞTI VE EKSİKLİĞİ SESSİZ: Sezon 2 seed'lendi
    // (`scripts/seed-season-2.ts`, premiumPackKey `season_2__premium_pass`)
    // ama SKU'su yok. Yaratılmazsa Sezon 2 de Sezon 1 gibi 0 premium satışla
    // kapanır — ve o sıfır yine "talep yok" sanılır.
    // HER SEZON YENİ BİR SKU İSTER; bu hattın kalıcı ritmi budur.
    productId: 'com.cryptohighway.pack.hpremium.s2',
    referenceName: 'Highway Pass Premium S2',
    type: 'NON_CONSUMABLE',
    priceNote: 'Tier 5 (~$4.99)',
    localizations: [
      {
        locale: 'en-US',
        name: 'Highway Pass — Premium (Season 2)',
        description:
          'Unlocks the Season 2 premium reward track.',
      },
      {
        locale: 'tr',
        name: 'Highway Pass — Premium (Sezon 2)',
        description:
          'Sezon 2 premium ödül şeridini açar.',
      },
    ],
  },
  {
    // SEZON 3 — "THE LONG HOLD" (2026-08-23).
    //
    // Sezon 3 prod'da seed'li (SCHEDULED · 100 kademe · 9'u item taşıyor ·
    // xpPerTier=400) ve `season_3__premium_pass` PackDefinition'ı hazır ama
    // `active=false` — çünkü ASC'de ürünü yoktu. Zincir: ASC ürünü → pack
    // aktif → sezon aktif. Bu satır zincirin ilk halkası.
    //
    // ⚠ `/health` bugün tam bunu söylüyor: "ARDIL SEZON active=false — devir
    // olsa bile oyuncuya GÖRÜNMEZ". Devir 2026-09-18T21:13Z.
    //
    // 🔴 TİP NON_CONSUMABLE — PAZARLIK KONUSU DEĞİL. `hpremium.s1` notunun
    // dersi: Consumable olarak yaratılan bir pass'i App Store İKİNCİ KEZ
    // satar, sunucu grant'i idempotent olduğu için oyuncu öder ve hiçbir şey
    // almaz. Apple bir Product ID'yi geri VERMEZ; yanlış tip o kimliği
    // KALICI yakar. Bu bir kez yaşandı.
    productId: 'com.cryptohighway.pack.hpremium.s3',
    referenceName: 'Highway Pass Premium S3',
    type: 'NON_CONSUMABLE',
    priceNote: 'Tier 5 (~$4.99)',
    localizations: [
      {
        locale: 'en-US',
        name: 'Highway Pass — Premium (Season 3)',
        description:
          'Unlocks the Season 3 premium reward track.',
      },
      {
        locale: 'tr',
        name: 'Highway Pass — Premium (Sezon 3)',
        description:
          'Sezon 3 premium ödül şeridini açar.',
      },
    ],
  },
  {
    // SEZON 4 (2026-12-03) — Reader onayı: "tamam onaylıyorum yapç" ("Premium sezon ürünü" kalemi).
    // Sezon 4 bugün canlıda AÇIK ama yalnız ücretsiz şeritle (premiumPackKey yok): premium şeridi ürün
    // oluşup zincir (paket + StoreProduct ACTIVE) satılabilir olunca `seed-season-4.ts --premium-pack-key` ile bağlanır.
    // Kalıp S3 ile BİREBİR: tip NON_CONSUMABLE (yukarıdaki hpremium.s1 dersi) · ad ve açıklama kardeşleriyle aynı biçimde.
    productId: 'com.cryptohighway.pack.hpremium.s4',
    referenceName: 'Highway Pass Premium S4',
    type: 'NON_CONSUMABLE',
    priceNote: 'Tier 5 (~$4.99)',
    localizations: [
      {
        locale: 'en-US',
        name: 'Highway Pass — Premium (Season 4)',
        description:
          'Unlocks the Season 4 premium reward track.',
      },
      {
        locale: 'tr',
        name: 'Highway Pass — Premium (Sezon 4)',
        description:
          'Sezon 4 premium ödül şeridini açar.',
      },
    ],
  },
];

function token(): string {
  const keyId = process.env.ASC_KEY_ID;
  const issuerId = process.env.ASC_ISSUER_ID;
  if (!keyId || !issuerId) {
    console.error(
      '🔴 ASC_KEY_ID / ASC_ISSUER_ID yok.\n' +
        '   Bu script bir **Team Key** ister (App Manager rolü) — sunucudaki\n' +
        '   In-App Purchase anahtarı yönetim API\'sine yetkili DEĞİL (ölçüldü: 401).\n' +
        '   Başlıktaki iki dakikalık adımı uygula.',
    );
    process.exit(1);
  }
  const keyPath = path.resolve(
    process.cwd(),
    process.env.ASC_KEY_PATH ?? `secrets/AuthKey_${keyId}.p8`,
  );
  if (!fs.existsSync(keyPath)) {
    console.error(`🔴 Anahtar dosyası yok: ${keyPath}`);
    process.exit(1);
  }
  return jwt.sign(
    { iss: issuerId, aud: 'appstoreconnect-v1', exp: Math.floor(Date.now() / 1000) + 900 },
    fs.readFileSync(keyPath),
    { algorithm: 'ES256', keyid: keyId },
  );
}

async function call(t: string, method: string, url: string, body?: unknown) {
  const res = await fetch(API + url, {
    method,
    headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function main() {
  const write = process.env.ALLOW_WRITE === '1';
  const t = token();

  const apps = await call(t, 'GET', '/v1/apps?limit=200');
  if (apps.status !== 200) {
    console.error(`🔴 GET /v1/apps → ${apps.status}`, JSON.stringify(apps.json).slice(0, 300));
    process.exit(1);
  }
  const app = apps.json.data.find((a: any) => a.attributes.bundleId === BUNDLE_ID);
  if (!app) {
    console.error(`🔴 ${BUNDLE_ID} bu hesapta bulunamadı.`);
    process.exit(1);
  }
  console.log(`APP: ${app.id} (${BUNDLE_ID})\nMOD: ${write ? 'YAZMA' : 'DRY RUN'}\n`);

  const existing = await call(t, 'GET', `/v1/apps/${app.id}/inAppPurchasesV2?limit=200`);
  const have = new Set<string>(
    existing.status === 200 ? existing.json.data.map((p: any) => p.attributes.productId) : [],
  );
  console.log(`Mevcut IAP sayısı: ${have.size}\n`);

  for (const spec of SPECS) {
    if (have.has(spec.productId)) {
      console.log(`⏭  ${spec.productId} — ZATEN VAR, atlandı (idempotent)`);
      continue;
    }
    console.log(`➕ ${spec.productId} — ${spec.referenceName} · ${spec.type} · ${spec.priceNote}`);
    if (!write) continue;

    const created = await call(t, 'POST', '/v2/inAppPurchases', {
      data: {
        type: 'inAppPurchases',
        attributes: {
          name: spec.referenceName,
          productId: spec.productId,
          inAppPurchaseType: spec.type,
          reviewNote: 'Virtual in-game content. No real-world value.',
        },
        relationships: { app: { data: { type: 'apps', id: app.id } } },
      },
    });
    if (created.status !== 201) {
      console.error(`   🔴 yaratılamadı (${created.status})`, JSON.stringify(created.json).slice(0, 400));
      continue;
    }
    const iapId = created.json.data.id;
    console.log(`   ✅ yaratıldı: ${iapId}`);

    // ═══ AVAILABILITY — YENİ ÜRÜNÜN GÖRÜNMEZ EKSİĞİ ══════════════════
    // Sezon 2 SKU'su yaratıldıktan sonra yerelleştirme + fiyat + inceleme
    // görseli tamamdı ama durum inatla MISSING_METADATA kaldı. Fark tek
    // çağrıda ortaya çıktı: kardeşi S1'in **175 ülkelik availability
    // kaydı** vardı, yenisinin HİÇ YOKTU (404).
    //
    // Apple yeni IAP'yi ülke listesi olmadan satılabilir saymaz ve bunu
    // hiçbir yerde "eksik olan şu" diye söylemez — yalnız durum takılı
    // kalır. Bu yüzden kayıt burada, yaratımın hemen ardından kurulur:
    // referans olarak var olan bir kardeş ürünün listesi kopyalanır
    // (uydurulmuş bir ülke seti değil, hesabın fiilen sattığı yerler).
    {
      const ref = existing.status === 200
        ? existing.json.data.find((p: any) => p.attributes.state === 'READY_TO_SUBMIT')
        : null;
      let territories: Array<{ type: string; id: string }> = [];
      if (ref) {
        const refAv = await call(t, 'GET', `/v2/inAppPurchases/${ref.id}/inAppPurchaseAvailability`);
        if (refAv.status === 200 && refAv.json?.data?.id) {
          let url: string | null =
            `/v1/inAppPurchaseAvailabilities/${refAv.json.data.id}/availableTerritories?limit=200`;
          while (url) {
            const page: any = await call(t, 'GET', url);
            territories.push(...page.json.data.map((x: any) => ({ type: 'territories', id: x.id })));
            url = page.json.links?.next
              ? page.json.links.next.replace('https://api.appstoreconnect.apple.com', '')
              : null;
          }
        }
      }
      if (territories.length === 0) {
        console.log('   ⚠ availability atlandı — referans alınacak hazır ürün yok');
      } else {
        const av = await call(t, 'POST', '/v1/inAppPurchaseAvailabilities', {
          data: {
            type: 'inAppPurchaseAvailabilities',
            attributes: { availableInNewTerritories: true },
            relationships: {
              inAppPurchase: { data: { type: 'inAppPurchases', id: iapId } },
              availableTerritories: { data: territories },
            },
          },
        });
        console.log(`   ${av.status === 201 ? '✅' : '🔴'} availability ${territories.length} ülke (${av.status})`);
      }
    }

    for (const loc of spec.localizations) {
      const l = await call(t, 'POST', '/v1/inAppPurchaseLocalizations', {
        data: {
          type: 'inAppPurchaseLocalizations',
          attributes: { locale: loc.locale, name: loc.name, description: loc.description },
          relationships: { inAppPurchaseV2: { data: { type: 'inAppPurchases', id: iapId } } },
        },
      });
      console.log(`   ${l.status === 201 ? '✅' : '🔴'} yerelleştirme ${loc.locale} (${l.status})`);
    }
  }

  console.log(
    '\n──────────────────────────────────────────────────────────\n' +
      'SONRAKİ ADIMLAR (script bilerek yapmaz):\n' +
      '  1. ASC → her ürün → Price Schedule → tier seç (yukarıdaki priceNote)\n' +
      '  2. Ürünler "Ready to Submit" olunca:\n' +
      '       ALLOW_ACTIVATE=1 npx ts-node scripts/activate-t0-packs.ts\n' +
      '  3. /health → storefront.count 0 olmalı\n' +
      '──────────────────────────────────────────────────────────',
  );
  if (!write) console.log('\nDRY RUN bitti. Yazmak için: ALLOW_WRITE=1 npx tsx scripts/asc-create-iap.ts');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
