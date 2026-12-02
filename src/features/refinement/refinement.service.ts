import prisma from '../../core/config/db';
import { HttpError } from '../../core/types/error';
import { RefineItemDto } from './refinement.schema';
import { ItemTier, RefinementPreview, RefinementResult, TierInfo } from './refinement.types';
import { defteriOku } from './dusus-defteri.hesap';
import { withDrawFunds } from '../memoryCore/memoryCore.service';
import { ITEM_BLUEPRINTS } from '../items/item.blueprint';
import { getActiveReforgeTrial, consumeReforgeTrialUseTx } from '../trial/trial.service';

// ─── Tier Boundaries ─────────────────────────────────────────────────────────
// GÖRÜNÜRLÜK AÇILDI (2026-08-22) — DEĞERLERE DOKUNULMADI. Tier sınırları
// hiçbir testte adıyla çivili değildi; `10` ve `1010` sessizce kayabilirdi.
// Kapı: tests/refinement/forge-maliyet-ve-taban.test.ts
export const STANDARD_MAX = 10;       // 0-9 = Standard, 10 = Paragon +0
export const PARAGON_MAX = 1010;      // 10-1009 = Paragon, 1010 = Ancient +0
const ANCIENT_MAX = 11010;     // 1010-11009 = Ancient, 11010 = Primal +0

// ─── Constants ───────────────────────────────────────────────────────────────
const REFINE_FIRE_ITEM_CODE = 'REFINE_MASTER';
const COPY_SCROLL_ITEM_CODE = 'REFINEMENT_COPY_SCROLL';
const BOOST_SCROLL_ITEM_CODE = 'REFINEMENT_BOOST_SCROLL';
/* GÖRÜNÜRLÜK AÇILDI (2026-09-09) — DEĞERLERE DOKUNULMADI, `git diff` yalnız
 * üç `export` gösterir. Emsal: STANDARD_MAX/PARAGON_MAX (2026-08-22), aynı
 * gerekçe.
 *
 * KUSUR NEYDİ: bu üç sayı bir UYUM TAAHHÜDÜNÜ taşıyor —
 * "%100 garantili yükseltme yolu" cümlesi gizlilik politikasında, Apple
 * inceleme notunda ve dört oyuncu metninde YAZILI (`tier.tut.ancient.desc`
 * onu aritmetikle söylüyor: "25 + 50 + 25 = 100"). Üçü de modül-özeldi ve
 * `tests/` ağacının TAMAMINDA sıfır kez geçiyordu
 * (`grep -rln "isGuaranteed|effectiveChance|BOOST_CHANCE|EQUAL_LEVEL_BONUS"
 *   tests/` → 0 dosya, 2026-09-09 ölçümü).
 *
 * NASIL GÖRÜNÜYORDU: yeşil bir süit. `5` → `4` tek karakterlik bir değişiklik
 * oyun sonunda tavanı 95'te bırakır (25 + 50 + 5×4 = 95 — beş scroll'un
 * TAMAMI yakılsa bile), yani YAYINLANMIŞ BEYAN yalana döner ve o gün
 * HİÇBİR test kırmızıya dönmezdi.
 *
 * ÖLÇÜLDÜ (bu commit, `calcBaseChance` gerçek fonksiyonuyla, 0..11009 =
 * refine edilebilir 11.010 iç seviye): eşit-seviye kurbanla scroll'suz
 * garanti 667 seviyede geliyor; 1/2/3/4 scroll sırasıyla 66/67/67/67; ve
 * **10.076 seviye (%91,5) — TÜM Ancient + TÜM Primal dahil — 5 scroll
 * OLMADAN %100'e ulaşamıyor**. Ulaşılamaz seviye sayısı 0: eşit-seviye
 * kurban + 5 scroll HER seviyede 100 veriyor. Yani bu üç sabit garantinin
 * kendisidir.
 *
 * ⚠ RAKAMLAR DONUK — LFA/Forge mekaniği DEĞİŞTİRİLMEZ. Kapı sayıyı
 * düzeltmez, DONDURUR. Kapı: tests/refinement/garanti-yolu.test.ts */
export const BOOST_CHANCE_PER_SCROLL = 5;
export const MAX_BOOST_SCROLLS = 5;
export const EQUAL_LEVEL_BONUS = 50;

// ─── Tier Helpers ────────────────────────────────────────────────────────────
function getTier(level: number): ItemTier {
  if (level < STANDARD_MAX) return 'STANDARD';
  if (level < PARAGON_MAX) return 'PARAGON';
  if (level < ANCIENT_MAX) return 'ANCIENT';
  return 'PRIMAL_ANCIENT';
}

function getTierInfo(level: number): TierInfo {
  if (level < STANDARD_MAX) return { tier: 'STANDARD', displayLevel: level };
  if (level < PARAGON_MAX) return { tier: 'PARAGON', displayLevel: level - STANDARD_MAX };
  if (level < ANCIENT_MAX) return { tier: 'ANCIENT', displayLevel: level - PARAGON_MAX };
  return { tier: 'PRIMAL_ANCIENT', displayLevel: 0 }; // Primal Ancient = MAX, no sub-levels
}

function getTierFloor(level: number): number {
  const tier = getTier(level);
  if (tier === 'STANDARD') return 0;
  if (tier === 'PARAGON') return STANDARD_MAX;
  if (tier === 'ANCIENT') return PARAGON_MAX;
  return ANCIENT_MAX;
}

function getMinSacrificeLevel(level: number): number {
  const tier = getTier(level);
  if (tier === 'STANDARD') return level; // same level
  if (tier === 'PARAGON') return STANDARD_MAX;  // Paragon +0
  if (tier === 'ANCIENT') return PARAGON_MAX;    // Ancient +0
  return ANCIENT_MAX;                             // Primal +0
}

// ─── Cost Formula (Linear: targetLevel × 1B $ + targetLevel GOLD) ────────────
/**
 * Cost = targetLevel × 1,000,000,000 $  +  targetLevel GOLD
 *
 * Examples:
 *   +1  → $1,000,000,000     + 1 GOLD
 *   +10 → $10,000,000,000    + 10 GOLD      (Paragon +0)
 *   +1010 → $1,010,000,000,000 + 1010 GOLD  (Ancient +0)
 *   +11010 → $11,010,000,000,000 + 11010 GOLD (Primal Ancient)
 */
