/**
 * SEZON 4 AÇILIŞI — `SeasonDefinition{code:'season_4'}.active` bayrağını kaldırır
 * (2026-12-03 · kol S-sezon). `open-season-3.ts` kalıbından.
 *
 * `seed-season-4.ts` sezonu KARANLIK doğurur (SCHEDULED + active:false). Devir işi
 * (`season-rollover.job`, her dakika) pencere açık olduğu için `status`ü ACTIVE yapar
 * ama `active`e DOKUNMAZ — açmak bir karardır, takvimin otomatiği değil.
 * `getActiveSeason` dört kapılıdır (ACTIVE + active + startsAt<=now + endsAt>now);
 * bu betik yalnız İKİNCİ kapıyı açar.
 *
 * ═══ S3 AÇILIŞINDAN İKİ BİLİNÇLİ FARK ════════════════════════════════════
 *  1 · "premium satılabilir" ön koşulu YALNIZ `premiumPackKey` VARSA aranır.
 *      Anahtar yoksa sezon YALNIZ ÜCRETSİZ ŞERİTLE açılır: `getSeasonHome ›
 *      visibleTiers` PREMIUM'u gizler, `premiumPurchasable` false — ölü buton
 *      doğmaz. Anahtar varsa zincir (paket + Apple ürünü) satılabilir olmadan
 *      AÇILMAZ (S3 kuralı aynen).
 *  2 · "takvim zinciri (boşluk ≤ 60 sn)" ALINMADI: Sezon 4 bilerek boşluğun
 *      SONUNDA, seed anında başlar; boşluk bilgi satırı olarak basılır. Yerine
 *      "ÇAKIŞMA YOK" kuralı: penceresi Sezon 4'le kesişen BAŞKA bir açık
 *      (active:true, ENDED olmayan) sezon varsa açılmaz — iki görünür sezonda
 *      `getActiveSeason` en geç başlayanı seçer ve oyuncunun ilerlemesi el
 *      değiştirir.
 *
 * ═══ DOĞRULAMA — `/health` DEĞİL, `getActiveSeason` (onarım S-sezon #5) ═══
 *  İlk yazım "Doğrulama: /health season bloğu 'ŞU AN AKTİF SEZON YOK' demez"
 *  diyordu — boş bir kontroldü: `season-chain.service` şimdiki sezonu yalnız
 *  `status`ten seçer, `active`e bakmaz; seed'den sonraki ilk devir tiki, açılış
 *  HİÇ koşmasa da o satırı kaldırır. Artık betik her koşuda (açılıştan sonra ve
 *  ön kontrolde) `görünürlük:` satırını basar: oyuncunun gördüğü sezonu
 *  `season.service › gorunenSezonKodu` (= `getActiveSeason`, `tickSeasonXp`in
 *  AYNI dört kapısı) söyler; görünmüyorsa EKSİK KAPIYI adıyla yazar.
 *
 * ═══ GECİKEN AÇILIŞ GÜN YER — GÖRÜNÜR KILINIR ═══════════════════════════════
 *  Sezon 4'ün başlangıcı seed anıdır. Açılış geç koşarsa sezon karanlıkta gün
 *  kaybeder ve bu süre geri verilemez: başlamış sezonun penceresi DEĞİŞTİRİLMEZ
 *  (`season.config › sezonGuncellemeAlanlari` — canlı sözleşme). Bu yüzden betik
 *  karanlıkta geçen süre `KARANLIK_UYARI_MS`i aşınca bunu ⚠ satırıyla basar.
 *  Asıl önlem komutun kendisidir: seed ve açılış `&&` ile TEK komutta koşar.
 *
 * KULLANIM (sunucuda, repo kökünden):
 *   set -a && . ./.env && set +a
 *   npx tsx scripts/open-season-4.ts            # ÖN KONTROL — hiçbir şey yazmaz
 *   npx tsx scripts/open-season-4.ts --uygula   # açar
 *
 * Mutasyon kanıtı: tools/nobet/sezon-4-mutasyon.sh · test: tests/season/sezon-4-hazirlik.test.ts
 */

import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../src/core/config/db';
import { gorunenSezonKodu } from '../src/features/season/season.service';
import { allowWriteUyarisi, premiumZinciri, SEZON_4_KODU } from './seed-season-4';

type Tx = Prisma.TransactionClient;

export interface AcilisSecenek {
  uygula: boolean;
  simdi: Date;
}

export type AcilisDurum = 'HAZIR' | 'ACILDI' | 'ZATEN_ACIK' | 'DURDU';

export interface AcilisSonuc {
  durum: AcilisDurum;
  satirlar: string[];
}

type Kontrol = { ad: string; gecti: boolean; detay: string };

const tarih = (d: Date) => d.toISOString();

/**
 * Karanlıkta geçen sürenin uyarı eşiği. Zincirli komutta (seed `&&` açılış) iki
 * adım arası saniyelerdir; 5 dakika = devir işinin 5 tiki — bunun üstü, açılışın
 * seed'le birlikte koşmadığını gösterir.
 */
