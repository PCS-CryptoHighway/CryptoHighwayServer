/**
 * DAĞITIM DURUMU — SALT OKUR (indeks:11.4 · 11.6).
 *
 *   npm run kapi:dagitim
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NEDEN VAR
 *
 * Gelir denkleminin ilk terimi KURULUM ve bugün ≈ 0. Kaynak plan
 * (`10-pazarlama-oyuncu-bulma-plani.md`) o terimi açan İKİ ücretsiz kapıyı
 * adlandırıyor ve ikisi de bu depoda ALETSİZDİ:
 *
 *   §1.6  TESTFLIGHT HALKA AÇIK LİNK — *"planın kaçırdığı en büyük hamle"*.
 *         Dış test limiti 10.000 kişi; sitenin zaten vaat ettiği "ilk 10.000
 *         kullanıcı" sayısıyla BİREBİR aynı. Ziyaretçi bir söz değil ÜRÜNÜN
 *         KENDİSİNİ alır; ve D1 · CHAIN COMPLETE · kayıt düşüş noktaları
 *         lansmandan ÖNCE, bedava ölçülür.
 *   §1.7  ÖN-SİPARİŞ — *"L0 yığılmasının bedava kaynağı"*. Onaydan sonra
 *         çıkış 2-180 gün ileri konabilir; mağaza sayfası o gün CANLI olur,
 *         ASO indekslenmeye başlar ve biriken talep tek güne düşer. $0.
 *
 * ÖLÇÜM (2026-09-09): depodaki 26 ASC betiği 12 uç ailesi kullanıyor ve
 * `betaGroups` / `publicLink` sözcükleri **0 isabet**. Yani planın en yüksek
 * getirili kaleminin durumu KODDAN SORULAMIYORDU — yalnız birinin ASC'ye
 * girip bakmasıyla bilinebiliyordu. Bu script o soruyu ölçüme çevirir.
 *
 * ⚠ HİÇBİR ŞEY YAZMAZ. Yalnız GET; `ALLOW_WRITE` diye bir dalı YOKTUR.
 * Halka açık link açmak ve ön-sipariş penceresi kurmak DIŞARIYA DÖNÜK
 * kararlardır (uygulama herkese kurulabilir hâle gelir / mağazada listelenir)
 * ve bu script onları AÇMAZ — yalnız açık mı kapalı mı söyler.
 *
 * ⚠ "BAKAMADIM" ≠ "KAPALI": her uç için HTTP durumu basılır. Bir uç 401/403
 * dönerse o satır ÖLÇÜLEMEDİ yazar ve çıkış 1 olur — boş cevabı "yok" saymak
 * bu deponun kayıtlı vakum kuralının ihlalidir.
 */

import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import { dagitimHukmu, type BetaGrubu } from '../src/features/app/dagitim-hukmu';

const API = 'https://api.appstoreconnect.apple.com';