/* GÖRÜNÜRLÜK AÇILDI (2026-08-22) — DAVRANIŞ DEĞİŞMEDİ, tek rakama dokunulmadı.
 *
 * KUSUR NEYDİ: bu iki formül modül-özeldi ve dışarıdan sınanamıyordu. Süitte
 * onlara dair TEK kanıt `tests/refinement/refinement.test.ts` içindeki
 * `p1xCost === 1_000_000_000` / `goldCost === 1` iddialarıydı — ikisi de
 * nextLevel=1 üzerinde. NASIL GÖRÜNÜYORDU: yeşil bir süit. ÖLÇÜLDÜ: `n × 1e9`
 * yerine sabit `1_000_000_000` (ve `targetLevel` yerine sabit `1`) yazılsa
 * süit YEŞİL KALIR — çünkü n=1'de n×k ile k ayırt edilemez. ÖLÇEK sessizce
 * çökebilirdi (bkz. "Ölçek Sessiz Yuvarlar").
 * NEDEN BU ÇÖZÜM: birim kapısı en az ÜÇ farklı n görmelidir; bunun için
 * fonksiyonun dışarıdan çağrılabilir olması gerekir. `export` dışında hiçbir
 * şey değişmedi — formüller, sabitler ve çağrı yerleri aynen duruyor.
 * Kapı `tests/refinement/forge-maliyet-ve-taban.test.ts`. */
export const calcP1xCost = (targetLevel: number): number => targetLevel * 1_000_000_000;
export const calcGoldCost = (targetLevel: number): number => targetLevel;

// ─── Chance Formula (tier-independent, continuous from level 10 onward) ──────
/**
 * Standard (0-9):     100% — always succeeds
 * Level 10+:          99% at level 10, decreasing by 0.0748% per level
 *                     Floors at 25% around level ~1000
 * Level 1000+:        Fixed 25% (including Primal Ancient at 11010)
 */
/* GÖRÜNÜRLÜK AÇILDI (2026-08-22) — DAVRANIŞ DEĞİŞMEDİ.
 * KUSUR NEYDİ: `0.0748` eğimi, `distFromParagon <= 0 → 99` dalı ve
 * `Math.max(chance, 25)` tabanı tests/ altında SIFIR kez geçiyordu
 * (`grep -rn "0.0748" tests/` → 0 isabet). Üç sayı da sessizce
 * değiştirilebilirdi. NEDEN BU ÇÖZÜM: eğim ancak İKİ komşu seviyenin FARKI
 * ölçülerek çivilenir; taban ancak eğimin 25'in altına indiği seviyelerde
 * görünür. İkisi de HTTP üzerinden ölçülemez — 1000+ seviyeli item
 * seed'lemek pahalı ve kırılgan. Bu yüzden fonksiyon dışarı açıldı. */
/**
 * ZAR — Quantum Reforge'un %100 GARANTİSİNİN İCRA YARISI.
 *
 * 🔴 NİYE DIŞARI ALINDI (2026-09-10, çürütme turu buldu).
 * `garanti-yolu.test.ts` ORANI çiviliyordu: önizlemenin gösterdiği yüzde
 * gerçekten 100'e ulaşıyor mu. Ama zar satırı ölçüm DIŞINDAYDI ve testin
 * kendi kapsam notu bunu *"tohumlanabilir rastgelelik ayrı bir kalemdir"*
 * diye gerekçelendiriyordu. Gerekçe genel olarak doğru, GARANTİ DALI için
 * YANLIŞ: `Math.random()` her zaman < 1 olduğundan bu dal tohum GEREKTİRMEZ.
 *
 * VE ASIL RİSK `<` ile `<=` DEĞİLDİ — ikisi de 100'de garanti verir.
 * Asıl risk zarın BAŞKA BİR SAYIYA karşı atılmasıydı: sağ taraf sessizce
 * `baseChance`e kayarsa önizleme "%100" yazmaya devam eder, oyuncu 5 scroll
 * yakar ve %25'e karşı zar atar. Vitrin ile banka ayrışır ve hiçbir şey
 * bunu söylemez — ağırlık merdiveninin 1. basamağı.
 *
 * ⚠ SAYI DEĞİŞMEDİ, davranış birebir aynı. Değişen tek şey ölçülebilirlik:
 * artık `rng` enjekte edilebiliyor ve garanti dalı deterministik sınanıyor.
 */
export function zarTutar(effectiveChance: number, rng: () => number = Math.random): boolean {
  return rng() * 100 <= effectiveChance;
}

export function calcBaseChance(level: number): number {
  if (level < STANDARD_MAX) return 100;
  const distFromParagon = level - STANDARD_MAX; // 0 = first non-standard level
  if (distFromParagon <= 0) return 99;
  const chance = 99 - (distFromParagon - 1) * 0.0748;
  return Math.max(chance, 25);
}

