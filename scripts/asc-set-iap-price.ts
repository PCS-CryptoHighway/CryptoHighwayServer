/**
 * IAP FİYATINI AYARLA — `MISSING_METADATA`nın son halkası (2026-08-23)
 *
 * ═══ NEDEN VAR ═══════════════════════════════════════════════════════════
 * `asc-create-iap.ts` ürünü yaratır ama fiyatı BİLEREK yapmaz ("ASC → Price
 * Schedule → tier seç"). Sonuç: `hpremium.s3` yaratıldı, yerelleştirmesi ve
 * inceleme görseli tamamdı, ama **`MISSING_METADATA`da takılı kaldı** ve
 * sebebi görünmüyordu.
 *
 * Teşhis ancak s2 ile ALAN ALAN karşılaştırınca çıktı:
 *   s2 → `iapPriceSchedule` VAR · `manualPrices` **1**
 *   s3 → `iapPriceSchedule` VAR · `manualPrices` **0**
 * Yani çizelge bir KABUK olarak vardı ve "VAR/YOK" diye bakan her ölçüm onu
 * dolu sanıyordu. *Bir kaydın VAR OLMASI, ANLAMLI olduğunu göstermez*
 * ([[feedback-var-olmak-anlamli-degil]]).
 *
 * ═══ NE YAPAR ════════════════════════════════════════════════════════════
 * Hedef ürünün KENDİ fiyat noktaları arasından istenen `customerPrice`ı
 * bulur ve USA temelli bir çizelge yazar. Fiyat noktası ID'leri ürüne
 * ÖZELDİR (içinde IAP id'si kodludur) — başka üründen kopyalanamaz.
 *
 * ⚠ Varsayılan SALT-OKURDUR ve ne yazacağını tek tek basar.
 *
 * KULLANIM:
 *   IAP=com.cryptohighway.pack.hpremium.s3 PRICE=4.99 \
 *     npx tsx scripts/asc-set-iap-price.ts
 *   ... ALLOW_WRITE=1 ekleyince yazar.
 */
import { readFileSync } from 'fs';
import jwt from 'jsonwebtoken';

const API = 'https://api.appstoreconnect.apple.com';
const HEDEF = process.env.IAP ?? '';
const FIYAT = process.env.PRICE ?? '4.99';
const TERRITORY = process.env.TERRITORY ?? 'USA';
const YAZ = process.env.ALLOW_WRITE === '1';

function token(): string {
  const keyId = process.env.ASC_KEY_ID;
  const issuerId = process.env.ASC_ISSUER_ID;
  if (!keyId || !issuerId) {
    console.error('🔴 ASC_KEY_ID / ASC_ISSUER_ID yok — `. ./secrets/asc-auth.env` ile source et.');
    process.exit(1);
  }
  const key = readFileSync(process.env.ASC_KEY_PATH ?? `secrets/AuthKey_${keyId}.p8`, 'utf8');
  return jwt.sign(
    { iss: issuerId, aud: 'appstoreconnect-v1', exp: Math.floor(Date.now() / 1000) + 600 },
    key,
    { algorithm: 'ES256', header: { alg: 'ES256', kid: keyId, typ: 'JWT' } },
  );
}