export const KARANLIK_UYARI_MS = 5 * 60_000;

async function denetleVeAc(tx: Tx, s: AcilisSecenek, yaz: (m: string) => void): Promise<AcilisDurum> {
  const sezon = await tx.seasonDefinition.findUnique({ where: { code: SEZON_4_KODU } });
  if (!sezon) {
    yaz(`DURDU: '${SEZON_4_KODU}' YOK — önce: npx tsx scripts/seed-season-4.ts --uygula`);
    return 'DURDU';
  }

  const kontroller: Kontrol[] = [];

  // 1 — şerit gerçekten dolu mu (boş sezon açmak, kapalı sezondan kötüdür)
  const tiers = await tx.seasonRewardTier.findMany({
    where: { seasonId: sezon.id },
    select: { track: true, deltaGold: true },
  });
  const free = tiers.filter(t => t.track === 'FREE');
  const prem = tiers.filter(t => t.track === 'PREMIUM');
  kontroller.push({
    ad: 'ödül şeridi',
    gecti: free.length === sezon.maxTier && prem.length === sezon.maxTier,
    detay:
      `FREE ${free.length}/${sezon.maxTier} (${free.reduce((a, t) => a + t.deltaGold, 0)} Gold) · ` +
      `PREMIUM ${prem.length}/${sezon.maxTier} (${prem.reduce((a, t) => a + t.deltaGold, 0)} Gold)`,
  });

  // 2 — premium: anahtar YOKSA yalnız ücretsiz şerit (engel değil); VARSA zincir satılabilir olmalı
  if (sezon.premiumPackKey) {
    const zincir = await premiumZinciri(tx, sezon.premiumPackKey);
    kontroller.push({ ad: 'premium satılabilir', gecti: zincir.satilabilir, detay: zincir.detay });
  } else {
    kontroller.push({
      ad: 'premium',
      gecti: true,
      detay: 'premiumPackKey YOK → yalnız ücretsiz şerit; PREMIUM gizli, premiumPurchasable=false (ölü buton yok)',
    });
  }

  // 3 — çakışma: penceresi kesişen BAŞKA açık sezon
  const cakisan = await tx.seasonDefinition.findMany({
    where: {
      code: { not: SEZON_4_KODU },
      active: true,
      status: { not: 'ENDED' },
      startsAt: { lt: sezon.endsAt },
      endsAt: { gt: sezon.startsAt },
    },
    select: { code: true, status: true },
  });
  kontroller.push({
    ad: 'çakışma yok',
    gecti: cakisan.length === 0,
    detay: cakisan.length
      ? `kesişen açık sezon: ${cakisan.map(c => `${c.code}(${c.status})`).join(', ')}`
      : 'penceresi kesişen başka açık sezon yok',
  });

  // 4 — bayrağın kendisi
  kontroller.push({
    ad: 'açılış bayrağı',
    gecti: sezon.active,
    detay: `status=${sezon.status} active=${sezon.active} · pencere ${tarih(sezon.startsAt)} → ${tarih(sezon.endsAt)}`,
  });

  for (const k of kontroller) yaz(`  ${k.gecti ? 'OK   ' : 'EKSİK'} ${k.ad.padEnd(20)} ${k.detay}`);

  // Bilgi: boşluk (engel DEĞİL — Sezon 4 bilerek boşluğun sonunda başlar)
  const onceki = await tx.seasonDefinition.findFirst({
    where: { code: { not: SEZON_4_KODU }, endsAt: { lte: sezon.startsAt } },
    orderBy: { endsAt: 'desc' },
    select: { code: true, endsAt: true },
  });
  if (onceki) {
    const gun = (sezon.startsAt.getTime() - onceki.endsAt.getTime()) / 86_400_000;
    yaz(`  bilgi: ${onceki.code} bitişinden Sezon 4 başlangıcına ${gun.toFixed(1)} gün (bilinçli; zincir kuralı uygulanmaz)`);
  }
  if (sezon.endsAt <= s.simdi) yaz('  bilgi: pencere BİTMİŞ — açılsa da oyuncuya görünmez.');
  const karanliktaGecenMs = s.simdi.getTime() - sezon.startsAt.getTime();
  if (!sezon.active && karanliktaGecenMs > KARANLIK_UYARI_MS) {
    yaz(
      `  ⚠ KARANLIKTA GEÇEN: ${(karanliktaGecenMs / 3_600_000).toFixed(1)} sa — sezon ${tarih(sezon.startsAt)}'ta ` +
        'başladı ama açılmadı; bu süre oyuncuya geri verilemez (başlamış sezonun penceresi değiştirilmez: ' +
        'sezonGuncellemeAlanlari). Seed ve açılış aynı komutta (&&) koşulur.',
    );
  }

  if (sezon.active) {
    yaz('== SEZON ZATEN AÇIK — yapılacak bir şey yok. ==');
    return 'ZATEN_ACIK';
  }

  const engeller = kontroller.filter(k => k.ad !== 'açılış bayrağı' && !k.gecti);
  if (engeller.length > 0) {
    yaz(`DURDU: ${engeller.length} ön koşul eksik: ${engeller.map(e => e.ad).join(', ')} — açmak vitrine ölü buton/çift sezon koyar.`);
    return 'DURDU';
  }

  if (!s.uygula) {
    yaz('== ÖN KONTROL TEMİZ. Açmak için aynı komuta --uygula eklenir. ==');
    return 'HAZIR';
  }

  await tx.seasonDefinition.update({ where: { code: SEZON_4_KODU }, data: { active: true } });
  yaz(`== AÇILDI: ${SEZON_4_KODU}.active = true ==`);
  return 'ACILDI';
}