// ─── Helper: consume item stack ─────────────────────────────────────────────
/**
 * 🔴 YAKMA ARTIK ATOMİK — ESKİ HÂL OKU-SONRA-YAZ İDİ (2026-08-29, rapor 08 §9b)
 *
 * Eski sıra: `findUnique` → `if (item.quantity < qty) throw` → `decrement`.
 * `decrement` kendi başına atomiktir AMA **guard atomik değildi**: koşul
 * okumadan geliyordu. Somut kırılma:
 *
 *   stok 2 · üç eşzamanlı yakım (qty=1)
 *     · üçü de `quantity = 2` okur, üçü de guard'ı geçer
 *     · üçü de `decrement: 1` uygular  ⇒  **quantity = -1**
 *
 * Negatif `UserItem.quantity` bu kod tabanında YALNIZ iade yolundan doğmalı
 * (`refund.service.ts` onu bilerek yaratır ve askı makinesi ona bakar).
 * Forge'dan doğan negatif, o makineyi YANLIŞ tetikler: borcu olmayan oyuncu
 * grace'e düşer. Yani kusur yalnız "eksi stok" değil, **yanlış askı**dır.
 *
 * ⇒ Guard ile yazım TEK İFADEYE indi: `updateMany` + `where quantity >= qty`.
 *   Koşul ve azaltma aynı SQL cümlesinde; araya kimse giremez. Kaybeden
 *   çağrı `count === 0` alır ve ESKİSİYLE AYNI hatayı fırlatır.
 *
 * ⚠ DAVRANIŞ BİREBİR KORUNDU: satır tam tüketilince SİLİNİR (eski `else`
 *   dalı). Silme `quantity: 0` ile daraltıldı — `lte: 0` yazmak, iade
 *   yolunun BİLEREK yarattığı negatif satırları da silerdi.
 *
 * ⚠ KAPSAM SINIRI (gizlenmiyor): bu düzeltme YARIŞI kapatır, **istek
 *   düzeyinde idempotency'yi değil**. Aynı forge isteği iki kez POST
 *   edilirse iki ayrı yakım olur ve bu doğrudur (iki ayrı deneme) — ama
 *   istemci çift-gönderimi bir istemci-anahtarı ister ve o AYRI bir kalemdir
 *   (rapor 08 §9b `:421`).
 */
const burnItem = async (tx: any, itemId: string, qty = 1) => {
  const sonuc = await tx.userItem.updateMany({
    where: { id: itemId, quantity: { gte: qty } },
    data: { quantity: { decrement: qty } },
  });
  if (sonuc.count === 0) {
    throw new HttpError(400, 'Insufficient item quantity', undefined, 'INSUFFICIENT_ITEM');
  }
  // Tam tüketilen satır silinir — eski `else` dalının davranışı.
  // ⚠ `quantity: 0` (mutlak), `lte: 0` DEĞİL: iade yolu negatif satırları
  // BİLEREK yaratıyor ve onları silmek askı makinesini kör ederdi.
  await tx.userItem.deleteMany({ where: { id: itemId, quantity: 0 } });
};

// Tier display name for messages
function tierLabel(tier: ItemTier): string {
  if (tier === 'STANDARD') return 'Standard';
  if (tier === 'PARAGON') return 'Paragon';
  if (tier === 'ANCIENT') return 'Ancient';
  return 'Primal Ancient';
}