function token(): string {
  const keyId = process.env.ASC_KEY_ID;
  const issuerId = process.env.ASC_ISSUER_ID;
  if (!keyId || !issuerId) {
    console.error('🔴 ASC_KEY_ID / ASC_ISSUER_ID yok — auth env dosyasını source et.');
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

async function get(t: string, url: string) {
  const res = await fetch(API + url, { headers: { Authorization: `Bearer ${t}` } });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function main(): Promise<void> {
  const t = token();
  let olculemedi = 0;

  const appId = process.env.ASC_APP_ID;
  const app = appId
    ? { status: 200, json: { data: [{ id: appId, attributes: { name: '(env)' } }] } }
    // 🔴 UYGULAMA PAKET KİMLİĞİYLE (2026-12-02): hesapta Recla da var; `[0]` RECLA'yı seçiyordu.
    : await get(t, `/v1/apps?filter[bundleId]=${encodeURIComponent(process.env.ASC_BUNDLE_ID ?? 'com.pcs.cryptohighway')}&limit=2`);
  if (app.status !== 200 || !app.json?.data?.length) {
    console.error(`🔴 ÖLÇÜLEMEDİ: /v1/apps → HTTP ${app.status}. `
      + 'Bu "uygulama yok" DEMEK DEĞİLDİR; kimlik/yetki bakılır.');
    process.exit(1);
  }
  const uygulama = app.json.data[0];
  console.log('');
  console.log('═══ DAĞITIM DURUMU ═══  ' + (uygulama.attributes?.name ?? uygulama.id));

  // ── §1.6 · TESTFLIGHT HALKA AÇIK LİNK ─────────────────────────────────
  console.log('\n▸ §1.6 · TESTFLIGHT HALKA AÇIK LİNK  (planın en yüksek getirili kalemi)');
  const gruplar = await get(
    t,
    `/v1/apps/${uygulama.id}/betaGroups`
    + '?fields[betaGroups]=name,isInternalGroup,publicLinkEnabled,publicLink,'
    + 'publicLinkLimit,publicLinkLimitEnabled,createdDate&limit=50',
  );
  if (gruplar.status !== 200) {
    console.log(`   🔴 ÖLÇÜLEMEDİ — /v1/betaGroups HTTP ${gruplar.status}`);
    console.log('      (bu "grup yok" değildir: anahtarın TestFlight yetkisi olmayabilir)');
    olculemedi++;
  } else {
    const g = gruplar.json?.data ?? [];
    if (g.length === 0) {
      console.log('   ⚪ HİÇ BETA GRUBU YOK — halka açık link için önce bir DIŞ grup gerekir.');
    }
    const hukumGirdisi: BetaGrubu[] = [];
    let acikLink = 0;
    for (const grup of g) {
      const a = grup.attributes ?? {};
      const tur = a.isInternalGroup ? 'İÇ' : 'DIŞ';
      const link = a.publicLinkEnabled ? (a.publicLink ?? '(link üretilmedi)') : 'KAPALI';
      if (a.publicLinkEnabled) acikLink++;
      const tavan = a.publicLinkLimitEnabled ? `${a.publicLinkLimit} kişi` : 'tavansız';
      console.log(`   · ${tur.padEnd(3)} ${String(a.name).padEnd(24)} halka açık: ${link}`);
      if (a.publicLinkEnabled) console.log(`         tavan: ${tavan}`);
    }
    console.log(`   ⇒ ${g.length} grup · halka açık link AÇIK olan: ${acikLink}`);

    // 🔴 AÇIK LİNK, GİRİLEBİLİR KAPI DEMEK DEĞİLDİR. Bir grubun
    // `publicLinkEnabled` olması yeter sayılırsa "kapı açık" denir ve kimse
    // giremez: gruba ATANMIŞ ve dış teste ONAYLANMIŞ (Beta App Review) bir
    // build yoksa link "şu anda tester kabul edilmiyor" der. Var olmak
    // anlamlı olmak değildir ([[feedback_var_olmak_anlamli_degil]]).
    for (const grup of g) {
      if (grup.attributes?.isInternalGroup || !grup.attributes?.publicLinkEnabled) continue;
      const b = await get(
        t,
        `/v1/betaGroups/${grup.id}/builds`
        + '?fields[builds]=version,processingState,expired&limit=10',
      );
      if (b.status !== 200) {
        console.log(`   🔴 ÖLÇÜLEMEDİ — ${grup.attributes.name} build ucu HTTP ${b.status}`);
        olculemedi++;
        continue;
      }
      const bl = (b.json?.data ?? []) as Array<{ attributes: Record<string, unknown> }>;
      const gecerli = bl.filter(x => !x.attributes.expired);
      console.log(`   · ${grup.attributes.name}: atanmış build ${bl.length}`
        + ` · süresi DOLMAMIŞ ${gecerli.length}`);
      for (const x of bl.slice(0, 4)) {
        console.log(`       build ${x.attributes.version}`
          + `  ${x.attributes.processingState}`
          + `  ${x.attributes.expired ? '🔴 SÜRESİ DOLMUŞ' : 'geçerli'}`);
      }
      hukumGirdisi.push({
        name: String(grup.attributes.name),
        isInternalGroup: false,
        publicLinkEnabled: true,
        gecerliBuild: gecerli.length,
      });
    }
    // Halka açık linki OLMAYAN dış gruplar da hükme girer — yoksa "hiç açık
    // grup yok" hâli, "hiç dış grup yok" hâliyle karışır.
    for (const grup of g) {
      if (grup.attributes?.isInternalGroup || grup.attributes?.publicLinkEnabled) continue;
      hukumGirdisi.push({
        name: String(grup.attributes.name),
        isInternalGroup: false,
        publicLinkEnabled: false,
        gecerliBuild: 0,
      });
    }

    // 🔴 HÜKÜM BURADA YAZILMAZ. Kural `src/features/app/dagitim-hukmu.ts`te
    // yaşar ve jest'le sınanır (7 vaka · 4 mutasyon). Buraya ikinci bir kopya
    // yazmak, bir gün ayrışacak iki gerçek üretmek olurdu — bu deponun
    // `CANLI_ODEME_FILTRESI`nde açıkça kaydettiği ders.
    const hukum = dagitimHukmu(hukumGirdisi);
    console.log(`   ⇒ HÜKÜM: ${hukum.durum}`);
    console.log(`      ${hukum.neden}`);
    if (hukum.cikis !== 0) olculemedi++;
  }

  // ── §1.7 · ÖN-SİPARİŞ / ÇIKIŞ PENCERESİ ───────────────────────────────
  console.log('\n▸ §1.7 · ÖN-SİPARİŞ / ÇIKIŞ PENCERESİ  (L0 yığılmasının bedava kaynağı)');
  const surumler = await get(
    t,
    `/v1/apps/${uygulama.id}/appStoreVersions`
    + '?fields[appStoreVersions]=versionString,appStoreState,releaseType,'
    + 'earliestReleaseDate,createdDate&limit=5',
  );
  if (surumler.status !== 200) {
    console.log(`   🔴 ÖLÇÜLEMEDİ — /v1/appStoreVersions HTTP ${surumler.status}`);
    olculemedi++;
  } else {
    const v = surumler.json?.data ?? [];
    if (v.length === 0) console.log('   ⚪ hiç App Store sürümü yok');
    for (const s of v.slice(0, 3)) {
      const a = s.attributes ?? {};
      console.log(`   · ${String(a.versionString).padEnd(8)} ${String(a.appStoreState).padEnd(26)}`
        + ` çıkış: ${a.releaseType ?? '?'}`);
      if (a.earliestReleaseDate) console.log(`         en erken çıkış: ${a.earliestReleaseDate}`);
    }
    const zamanli = v.some((s: { attributes?: { releaseType?: string } }) =>
      s.attributes?.releaseType === 'SCHEDULED');
    console.log(`   ⇒ zamanlanmış (SCHEDULED) çıkış: ${zamanli ? 'VAR' : 'YOK'}`);
    if (!zamanli) {
      console.log('   ⓘ Ön-sipariş penceresi ancak onaydan SONRA ve SCHEDULED çıkışla');
      console.log('      kurulur; maliyeti $0 ve mağaza sayfasını onay günü CANLI yapar.');
    }
  }

  console.log('');
  if (olculemedi > 0) {
    console.log(`🔴 ${olculemedi} uç ÖLÇÜLEMEDİ — bu bir "kapalı" raporu DEĞİLDİR.`);
    process.exit(1);
  }
  console.log('✅ DAĞITIM DURUMU OKUNDU — hiçbir şey yazılmadı (bu script yalnız GET yapar).');
}

main().catch(e => {
  console.error('🔴 ÖLÇÜLEMEDİ:', e instanceof Error ? e.message : e);
  process.exit(1);
});