/**
 * İşlem KAPANDIKTAN sonra: oyuncu şu an hangi sezonu görüyor? Kaynak
 * `gorunenSezonKodu` (= `getActiveSeason`) — dört kapının ikinci bir kopyası
 * yazılmaz. Görünmüyorsa eksik kapı adıyla basılır.
 */
async function gorunurlukSatiri(db: PrismaClient, simdi: Date, yaz: (m: string) => void): Promise<void> {
  const sezon = await db.seasonDefinition.findUnique({ where: { code: SEZON_4_KODU } });
  if (!sezon) return;
  const gorunen = await gorunenSezonKodu(simdi);
  if (gorunen === SEZON_4_KODU) {
    yaz(`  görünürlük: OYUNCUYA GÖRÜNÜR — getActiveSeason → ${SEZON_4_KODU}`);
    return;
  }
  // Sıra bilinçli: önce karar (active), sonra takvim (pencere), en son devir (status).
  // Bitmiş sezon "status=ENDED → devir işi ACTIVE yapınca görünür" DEMEZ — hiç görünmeyecek.
  const sebep = !sezon.active
    ? 'active=false (açılış koşmadı)'
    : sezon.endsAt <= simdi
      ? `pencere bitti (${tarih(sezon.endsAt)})`
      : sezon.startsAt > simdi
        ? `pencere henüz açılmadı (${tarih(sezon.startsAt)})`
        : sezon.status === 'SCHEDULED'
          ? 'status=SCHEDULED → devir işi (her dakika) ACTIVE yapınca görünür'
          : sezon.status !== 'ACTIVE'
            ? `status=${sezon.status}`
            : `getActiveSeason başka sezonu seçiyor: ${gorunen ?? 'yok'}`;
  yaz(`  görünürlük: HENÜZ GÖRÜNMEZ — ${sebep}`);
  // "≤1 dk sonra görünür" sözü YALNIZ eksik kapı devir tikiyse verilir — tutulamayacak söz basılmaz.
  const devirBekleniyor =
    sezon.active && sezon.status === 'SCHEDULED' && sezon.startsAt <= simdi && sezon.endsAt > simdi;
  if (devirBekleniyor) {
    yaz('  Doğrulama: ≤1 dk sonra aynı komut --uygula\'sız → "görünürlük: OYUNCUYA GÖRÜNÜR" yazmalı.');
  }
}

export async function sezon4Ac(s: AcilisSecenek, db: PrismaClient = prisma): Promise<AcilisSonuc> {
  const satirlar: string[] = [];
  const yaz = (m: string) => {
    satirlar.push(m);
  };
  yaz(s.uygula ? '== GERÇEK KOŞUM (--uygula) ==' : '== ÖN KONTROL — hiçbir şey yazılmaz (yazmak için --uygula) ==');
  yaz(`== hedef sezon: ${SEZON_4_KODU}`);
  const durum = await db.$transaction(
    async tx => {
      if (!s.uygula) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      return denetleVeAc(tx, s, yaz);
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  await gorunurlukSatiri(db, s.simdi, yaz);
  return { durum, satirlar };
}

export async function main(argv: string[]): Promise<number> {
  const bilinmeyen = argv.filter(a => a !== '--uygula');
  if (bilinmeyen.length > 0) {
    console.error(`HATA: bilinmeyen argüman: ${bilinmeyen.join(' ')}`);
    return 2;
  }
  const uygula = argv.includes('--uygula');
  const sonuc = await sezon4Ac({ uygula, simdi: new Date() });
  for (const satir of sonuc.satirlar) console.log(satir);
  const acilisUyarisi = allowWriteUyarisi(process.env, uygula);
  if (acilisUyarisi) console.log(`\n${acilisUyarisi}`);
  console.log(`\nSONUÇ: ${sonuc.durum}`);
  return sonuc.durum === 'DURDU' ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2))
    .then(kod => {
      process.exitCode = kod;
    })
    .catch(e => {
      console.error('HATA:', e instanceof Error ? e.message : e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