// ═════════════════════════════════════════════════════════════════════════════
// REFINE
// ═════════════════════════════════════════════════════════════════════════════
export const refineItem = async (
  userId: string,
  payload: RefineItemDto,
): Promise<RefinementResult> => {
  return await prisma.$transaction(async tx => {
    // 1. Load target
    const targetItem = await tx.userItem.findFirst({
      where: { id: payload.userItemId, userId },
      include: { item: true },
    });
    if (!targetItem) {
      throw new HttpError(404, 'Item not found', undefined, 'TARGET_ITEM_NOT_FOUND');
    }
    if (!ITEM_BLUEPRINTS[targetItem.item.itemCode]) {
      throw new HttpError(
        400,
        `${targetItem.item.itemCode} is not refineable`,
        undefined,
        'NOT_REFINEABLE',
      );
    }

    const currentLevel = targetItem.level;

    // Primal Ancient (11010) = absolute MAX — cannot refine further
    if (currentLevel >= ANCIENT_MAX) {
      throw new HttpError(
        400,
        'Item is already at maximum level (Primal Ancient).',
        undefined,
        'ALREADY_MAX_LEVEL',
      );
    }

    const nextLevel = currentLevel + 1;
    const currentTier = getTier(currentLevel);
    const nextTierInfo = getTierInfo(nextLevel);
    const isStandard = currentTier === 'STANDARD';
    const isTransitionToParagon = currentLevel === 9; // +9→+10

    // 2. REFINE_FIRE cap check
    const refineFireItem = await tx.userItem.findFirst({
      where: { userId, item: { itemCode: REFINE_FIRE_ITEM_CODE } },
      orderBy: { level: 'desc' },
    });
    // REFORGE TRIAL — effectiveLevel = max(gerçek RefineMaster, trial tier).
    // Trial gate'i taşıyorsa kullanım düşümü AŞAĞIDA aynı tx içinde yapılır.
    const reforgeTrial =
      targetItem.item.itemCode !== REFINE_FIRE_ITEM_CODE
        ? await getActiveReforgeTrial(userId)
        : null;
    const realRefineMasterLevel = refineFireItem?.level ?? -1;
    const effectiveRefineMasterLevel = Math.max(
      realRefineMasterLevel,
      reforgeTrial?.tierLevel ?? -1,
    );
    // RefineMaster is exempt from its own gate check (can self-refine freely)
    if (targetItem.item.itemCode !== REFINE_FIRE_ITEM_CODE &&
        effectiveRefineMasterLevel < currentLevel) {
      const rfInfo = getTierInfo(currentLevel);
      throw new HttpError(
        400,
        `Refine Fire must be ${tierLabel(rfInfo.tier)} +${rfInfo.displayLevel} or higher. ` +
          (refineFireItem
            ? `Yours is ${tierLabel(getTierInfo(refineFireItem.level).tier)} +${getTierInfo(refineFireItem.level).displayLevel}`
            : "You don't have one"),
        {
          requiredLevel: currentLevel,
          currentRefineMasterLevel: refineFireItem?.level ?? null,
          hasRefineMaster: refineFireItem !== null,
        },
        'REFINE_MASTER_INSUFFICIENT',
      );
    }
    // Trial gate'i FİİLEN taşıdıysa (gerçek RefineMaster yetmiyordu) hakkı düş.
    if (reforgeTrial && realRefineMasterLevel < currentLevel) {
      await consumeReforgeTrialUseTx(tx, userId);
    }

    // 3. Sacrifice logic
    let sacrificeBurnId: string | null = null;
    let equalLevelBonus = false;

    if (payload.useCopyScroll) {
      // Copy Scroll: ONLY Standard +0→+8 (not +9→+10, not Paragon/Ancient/Primal)
      if (isTransitionToParagon || !isStandard) {
        throw new HttpError(
          400,
          'Copy Scroll only works for Standard refinement (up to +9). Paragon transition requires a real sacrifice.',
          undefined,
          'COPY_SCROLL_NOT_ALLOWED',
        );
      }
      const scrollDef = await tx.item.findUnique({ where: { itemCode: COPY_SCROLL_ITEM_CODE } });
      if (!scrollDef) {
        throw new HttpError(
          500,
          'Copy Scroll definition missing',
          undefined,
          'COPY_SCROLL_DEF_MISSING',
        );
      }
      const userScroll = await tx.userItem.findFirst({
        where: { userId, itemId: scrollDef.id, level: 0 },
      });
      if (!userScroll || userScroll.quantity < 1) {
        throw new HttpError(
          400,
          'Insufficient Copy Scrolls',
          undefined,
          'COPY_SCROLL_INSUFFICIENT',
        );
      }
      await burnItem(tx, userScroll.id, 1);
      sacrificeBurnId = userScroll.id;
    } else {
      if (!payload.sacrificeUserItemId) {
        throw new HttpError(
          400,
          'Sacrifice item required',
          undefined,
          'SACRIFICE_REQUIRED',
        );
      }
      const sacrificeItem = await tx.userItem.findFirst({
        where: { id: payload.sacrificeUserItemId, userId },
        include: { item: true },
      });
      if (!sacrificeItem) {
        throw new HttpError(
          404,
          'Sacrifice item not found',
          undefined,
          'SACRIFICE_NOT_FOUND',
        );
      }
      if (sacrificeItem.itemId !== targetItem.itemId) {
        throw new HttpError(
          400,
          'Sacrifice must be the same item type',
          undefined,
          'SACRIFICE_TYPE_MISMATCH',
        );
      }
      // Same-stack sacrifice is allowed ONLY when the stack has 2+ copies
      // (one to burn as material, one to keep as target). Single-copy
      // same-stack would burn the target itself before the forge roll.
      if (sacrificeItem.id === targetItem.id && targetItem.quantity < 2) {
        throw new HttpError(
          400,
          'Cannot sacrifice the same single-copy item — need a second copy',
          { targetQuantity: targetItem.quantity },
          'SACRIFICE_SAME_STACK',
        );
      }

      if (isStandard) {
        // Standard: exact same level
        if (sacrificeItem.level !== currentLevel) {
          throw new HttpError(
            400,
            `Sacrifice must be +${currentLevel} (got +${sacrificeItem.level})`,
            { requiredLevel: currentLevel, providedLevel: sacrificeItem.level },
            'SACRIFICE_LEVEL_INVALID',
          );
        }
      } else {
        // Paragon/Ancient/Primal: accept tier floor (+0) or same level
        const minLevel = getMinSacrificeLevel(currentLevel);
        if (sacrificeItem.level !== minLevel && sacrificeItem.level !== currentLevel) {
          const minInfo = getTierInfo(minLevel);
          const curInfo = getTierInfo(currentLevel);
          throw new HttpError(
            400,
            `Requires ${tierLabel(minInfo.tier)} +${minInfo.displayLevel} or ` +
              `${tierLabel(curInfo.tier)} +${curInfo.displayLevel} sacrifice`,
            {
              minTier: minInfo.tier,
              minDisplayLevel: minInfo.displayLevel,
              currentTier: curInfo.tier,
              currentDisplayLevel: curInfo.displayLevel,
            },
            'SACRIFICE_LEVEL_INVALID',
          );
        }
        if (sacrificeItem.level === currentLevel) {
          equalLevelBonus = true;
        }
      }

      // ═══ ÜZERİNDEKİNİ YAKAMAZSIN (2026-08-18, [203] veri yarısı) ═══
      //
      // `burnItem` son kopyada `userItem.delete()` çağırıyor ve şema
      // `UserItemEquipment.userItem @relation(onDelete: Cascade)` taşıyor →
      // kuşanılı bir item feda edilirse oyuncunun SLOTU sessizce boşalıyordu.
      // Ne mağazada ne oyunda söylenen bir kayıp; `getSacrificeCandidates`
      // de onu listede sunuyordu (aynı turda düzeltildi).
      //
      // KURAL CERRAHİ: yalnız **silinecek** olan (quantity === 1) ve
      // **kuşanılı** olan reddedilir. Aynı-stack fedası (quantity >= 2)
      // yalnız decrement yapar, satır yaşar, ekipman bozulmaz → SERBEST
      // kalır; yoksa iki kopyalı oyuncunun meşru bir yeteneği giderdi.
      if (sacrificeItem.quantity === 1) {
        const kusanili = await tx.userItemEquipment.findFirst({
          where: { userItemId: sacrificeItem.id },
          select: { gameSlug: true, slot: true },
        });
        if (kusanili) {
          throw new HttpError(
            400,
            'Cannot sacrifice an equipped item — unequip it first',
            { gameSlug: kusanili.gameSlug, slot: kusanili.slot },
            'SACRIFICE_ITEM_EQUIPPED',
          );
        }
      }

      await burnItem(tx, sacrificeItem.id, 1);
      sacrificeBurnId = sacrificeItem.id;
    }

    // 4. Boost Scrolls
    const boostCount = Math.min(payload.boostItemCount ?? 0, MAX_BOOST_SCROLLS);
    let boostItemsUsed = 0;
    let totalBoostChance = 0;

    if (boostCount > 0) {
      const boostDef = await tx.item.findUnique({ where: { itemCode: BOOST_SCROLL_ITEM_CODE } });
      if (!boostDef) {
        throw new HttpError(
          500,
          'Boost Scroll definition missing',
          undefined,
          'BOOST_SCROLL_DEF_MISSING',
        );
      }
      const userBoost = await tx.userItem.findFirst({
        where: { userId, itemId: boostDef.id, level: 0 },
      });
      if (!userBoost || userBoost.quantity < boostCount) {
        throw new HttpError(
          400,
          'Insufficient Boost Scrolls',
          { requestedCount: boostCount, availableCount: userBoost?.quantity ?? 0 },
          'BOOST_SCROLL_INSUFFICIENT',
        );
      }
      totalBoostChance = boostCount * BOOST_CHANCE_PER_SCROLL;
      await burnItem(tx, userBoost.id, boostCount);
      boostItemsUsed = boostCount;
    }

    // 5. Costs
    const p1xCost = calcP1xCost(nextLevel);
    const goldCost = calcGoldCost(nextLevel);

    // 6. Deduct P1X
    const curInfo = getTierInfo(currentLevel);
    await withDrawFunds(
      tx,
      { userId, amount: p1xCost, source: 'BALANCE', pool: 'ACTIVITY' },
      {
        type: 'REFINEMENT_COST',
        description: `Quantum Forge (${tierLabel(curInfo.tier)} +${curInfo.displayLevel} → +${curInfo.displayLevel + 1}): ${targetItem.item.name}`,
        referenceId: targetItem.id,
        referenceType: 'REFINEMENT',
        meta: { itemCode: targetItem.item.itemCode, level: currentLevel },
      },
    );

    // 7. Deduct GOLD
    const goldDef = await tx.item.findUnique({ where: { itemCode: 'GOLD' } });
    if (!goldDef) {
      throw new HttpError(500, 'Gold definition missing', undefined, 'GOLD_DEF_MISSING');
    }
    const userGold = await tx.userItem.findFirst({ where: { userId, itemId: goldDef.id, level: 0 } });
    if (!userGold || userGold.quantity < goldCost) {
      throw new HttpError(
        400,
        'Insufficient Gold',
        { requiredAmount: goldCost, availableAmount: userGold?.quantity ?? 0 },
        'INSUFFICIENT_GOLD',
      );
    }
    await burnItem(tx, userGold.id, goldCost);

    // 8. Chance
    const baseChance = calcBaseChance(currentLevel);
    const equalBonus = equalLevelBonus ? EQUAL_LEVEL_BONUS : 0;
    const effectiveChance = Math.min(baseChance + equalBonus + totalBoostChance, 100);

    // 9. Roll
    const success = zarTutar(effectiveChance);

    // ═══ 10. SINANMA DEFTERİ — DENEME YAZILIR (2026-09-12) ═══════════════════
    //
    // 🔴 NİYE BURADA: bu satırın ÜSTÜNDE `effectiveChance` hesaplanıp oyuncuya
    //   gösterildi, ALTINDA zar cevabı bilindi. İkisinin AYNI ANDA doğru
    //   olduğu tek nokta burasıdır. Bir satır aşağı yazılsaydı başarı/başarısız
    //   dallarına KOPYALANMAK zorunda kalırdı ve iki kopya bir gün ayrışırdı.
    //
    // 🔴 NİYE `tx` İÇİNDE: iş geri sarılırsa defter de geri sarılmalı. Aksi
    //   hâlde oyuncunun BEDEL ÖDEMEDİĞİ bir deneme defterde görünürdü — ve bu
    //   defterin tek iddiası tam olarak "burada yazan her satır YAŞANDI"dır.
    //
    // 🔴 GERİYE DÖNÜK YAZIM YASAK: defter ilk satırını BUGÜN yazar. Geçmişi
    //   `MemoryCoreTransaction`tan geri hesaplamak, `boostItemsUsed` ve
    //   `equalLevelBonus` hiçbir yerde tutulmadığı için GÖSTERİLENDEN DÜŞÜK
    //   bir oran üretirdi — yani "o an sana şu oran gösterildi" cümlesini
    //   yalan yapardı. Ekran defterin AÇILIŞ TARİHİNİ söyler.
    //
    // ⚠ ORAN OLDUĞU GİBİ YAZILIR: `calcBaseChance` 99'dan 0,0748'lik adımlarla
    //   iner; tamsayıya yuvarlamak sessiz bir sayı değişimidir
    //   ([[feedback_olcek_sessiz_yuvarlar]]). Kolon `Decimal(7,4)`.
    await tx.userReforgeAttempt.create({
      data: {
        userId,
        itemCode: targetItem.item.itemCode,
        level: currentLevel,
        effectiveChance,
        boostItemsUsed,
        equalLevelBonus,
        success,
      },
    });

    if (success) {
      // ═══ SLOT ITEM'LA BİRLİKTE YÜKSELİR (2026-08-18, [203] veri yarısı) ═══
      //
      // Hedef seviye atlarken `burnItem(targetItem.id, 1)` son kopyada satırı
      // SİLİYOR ve yükseltilmiş kopya YENİ bir satır olarak doğuyor. Şema
      // cascade taşıdığı için ekipman kaydı o silmeyle birlikte gidiyordu:
      // oyuncu kuşanılı silahını **başarıyla** güçlendirip o an ÇIPLAK
      // kalıyordu — ve bu Standard seviyelerde (`calcBaseChance < 10 = 100`)
      // %100 tekrarlanabilirdi, yani kenar durum değil NORMAL akıştı.
      //
      // Kayıtlar yakmadan ÖNCE alınır (cascade sonrası okunamazlar) ve
      // yükseltilmiş stack'e taşınır. Oyuncunun elinden bir şey alınmadı,
      // tersine güçlendi — slot ONU göstermeli.
      const tasinacakSlotlar = await tx.userItemEquipment.findMany({
        where: { userItemId: targetItem.id },
        select: { userId: true, gameSlug: true, slot: true },
      });

      await burnItem(tx, targetItem.id, 1);
      // 🔴 SATIR GERÇEKTEN ÖLDÜ MÜ — ÇIKARIM DEĞİL, ÖLÇÜM (2026-08-19).
      //
      // Aşağıdaki kapı `targetItem.quantity === 1` ile yazılmıştı ve BAYAT bir
      // bellek görüntüsüne bakıyordu: `targetItem` tx'in başında BİR KEZ
      // okunuyor, bir daha tazelenmiyor. Aynı-stack fedası yolunda satır ARADA
      // değişiyor ve kapı bunu göremiyordu:
      //   quantity=2 stack, hedef = feda = aynı satır (meşru, üstte serbest)
      //   → `burnItem(sacrificeItem.id)` satırı 2 → 1 yapar
      //   → `burnItem(targetItem.id)` TAZE okur, 1 görür, satırı SİLER
      //   → cascade `UserItemEquipment`i götürür
      //   → kapı bellekteki ESKİ 2 ile karşılaştırır → false → GERİ KURMAZ
      // Sonuç: oyuncu kuşanılı silahını BAŞARIYLA +4'e çıkarır ve o anda
      // çıplak kalır. Standard'da `calcBaseChance === 100` olduğu için
      // %100 tekrarlanabilir — kenar durum değil, normal akış.
      //
      // Bu, bir tur önce kapattığım kusurun İKİZİ ([[feedback-ikiz-ekran]]:
      // tek yerde kapatılan kusur ikizinde yaşar). Sebebi de aynı sınıf:
      // yakma yolu DB'ye taze soruyordu, geri-kurma yolu belleğe güveniyordu.
      //
      // Doğru soru "kaç kopya vardı" değil, "SATIR HAYATTA MI": tek kaynak,
      // bayatlayamaz, ve quantity=3 gibi decrement hâllerini de doğru geçer
      // (satır yaşar → ekipman zaten yerinde → geri kurma gerekmez).
      const hedefSatirYasiyor = await tx.userItem.findUnique({
        where: { id: targetItem.id },
        select: { id: true },
      });
      const destStack = await tx.userItem.findUnique({
        where: { user_item_unique_user_item: { userId, itemId: targetItem.itemId, level: nextLevel } },
      });
      let hedefStackId: string;
      if (destStack) {
        // 🔴 AKLAMA KAPISININ İKİZİ (2026-12-02): yeni-stack dalı kökeni
        // taşıyordu, BİRLEŞME dalı taşımıyordu. Nakitle alınmış bir parça,
        // hedef seviyede zaten `EARNED` bir stack varsa onun içine eriyip
        // satılabilir oluyordu. Köken YALNIZ YUKARI değişir (bkz.
        // `addUserItemByCode`): karışımda EN KISITLAYICI kazanır.
        await tx.userItem.update({
          where: { id: destStack.id },
          data: {
            quantity: { increment: 1 },
            ...(targetItem.origin === 'PURCHASE' ? { origin: 'PURCHASE' } : {}),
          },
        });
        hedefStackId = destStack.id;
      } else {
        // 🔴 AKLAMA KAPISI (2026-09-07 ölçümü): bu satır kökeni HİÇ
        // yazmıyordu ve şema varsayılanı `EARNED`di. Yani nakitle alınmış
        // (ilan EDİLEMEZ) bir parça Quantum Reforge'dan geçirilince YENİ
        // stack `EARNED` doğuyor ve Gold rayında SATILABİLİYORDU:
        // satın al → yükselt → sat. Köken YÜKSELTMEDE TAŞINIR.
        //
        // Kazanım izi de taşınır: yükseltmek bir kazanım DEĞİLDİR (bedeli
        // kaynak parçadır), ama kazanılmış bir parçanın izini de SİLMEZ.
        const yeni = await tx.userItem.create({
          data: {
            userId,
            itemId: targetItem.itemId,
            level: nextLevel,
            quantity: 1,
            origin: targetItem.origin,
            acquisition: targetItem.acquisition,
            sourceLabel: targetItem.sourceLabel,
          },
        });
        hedefStackId = yeni.id;
      }

      // ⚠ Kayıtlar YALNIZ gerçekten kaybolduysa yeniden kurulur: satır hayatta
      // ise `burnItem` decrement yaptı ve ekipman ZATEN doğru (oyuncunun
      // elinde hâlâ eski seviyeden bir kopya var).
      if (!hedefSatirYasiyor && tasinacakSlotlar.length > 0) {
        for (const slotKaydi of tasinacakSlotlar) {
          // `@@unique([userItemId, gameSlug])`: yükseltilmiş stack o oyunda
          // ZATEN kuşanılıysa (başka bir slotta) ikinci kayıt açılamaz —
          // o durumda birleşme gerçektir ve slot boş kalır. Sessiz kalmaz:
          // `createMany` çakışmayı atlar, sayı loglanabilir.
          await tx.userItemEquipment.createMany({
            data: [{ ...slotKaydi, userItemId: hedefStackId }],
            skipDuplicates: true,
          });
        }
      }

      return {
        success: true,
        newLevel: nextLevel,
        tier: nextTierInfo.tier,
        displayLevel: nextTierInfo.displayLevel,
        consumedMaterials: sacrificeBurnId ? [sacrificeBurnId] : [],
        costPaid: { p1xAmount: p1xCost, goldAmount: goldCost },
        message: `Quantum Forge: ${tierLabel(nextTierInfo.tier)} +${nextTierInfo.displayLevel} achieved!`,
        boostItemsUsed,
        effectiveChance,
        equalLevelBonus,
      };
    } else {
      const failInfo = getTierInfo(currentLevel);
      return {
        success: false,
        newLevel: currentLevel,
        tier: failInfo.tier,
        displayLevel: failInfo.displayLevel,
        consumedMaterials: sacrificeBurnId ? [sacrificeBurnId] : [],
        costPaid: { p1xAmount: p1xCost, goldAmount: goldCost },
        message: 'Quantum Forge: Materials burned. Item preserved.',
        boostItemsUsed,
        effectiveChance,
        equalLevelBonus,
      };
    }
  });
};

