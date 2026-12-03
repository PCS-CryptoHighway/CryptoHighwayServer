/**
 * S-07 (2026-08-15) — İÇERİK ÇEVİRİ SEED'İ (ilk dalga: ITEM/GAME description, TR).
 *
 * [K]/[Ç] yasası: adlar ÇEVRİLMEZ (Keyboard, RefineMaster, Simian Blade…
 * envanterde tek dilde yaşar); yalnız betimleyici description satır alır.
 * Eşleme id ile DEĞİL itemCode/gameCode ile — prod id'leri seed id'lerinden
 * farklı olabilir (fix-item-copy dersi). Idempotent: upsert.
 *
 * EN kaynak metinler item.seed.json / game.seed.json'da yaşar; buradaki
 * TR değerleri onların birebir çevirisidir. Kaynak EN değişirse TR burada
 * AYNI COMMIT'te güncellenir (F3.2 teslim sözleşmesinin içerik karşılığı).
 */
import prisma from '../core/config/db';
import logger from '../core/config/logger';

const ITEM_TR: Record<string, string> = {
  ITM_001: 'Düzensizlikten beslenen bir kılıç.',
  ITM_002: 'Ormanın ilk tüccarlarının taşıdığı pala.',
  ITM_003: 'Sokakta dövülmüş. Sade. Etkili.',
  ITM_004: 'Yolundaki her şeyi ezer.',
  ITM_005: 'Sahadan doğrudan para kaldırır.',
  ITM_006: 'Sahayı haşereden temizler.',
  ITM_007: 'Sahadan item taşıyıp getirir.',
  ITM_008: 'Kuvvet, kol ile teslim edilir.',
  ITM_009: 'Tahtadan item siler.',
  ITM_010: 'Kazığı çakar. İade yok.',
  ITM_011: 'İlk ışığı taşıyan mızrak.',
  REFINE_MASTER:
    'Refinement seviye kilidini açar. O olmadan hedef seviye dövülemez. Kendisi kilitten muaftır.',
  ITM_013: 'Karşı sinyali karıştırır.',
  ATACK_MASTER: 'Tüm combo hasarını geliştirme seviyesi kadar yükseltir.',
  ITM_015: 'Devreleri iradesine boyun eğdirir.',
  GOLD: 'Oyun içi para birimi.',
  MOMENTUM_LENS: 'Her 10 manuel combo +1 APS bonusu kazandırır.',
  PRISM_REFRACTOR: 'Laser verimliliğini x1.5 artırır.',
  CRITICAL_OVERDRIVE: '%5 ihtimalle x10 kritik vuruş!',
  KEYBOARD:
    "Trade'i açmak için 3. yuvaya kuşan. Geliştirme seviyesi kaldıraç çarpanını belirler: +0 = 1x, +1 = 2x, … +999 = 1000x.",
};

const GAME_TR: Record<string, string> = {
  MINERIFT: 'Taşı kır. Ritmi koru.',
  FIGHTARENA: 'Arenada dur. Darbe takas et.',
  MERGEFALL: 'Parçalar düşer. Sen onları tek parçaya döversin.',
  // Damga cümlesi ("Simüle piyasa.") 2026-12-03 Reader hükmüyle söküldü
  // (HUKUM DOKUNULMAZ 7, a4f27c0) — EN kaynak game.seed.json ile AYNI commit.
  MARKET: 'Gerçek disiplin.',
  LFA: 'Laser Focus Again — combo için vur, laser geliştir, ödülünü topla!',
};

export async function seedContentTranslations() {
  let written = 0;
  let skipped = 0;

  for (const [code, value] of Object.entries(ITEM_TR)) {
    const item = await prisma.item.findFirst({ where: { itemCode: code }, select: { id: true } });
    if (!item) {
      skipped++;
      continue;
    }
    await prisma.contentTranslation.upsert({
      where: {
        entityType_entityId_locale_field: {
          entityType: 'ITEM',
          entityId: item.id,
          locale: 'tr',
          field: 'description',
        },
      },
      update: { value },
      create: {
        entityType: 'ITEM',
        entityId: item.id,
        locale: 'tr',
        field: 'description',
        value,
      },
    });
    written++;
  }

  for (const [code, value] of Object.entries(GAME_TR)) {
    const game = await prisma.game.findFirst({ where: { gameCode: code }, select: { id: true } });
    if (!game) {
      skipped++;
      continue;
    }
    await prisma.contentTranslation.upsert({
      where: {
        entityType_entityId_locale_field: {
          entityType: 'GAME',
          entityId: game.id,
          locale: 'tr',
          field: 'description',
        },
      },
      update: { value },
      create: {
        entityType: 'GAME',
        entityId: game.id,
        locale: 'tr',
        field: 'description',
        value,
      },
    });
    written++;
  }

  logger.info('seed.contentTranslation.done', { written, skipped });
  return { written, skipped };
}