async function api(yol: string, method = 'GET', body?: unknown) {
  const r = await fetch(`${API}${yol}`, {
    method,
    headers: {
      Authorization: `Bearer ${token()}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json: json as any };
}

async function main() {
  if (!HEDEF) {
    console.error('🔴 IAP=<productId> vermelisin.');
    process.exit(1);
  }
  console.log(YAZ ? '== YAZIM MODU ==' : '== ÖN KONTROL (yazmaz) ==');

  // 2026-12-03: hesapta birden çok uygulama var → İLK uygulama değil, PAKET ADI (ilkini seçince "ASC'de YOK" diyordu).
  const apps = await api('/v1/apps?limit=200');
  const appId = (apps.json?.data ?? []).find((a: any) => a.attributes?.bundleId === 'com.pcs.cryptohighway')?.id;
  if (!appId) {
    console.error('🔴 ÖLÇÜLEMEDİ: uygulama listelenemedi.');
    process.exit(1);
  }

  const list = await api(`/v1/apps/${appId}/inAppPurchasesV2?limit=200`);
  const iap = (list.json?.data ?? []).find((p: any) => p.attributes.productId === HEDEF);
  if (!iap) {
    console.error(`🔴 ${HEDEF} ASC'de YOK.`);
    process.exit(1);
  }
  console.log(`\nÜRÜN : ${HEDEF}`);
  console.log(`       id=${iap.id} · state=${iap.attributes.state}`);

  // Mevcut çizelge DOLU mu? (kabuk çizelge "VAR" görünür — asıl soru bu.)
  const ps = await api(`/v2/inAppPurchases/${iap.id}/iapPriceSchedule`);
  if (ps.json?.data?.id) {
    const mp = await api(
      `/v1/inAppPurchasePriceSchedules/${ps.json.data.id}/manualPrices?limit=5`,
    );
    const n = (mp.json?.data ?? []).length;
    console.log(`ÇİZELGE: VAR · manualPrices=${n}`);
    if (n > 0) {
      console.log('\n✅ Fiyat ZATEN girilmiş — değişiklik yok (idempotent).');
      return;
    }
    console.log('       ⚠ çizelge KABUK: var ama içi boş — asıl kusur bu.');
  } else {
    console.log('ÇİZELGE: YOK');
  }

  // Ürünün KENDİ fiyat noktaları — ID'ler ürüne özeldir, kopyalanamaz.
  const pp = await api(
    `/v2/inAppPurchases/${iap.id}/pricePoints?filter[territory]=${TERRITORY}&limit=200`,
  );
  const noktalar = pp.json?.data ?? [];
  // 🔴 VAKUM: fiyat noktası listesi boşsa "uygun fiyat yok" demek YANLIŞ olur —
  // ölçüm yapılamamıştır. Sessizce devam etmek, yanlış fiyat yazmaktan kötüdür.
  if (noktalar.length === 0) {
    console.error(`🔴 ÖLÇÜLEMEDİ: ${TERRITORY} için fiyat noktası listelenemedi (HTTP ${pp.status}).`);
    process.exit(1);
  }
  const hedefNokta = noktalar.find((x: any) => x.attributes?.customerPrice === FIYAT);
  if (!hedefNokta) {
    const yakin = noktalar
      .map((x: any) => x.attributes?.customerPrice)
      .filter(Boolean)
      .slice(0, 8);
    console.error(`🔴 ${FIYAT} fiyat noktası YOK. Mevcut örnekler: ${yakin.join(' · ')}`);
    process.exit(1);
  }
  console.log(
    `FİYAT  : ${hedefNokta.attributes.customerPrice} (pay: ${hedefNokta.attributes.proceeds}) · ${TERRITORY}`,
  );

  if (!YAZ) {
    console.log('\n== ÖN KONTROL bitti. Yazmak için ALLOW_WRITE=1 ekle.\n');
    return;
  }

  const r = await api('/v1/inAppPurchasePriceSchedules', 'POST', {
    data: {
      type: 'inAppPurchasePriceSchedules',
      relationships: {
        inAppPurchase: { data: { type: 'inAppPurchases', id: iap.id } },
        baseTerritory: { data: { type: 'territories', id: TERRITORY } },
        manualPrices: { data: [{ type: 'inAppPurchasePrices', id: '${price1}' }] },
      },
    },
    included: [
      {
        type: 'inAppPurchasePrices',
        id: '${price1}',
        attributes: { startDate: null },
        relationships: {
          inAppPurchasePricePoint: {
            data: { type: 'inAppPurchasePricePoints', id: hedefNokta.id },
          },
        },
      },
    ],
  });

  if (r.status !== 201) {
    console.error(`🔴 YAZILAMADI (HTTP ${r.status}): ${JSON.stringify(r.json).slice(0, 400)}`);
    process.exit(1);
  }
  console.log(`\n✅ FİYAT YAZILDI — çizelge ${r.json?.data?.id}`);

  // 🔴 RAPOR DEĞİL GERÇEK ÖLÇÜLÜR: 201 "kabul edildi" demektir, "dolu" demez.
  const dogrula = await api(`/v2/inAppPurchases/${iap.id}/iapPriceSchedule`);
  if (dogrula.json?.data?.id) {
    const mp2 = await api(
      `/v1/inAppPurchasePriceSchedules/${dogrula.json.data.id}/manualPrices?limit=5`,
    );
    console.log(`   doğrulama: manualPrices=${(mp2.json?.data ?? []).length}`);
  }
  const son = await api(`/v2/inAppPurchases/${iap.id}`);
  console.log(`   ürün state: ${son.json?.data?.attributes?.state}`);
}

main().catch(e => {
  console.error('🔴 ÖLÇÜLEMEDİ:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