// ═════════════════════════════════════════════════════════════════════════════
// SINANMA DEFTERİ — OKUMA (THE PROVING, 2026-09-12)
// ═════════════════════════════════════════════════════════════════════════════
/**
 * Oyuncunun kendi deneme defterini okur.
 *
 * ⚠ HESAP BURADA DEĞİL: sayı iddiası `dusus-defteri.hesap.ts` içinde SAF
 *   olarak yaşıyor ve orada sınanıyor. Bu fonksiyonun tek işi satırları
 *   getirmek — bir hesap kopyası burada doğsaydı, iki kopya bir gün ayrışır
 *   ve ekran ile nöbet FARKLI sayılar söylerdi.
 *
 * ⚠ TAVAN VAR VE SÖYLENİYOR: defter en yeni `PROVING_TAVAN` satırı okur.
 *   Sessiz bir kırpma, "kaç deneme" sayısını YALAN yapardı; okuma `kirpildi`
 *   alanıyla bunu ilan eder ve ekran onu söyler.
 */
export const PROVING_TAVAN = 1000;

export const getProvingLedger = async (userId: string) => {
  const satirlar = await prisma.userReforgeAttempt.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: PROVING_TAVAN,
    select: {
      effectiveChance: true, success: true, createdAt: true,
      // SATIRIN KENDİSİ İÇİN — oyuncu bir ALT TOPLAM değil bir DEFTER ister.
      // "%25 dendi" cümlesi ancak SATIR görülünce sınanabilir.
      itemCode: true, level: true, boostItemsUsed: true, equalLevelBonus: true,
    },
  });

  const okuma = defteriOku(
    satirlar.map(r => ({
      // `Decimal` → `number`: kolon 7,4 ondalıklı, `Number` onu kayıpsız taşır
      // (en büyük değer 100,0000). Yuvarlama YOK.
      effectiveChance: Number(r.effectiveChance),
      success: r.success,
      createdAt: r.createdAt,
    })),
  );

  return {
    ...okuma,
    tavan: PROVING_TAVAN,
    kirpildi: satirlar.length === PROVING_TAVAN,
    /**
     * DEFTERİN SATIRLARI — en yeni üstte.
     *
     * ⚠ ORAN DİZE OLARAK GİDER. Kolon `Decimal(7,4)`; JSON `number`a çevirmek
     *   ondalığı KAYBETTİRMEZ ama istemcide yeniden biçimlenirken yuvarlanma
     *   riski doğar. Defterin tek işi sayıyı DEĞİŞTİRMEDEN taşımak olduğu
     *   için dize gider ve istemci onu OLDUĞU GİBİ basar
     *   ([[feedback_olcek_sessiz_yuvarlar]]).
     */
    satirlar: satirlar.map(r => ({
      tarih: r.createdAt,
      itemCode: r.itemCode,
      seviye: r.level,
      gosterilenOran: r.effectiveChance.toString(),
      parsomen: r.boostItemsUsed,
      esitSeviyeKurbani: r.equalLevelBonus,
      tuttu: r.success,
    })),
  };
};

// ═════════════════════════════════════════════════════════════════════════════
// PREVIEW
// ═════════════════════════════════════════════════════════════════════════════
export const getRefinementPreview = async (
  userId: string,
  userItemId: string,
  scenario: { boostCount?: number; equalSacrifice?: boolean } = {},
): Promise<RefinementPreview> => {
  const userItem = await prisma.userItem.findFirst({
    where: { id: userItemId, userId },
    include: { item: true },
  });
  if (!userItem) {
    throw new HttpError(404, 'User item not found', undefined, 'TARGET_ITEM_NOT_FOUND');
  }
  if (!ITEM_BLUEPRINTS[userItem.item.itemCode]) {
    throw new HttpError(
      400,
      `${userItem.item.itemCode} is not refineable`,
      undefined,
      'NOT_REFINEABLE',
    );
  }

  const currentLevel = userItem.level;
  const nextLevel = currentLevel + 1;
  const currentInfo = getTierInfo(currentLevel);
  const nextInfo = getTierInfo(nextLevel);
  const isStandard = currentInfo.tier === 'STANDARD';
  const isTransitionToParagon = currentLevel === 9;
  const minSacLevel = getMinSacrificeLevel(currentLevel);
  const minSacInfo = getTierInfo(minSacLevel);

  const baseChance = calcBaseChance(currentLevel);
  // Clamp scenario knobs to legal ranges so preview can't be coaxed into
  // showing >100 figures via crafted query params.
  const boostCount = Math.max(0, Math.min(scenario.boostCount ?? 0, MAX_BOOST_SCROLLS));
  const boostBonus = boostCount * BOOST_CHANCE_PER_SCROLL;
  const equalBonus = scenario.equalSacrifice ? EQUAL_LEVEL_BONUS : 0;
  const effectiveChance = Math.min(baseChance + equalBonus + boostBonus, 100);

  return {
    currentLevel,
    nextLevel,
    currentTier: currentInfo.tier,
    nextTier: nextInfo.tier,
    currentDisplayLevel: currentInfo.displayLevel,
    nextDisplayLevel: nextInfo.displayLevel,
    baseChance,
    p1xCost: calcP1xCost(nextLevel),
    goldCost: calcGoldCost(nextLevel),
    requiresSacrifice: true,
    copyScrollAllowed: isStandard && !isTransitionToParagon,
    refineFireRequired: currentLevel,
    minSacrificeLevel: minSacLevel,
    minSacrificeTier: minSacInfo.tier,
    equalBonus,
    boostBonus,
    effectiveChance,
    isGuaranteed: effectiveChance >= 100,
  };
};

// ═════════════════════════════════════════════════════════════════════════════
// REFINABLE INVENTORY (Plan §35 — iOS Reforge page used to fall back to
// "all user items" when this endpoint was missing; Forge then accepted
// non-refineable picks and rejected at submit. Backend is the source of
// truth for which itemCodes are refineable — ITEM_BLUEPRINTS keys.)
// ═════════════════════════════════════════════════════════════════════════════
export const getRefinableInventory = async (userId: string) => {
  const refineableCodes = Object.keys(ITEM_BLUEPRINTS);
  const items = await prisma.userItem.findMany({
    where: {
      userId,
      quantity: { gt: 0 },
      item: { itemCode: { in: refineableCodes } },
    },
    include: { item: true },
    orderBy: [{ level: 'desc' }, { itemId: 'asc' }],
  });
  return items;
};

// ═════════════════════════════════════════════════════════════════════════════
// SACRIFICE CANDIDATES — items eligible to burn for the given target.
//   Standard target: same itemId, EXACT same level.
//   Paragon/Ancient/Primal: same itemId, level == currentLevel (equal-bonus)
//                           OR level == tier-floor (minimum sacrifice).
//
// Same-stack rule (matches DECISION/ original behavior):
//   When the user owns 2+ copies of the SAME stack as the target (same
//   itemId AND same level), one of those copies can be burned as sacrifice
//   while the other remains the target being forged. Without this rule,
//   a player with `Ancient +0 Keyboard ×2` would see "No sacrifice
//   candidates" because the only matching stack IS the target — clearly
//   broken UX. Original game allowed `materialStack || targetItem` fallback.
// ═════════════════════════════════════════════════════════════════════════════
export const getSacrificeCandidates = async (
  userId: string,
  targetUserItemId: string,
) => {
  const target = await prisma.userItem.findFirst({
    where: { id: targetUserItemId, userId },
    include: { item: true },
  });
  if (!target) {
    throw new HttpError(404, 'Target item not found', undefined, 'TARGET_ITEM_NOT_FOUND');
  }

  const currentLevel = target.level;
  const tier = getTier(currentLevel);
  const minSacLevel = getMinSacrificeLevel(currentLevel);

  const acceptableLevels: number[] = [currentLevel];
  if (tier !== 'STANDARD' && minSacLevel !== currentLevel) {
    acceptableLevels.push(minSacLevel);
  }

  const candidates = await prisma.userItem.findMany({
    where: {
      userId,
      itemId: target.itemId,
      quantity: { gt: 0 },
      level: { in: acceptableLevels },
    },
    include: { item: true },
    orderBy: { level: 'desc' },
  });
  // Same-stack only valid when quantity >= 2 (one to burn, one to forge).
  // Other stacks always valid.
  const uygun = candidates.filter(c => c.id !== targetUserItemId || c.quantity >= 2);

  // ═══ ÜZERİNDEKİNİ TEKLİF ETME (2026-08-18, [203] veri yarısı) ═══
  // Liste ekipman durumuna HİÇ bakmıyordu: oyuncuya kuşandığı item feda
  // adayı olarak sunuluyor, seçerse cascade slotunu sessizce boşaltıyordu.
  // `refineItem` de aynı turda bunu 400 ile reddediyor; burası o reddi
  // OYUNCUYA HİÇ GÖSTERMEMEK için — ölü seçenek sunmak alert sözleşmesinin
  // ihlalidir (bir kontrol basılabiliyorsa bir işe yaramalıdır).
  //
  // Yalnız **silinecek** olan (quantity === 1) elenir; quantity >= 2 stack
  // yalnız decrement alır, ekipman bozulmaz → listede KALIR.
  const silinecekler = uygun.filter(c => c.quantity === 1).map(c => c.id);
  if (silinecekler.length === 0) return uygun;

  const kusanililar = await prisma.userItemEquipment.findMany({
    where: { userId, userItemId: { in: silinecekler } },
    select: { userItemId: true },
  });
  const kusaniliSet = new Set(kusanililar.map(k => k.userItemId));
  return uygun.filter(c => !kusaniliSet.has(c.id));
};

// ═════════════════════════════════════════════════════════════════════════════
// SCROLL INVENTORY — copy + boost scroll counts for the user. Used by the
// iOS Reforge page so the +/- boost stepper can be clamped to actual stock
// and the Copy Scroll toggle can show the remaining count.
// ═════════════════════════════════════════════════════════════════════════════
export const getScrollInventory = async (userId: string) => {
  const copyDef = await prisma.item.findUnique({ where: { itemCode: COPY_SCROLL_ITEM_CODE } });
  const boostDef = await prisma.item.findUnique({ where: { itemCode: BOOST_SCROLL_ITEM_CODE } });

  const copyItem = copyDef
    ? await prisma.userItem.findFirst({ where: { userId, itemId: copyDef.id, level: 0 } })
    : null;
  const boostItem = boostDef
    ? await prisma.userItem.findFirst({ where: { userId, itemId: boostDef.id, level: 0 } })
    : null;

  return {
    copyScrolls: copyItem?.quantity ?? 0,
    boostScrolls: boostItem?.quantity ?? 0,
  };
};

// ═════════════════════════════════════════════════════════════════════════════
// REFINE MASTER CHECK — does the user have a RefineMaster at high enough
// level to refine the given target? Backend-side gate (§35 + refineItem
// step 2) is what actually enforces this; the endpoint exists so the iOS
// Forge button can disable + show "RefineMaster +N required" pre-submit.
// ═════════════════════════════════════════════════════════════════════════════
export const checkRefineMaster = async (userId: string, targetUserItemId: string) => {
  const target = await prisma.userItem.findFirst({
    where: { id: targetUserItemId, userId },
    include: { item: true },
  });
  if (!target) {
    throw new HttpError(404, 'Target item not found', undefined, 'TARGET_ITEM_NOT_FOUND');
  }

  // RefineMaster is exempt from its own gate (refineItem step 2).
  if (target.item.itemCode === REFINE_FIRE_ITEM_CODE) {
    return {
      hasRefineMaster: true,
      refineMasterLevel: target.level,
      requiredLevel: 0,
      sufficient: true,
    };
  }

  const requiredLevel = target.level;
  const refineMasterItem = await prisma.userItem.findFirst({
    where: { userId, item: { itemCode: REFINE_FIRE_ITEM_CODE } },
    orderBy: { level: 'desc' },
  });

  // REFORGE TRIAL — pre-submit ucu da aynı override'dan beslenir: iOS Forge
  // butonu trial aktifken otomatik doğru görünür (ek istemci mantığı yok).
  const reforgeTrial = await getActiveReforgeTrial(userId);
  const effectiveLevel = Math.max(refineMasterItem?.level ?? -1, reforgeTrial?.tierLevel ?? -1);

  return {
    hasRefineMaster: refineMasterItem !== null || reforgeTrial !== null,
    refineMasterLevel: Math.max(refineMasterItem?.level ?? 0, reforgeTrial?.tierLevel ?? 0),
    requiredLevel,
    sufficient: effectiveLevel >= requiredLevel,
    // Additive alan — trial'ın gate'i taşıdığı an (iOS amber "TRIAL" işareti için).
    trialApplied:
      reforgeTrial !== null &&
      (refineMasterItem?.level ?? -1) < requiredLevel &&
      reforgeTrial.tierLevel >= requiredLevel,
  };
};

// ═════════════════════════════════════════════════════════════════════════════
// BLUEPRINTS
// ═════════════════════════════════════════════════════════════════════════════
export const getRefinementBlueprints = () => ITEM_BLUEPRINTS;
