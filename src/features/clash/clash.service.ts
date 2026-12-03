/**
 * CLASH — MAÇ SERVİSİ (M4, 2026-08-27)
 *
 * Motor (`clash.engine.ts`) saf ve kararı o verir. Bu dosya yalnız
 * **kalıcılık + yetki + yarış** işini yapar.
 *
 * ═══ 🔴 EN AĞIR GÜVENLİK ÖZELLİĞİ: BİLGİ SIZINTISI ══════════════════════
 * Eş zamanlı açılışlı bir oyunda, rakibin **teslim edilmiş ama açılmamış**
 * hamlesini görebilmek oyunu tamamen bitirir — ve bunu hiçbir kural ihlali
 * gibi göstermez, çünkü veri "zaten senin maçın". Bu yüzden `getClashView`
 * rakibin AÇILMAMIŞ turunu **sorgudan** çıkarır, istemciye gönderip
 * "gösterme" demez ([[feedback_var_olmak_anlamli_degil]]: veri cihaza
 * ulaştıysa gizlenmiş değildir).
 *
 * ═══ SUNUCU OTORİTER ════════════════════════════════════════════════════
 * İstemciden gelen tek şey NİYETTİR (hangi kart, hangi alan). Kazananı,
 * gücü, bahsi, sıralamayı sunucu hesaplar. Legacy `completeFightArena`
 * kazananı istemciden alıyordu; denetim onu CRITICAL işaretledi.
 *
 * ═══ ÇEKİLMENİN ANLAMI ══════════════════════════════════════════════════
 * Çekilen oyuncu **çekildiği andaki** bahsi öder, sonraki katlamayı DEĞİL.
 * Bu olmasaydı çekilmek bir seçenek değil yalnız bir kayıp olurdu ve modun
 * kalbi olan karar (*devam mı, çekil mi*) hiç doğmazdı.
 */
import { clashDurt, clashDurtIkisi } from './clash.socket';
import prisma from '../../core/config/db';
import { HttpError } from '../../core/types/error';
import { isBlockedEitherWay } from '../chat/chat.service';
import { evaluateFlagsForUser } from '../configuration/feature-flag.service';
import logger from '../../core/config/logger';
import {
  CLASH_TUR_SAYISI,
  CLASH_AZAMI_KATLAMA,
  bahis,
  eldekiler,
  eldeKalanlar,
  hamleleriDogrula,
  kartBul,
  macıCoz,
  CLASH_HAVUZ,
  CLASH_BASLANGIC_PUANI,
  alanEtkileri,
  alanAcikMi,
  CLASH_ALANLAR,
  type ClashAlanEtkisi,
  type ClashHamle,
  type ClashOynanmis,
} from './clash.engine';

export const CLASH_FLAG = 'CLASH_ENABLED';

/**
 * Bayrak kapısı — bu deponun kuralı: **açılmamış sistem yüzey olamaz**.
 *
 * ⚠ Uçlar mount edilse de bayraksız kullanılamaz. Kapalıyken **404** döner,
 * 403 değil: 403 *"var ama yetkin yok"* der ve olmayan bir sistemin
 * varlığını ifşa eder. Emsal `fightarena.service § requireEnabled`.
 *
 * ⚠ Satır YOKSA da kapalıdır (`?.enabled` falsy) — varsayılan REDDETMEK.
 */
async function bayrakAcikOlmali(userId: string): Promise<void> {
  const flags = await evaluateFlagsForUser(userId);
  if (!flags[CLASH_FLAG]?.enabled) {
    throw new HttpError(404, 'Clash not available', undefined, 'CLASH_DISABLED');
  }
}

/** Oyuncunun maçtaki etiketi — motor A/B ile konuşur. */
type Etiket = 'A' | 'B';

type ClashSatir = {
  id: string;
  playerAId: string;
  playerBId: string;
  status: string;
  seed: string;
  turn: number;
  raises: number;
  aRaised: boolean;
  bRaised: boolean;
  aSubmitted: number;
  bSubmitted: number;
  aRetreatedAt: Date | null;
  bRetreatedAt: Date | null;
  winnerId: string | null;
  stakeAwarded: number | null;
};

function etiketBul(c: { playerAId: string; playerBId: string }, userId: string): Etiket {
  if (c.playerAId === userId) return 'A';
  if (c.playerBId === userId) return 'B';
  throw new HttpError(403, 'Not a player in this clash', undefined, 'CLASH_NOT_PLAYER');
}

async function macGetir(clashId: string): Promise<ClashSatir> {
  const c = await prisma.clash.findUnique({ where: { id: clashId } });
  if (!c) throw new HttpError(404, 'Clash not found', undefined, 'CLASH_NOT_FOUND');
  return c as ClashSatir;
}

function aktifOlmali(c: ClashSatir): void {
  if (c.status !== 'ACTIVE') {
    throw new HttpError(400, `Clash is ${c.status}`, undefined, 'CLASH_NOT_ACTIVE');
  }
}

/* ═══════════════════════════════════════════════════════════════════════
 * MAÇ KURULUMU
 * ═══════════════════════════════════════════════════════════════════════ */

/**
 * Meydan oku.
 *
 * ⚠ ARKADAŞLIK ŞARTI YOK — ve bu kasıtlı. Hediye/takas **değer aktarır**, o
 * yüzden arkadaşlık sürtünmesi orada bir korumadır. Clash değer aktarmaz;
 * rekabetçi bir modu arkadaş listesine hapsetmek onu rekabetçi olmaktan
 * çıkarır. Engelleme kapısı YİNE DE geçerli: engelleme bir KORUMADIR ve
 * meydan okuma onu delen bir temas kanalı olamaz.
 */
export async function createClash(input: {
  challengerId: string;
  opponentId: string;
  /** Tohum DIŞARIDAN verilir — servis saf kalır, test deterministik olur. */
  seed: string;
}): Promise<{ id: string; status: string }> {
  const { challengerId, opponentId, seed } = input;
  await bayrakAcikOlmali(challengerId);
  if (challengerId === opponentId) {
    throw new HttpError(400, 'Cannot clash with yourself', undefined, 'CLASH_SELF');
  }
  if (!seed) throw new HttpError(400, 'seed is required', undefined, 'CLASH_NO_SEED');
  if (await isBlockedEitherWay(challengerId, opponentId)) {
    throw new HttpError(403, 'Cannot clash with this user', undefined, 'CLASH_BLOCKED');
  }
  const c = await prisma.clash.create({
    data: { playerAId: challengerId, playerBId: opponentId, seed },
    select: { id: true, status: true },
  });
  logger.info('clash.created', { clashId: c.id, challengerId, opponentId });
  return c;
}

/** Daveti kabul et — yalnız davet edilen. */
export async function acceptClash(input: {
  clashId: string;
  userId: string;
}): Promise<{ status: string }> {
  await bayrakAcikOlmali(input.userId);
  const c = await macGetir(input.clashId);
  if (c.status !== 'PENDING') {
    throw new HttpError(400, `Clash is ${c.status}`, undefined, 'CLASH_NOT_PENDING');
  }
  // ⚠ Yalnız DAVET EDİLEN kabul edebilir. Meydan okuyan kendi davetini kabul
  // edebilseydi tek başına bir maç başlatır ve rakibi olmayan bir maçtan
  // sıralama puanı kazanırdı.
  if (c.playerBId !== input.userId) {
    throw new HttpError(403, 'Only the challenged player can accept', undefined, 'CLASH_NOT_INVITEE');
  }
  await prisma.clash.update({ where: { id: c.id }, data: { status: 'ACTIVE' } });
  return { status: 'ACTIVE' };
}

/* ═══════════════════════════════════════════════════════════════════════
 * TUR
 * ═══════════════════════════════════════════════════════════════════════ */

async function oyuncununOynadiklari(clashId: string, userId: string): Promise<ClashOynanmis[]> {
  const satirlar = await prisma.clashPlay.findMany({
    where: { clashId, userId },
    select: { turn: true, cardKey: true, slot: true },
    orderBy: { turn: 'asc' },
  });
  return satirlar;
}

/**
 * Turunu teslim et. İki taraf da teslim edince tur AÇILIR ve ilerler.
 *
 * 🔴 TESLİM İDEMPOTENT DEĞİL, TEK SEFERLİK: aynı tur ikinci kez teslim
 * edilemez. Aksi hâlde oyuncu turunu teslim eder, rakip teslim edince açılan
 * bilgiyi görür ve **kendi hamlesini değiştirirdi** — eş zamanlı açılışın
 * tamamı çöker.
 */
export async function submitTurn(input: {
  clashId: string;
  userId: string;
  moves: ClashHamle[];
}): Promise<{ turn: number; revealed: boolean; status: string }> {
  await bayrakAcikOlmali(input.userId);
  const c = await macGetir(input.clashId);
  aktifOlmali(c);
  const etiket = etiketBul(c, input.userId);

  // ⚠ BURADA OKUMA-TABANLI BİR "zaten teslim edildi" KONTROLÜ YOK — ve bu
  // bilinçli. İlk yazımda vardı; mutasyon onu söktüğünde süit YEŞİL kaldı,
  // çünkü aşağıdaki ATOMİK sahiplenme aynı kuralı zaten tutuyordu. Yani kural
  // iki yerde yazılıydı ve biri ölçülemiyordu — bir gün ayrışacak iki kopya
  // ([[feedback_muhur_kapsami_tiptir]]). Tek kural, tek yer: aşağıdaki
  // `updateMany`. O da tek doğru yer, çünkü okuma ile yazma arasındaki
  // pencerede durum değişebilir; yalnız koşullu yazma otoriterdir.
  const oncekiler = await oyuncununOynadiklari(c.id, input.userId);
  const elde = eldekiler(c.seed, etiket, c.turn);

  // 🔴 KARAR MOTORUN — servis yalnız girdi hazırlar. Kural iki yerde iki kez
  // yazılırsa bir gün ayrışır ([[feedback_muhur_kapsami_tiptir]]).
  const dogrulama = hamleleriDogrula({ tur: c.turn, hamleler: input.moves, elde, oncekiler });
  if (!dogrulama.ok) {
    throw new HttpError(400, dogrulama.mesaj, undefined, dogrulama.kod);
  }

  const acildi = await prisma.$transaction(async tx => {
    // 🔴 ATOMİK SAHİPLENME: `updateMany` + teslim koşulu. `findUnique` + `if`
    // ile yazılsaydı iki eşzamanlı teslim de kapıyı geçerdi
    // ([[feedback_koruma_zamanlamaya_birakilmaz]]).
    const alan = etiket === 'A' ? 'aSubmitted' : 'bSubmitted';
    const sahiplen = await tx.clash.updateMany({
      where: { id: c.id, status: 'ACTIVE', turn: c.turn, [alan]: { lt: c.turn } },
      data: { [alan]: c.turn },
    });
    if (sahiplen.count === 0) {
      throw new HttpError(409, 'Turn already submitted', undefined, 'CLASH_TURN_RACE');
    }

    if (input.moves.length) {
      await tx.clashPlay.createMany({
        data: input.moves.map(m => {
          const kart = kartBul(m.cardKey)!;
          return {
            clashId: c.id,
            userId: input.userId,
            turn: c.turn,
            cardKey: kart.key,
            slot: m.slot,
            // ⚠ Değerler ŞİMDİ dondurulur: havuz dengelenirse eski maç değişmez.
            cost: kart.cost,
            power: kart.power,
          };
        }),
      });
    }

    const guncel = (await tx.clash.findUniqueOrThrow({ where: { id: c.id } })) as ClashSatir;
    if (guncel.aSubmitted < guncel.turn || guncel.bSubmitted < guncel.turn) {
      return false; // rakip henüz teslim etmedi — tur açılmaz
    }
    // İkisi de teslim etti ⇒ tur açılır ve ilerler.
    if (guncel.turn >= CLASH_TUR_SAYISI) {
      await macıKapatTx(tx, guncel, null);
    } else {
      await tx.clash.update({ where: { id: c.id }, data: { turn: guncel.turn + 1 } });
    }
    return true;
  });

  const sonrasi = await macGetir(c.id);

  // 🔴 YAYIN TRANSACTION'IN **DIŞINDA** ve bu kasıtlı: içeriden yayınlasaydım
  // geri alınan (rollback) bir turu haber vermiş olurdum — olmayan bir gerçek.
  // Buradaki `sonrasi` zaten COMMIT SONRASI okunmuş durumdur.
  if (acildi) {
    clashDurtIkisi(c.playerAId, c.playerBId, {
      clashId: c.id,
      reason: sonrasi.status === 'COMPLETED' ? 'completed' : 'turnRevealed',
      turn: sonrasi.turn,
      status: sonrasi.status,
    });
  } else {
    // ⚠ YALNIZ RAKİBE. Kendi teslimini haber vermek gürültüdür — istemci onu
    // zaten HTTP cevabından biliyor.
    const rakip = c.playerAId === input.userId ? c.playerBId : c.playerAId;
    clashDurt({
      userId: rakip,
      clashId: c.id,
      reason: 'opponentSubmitted',
      turn: sonrasi.turn,
      status: sonrasi.status,
    });
  }

  return { turn: sonrasi.turn, revealed: acildi, status: sonrasi.status };
}

/* ═══════════════════════════════════════════════════════════════════════
 * BAHİS
 * ═══════════════════════════════════════════════════════════════════════ */

/**
 * Bahsi yükselt. Her oyuncu **BİR kez** yükseltebilir ⇒ tavan 4.
 *
 * ⚠ Tavan olmasaydı bir maç, oyuncunun sıralamasının tamamını yakabilirdi.
 * Acı HAK EDİLMİŞ olmalı, yıkıcı değil.
 */
export async function raiseStake(input: {
  clashId: string;
  userId: string;
}): Promise<{ raises: number; stake: number }> {
  await bayrakAcikOlmali(input.userId);
  const c = await macGetir(input.clashId);
  aktifOlmali(c);
  const etiket = etiketBul(c, input.userId);
  if (etiket === 'A' ? c.aRaised : c.bRaised) {
    throw new HttpError(400, 'Already raised', undefined, 'CLASH_ALREADY_RAISED');
  }
  if (c.raises >= CLASH_AZAMI_KATLAMA) {
    throw new HttpError(400, 'Stake is at maximum', undefined, 'CLASH_STAKE_MAX');
  }

  const sonuc = await prisma.$transaction(async tx => {
    const alan = etiket === 'A' ? 'aRaised' : 'bRaised';
    const sahiplen = await tx.clash.updateMany({
      where: { id: c.id, status: 'ACTIVE', [alan]: false, raises: { lt: CLASH_AZAMI_KATLAMA } },
      data: { [alan]: true, raises: { increment: 1 } },
    });
    if (sahiplen.count === 0) {
      throw new HttpError(409, 'Raise already applied', undefined, 'CLASH_RAISE_RACE');
    }
    return (await tx.clash.findUniqueOrThrow({ where: { id: c.id } })) as ClashSatir;
  });

  logger.info('clash.raised', { clashId: c.id, userId: input.userId, raises: sonuc.raises });
  // Bahis rakibin KARARINI değiştirir (çekilme bedeli yükseldi) — görmesi şart.
  clashDurt({
    userId: c.playerAId === input.userId ? c.playerBId : c.playerAId,
    clashId: c.id,
    reason: 'raised',
    turn: sonuc.turn,
    status: sonuc.status,
  });
  return { raises: sonuc.raises, stake: bahis(sonuc.raises) };
}

/**
 * Çekil — maç biter, çekilen **şu ANKİ** bahsi kaybeder.
 *
 * 🔴 Bahis çekilme ANINDA dondurulur. Rakibin sonradan yükseltmesi çekileni
 * bağlamaz; bağlasaydı çekilmek bir kaçış yolu olmaz, bir tuzak olurdu.
 */
export async function retreat(input: {
  clashId: string;
  userId: string;
}): Promise<{ status: string; lost: number }> {
  await bayrakAcikOlmali(input.userId);
  const c = await macGetir(input.clashId);
  aktifOlmali(c);
  const etiket = etiketBul(c, input.userId);
  const rakipId = etiket === 'A' ? c.playerBId : c.playerAId;

  const stake = bahis(c.raises);
  await prisma.$transaction(async tx => {
    const sahiplen = await tx.clash.updateMany({
      where: { id: c.id, status: 'ACTIVE' },
      data: {
        [etiket === 'A' ? 'aRetreatedAt' : 'bRetreatedAt']: new Date(),
      },
    });
    if (sahiplen.count === 0) {
      throw new HttpError(409, 'Clash already settled', undefined, 'CLASH_RACE');
    }
    const guncel = (await tx.clash.findUniqueOrThrow({ where: { id: c.id } })) as ClashSatir;
    await macıKapatTx(tx, guncel, { kazananId: rakipId, stake, cekilme: true });
  });

  logger.info('clash.retreat', { clashId: c.id, userId: input.userId, lost: stake });
  // ⚠ İKİSİNE BİRDEN: kazanan tarafın maçı BİTTİĞİNİ öğrenmesi, kaybedenin
  // öğrenmesinden daha kritik — o taraf hiçbir eylem yapmadan sonuç aldı ve
  // haber gitmezse ekranda süresiz "sıra rakipte" bekler.
  clashDurtIkisi(c.playerAId, c.playerBId, {
    clashId: c.id,
    reason: 'completed',
    turn: c.turn,
    status: 'COMPLETED',
  });
  return { status: 'COMPLETED', lost: stake };
}

/* ═══════════════════════════════════════════════════════════════════════
 * KAPANIŞ + SIRALAMA
 * ═══════════════════════════════════════════════════════════════════════ */

/** Sayaç sütunları — SQL'e giden tek serbest ad; kapalı kümeden seçilir. */
const SAYAC_ALANLARI = ['wins', 'losses', 'draws', 'retreats'] as const;
type SayacAlani = (typeof SAYAC_ALANLARI)[number];

/**
 * Sıralamayı yaz — TEK ATOMİK İFADE.
 *
 * 🔴 İLK YAZIMIM OKU-DEĞİŞTİR-YAZ İDİ VE KAYBEDEN GÜNCELLEME ÜRETİYORDU.
 * `findUnique` → hesapla → `upsert(points: mutlak)`. Aynı oyuncunun iki maçı
 * yakın anda kapanırsa ikisi de aynı `points`i okur ve ikincisi birincinin
 * kazancını **siler**. `$transaction` bunu ENGELLEMEZ: PostgreSQL varsayılanı
 * READ COMMITTED ve kayıp-güncelleme o seviyede serbesttir.
 * Ve kayıp sessizdir — kimse hata almaz ([[feedback_koruma_zamanlamaya_birakilmaz]]).
 *
 * ⇒ Artırma ve 0 tabanı **tek `UPDATE` ifadesinde**, satır kilidi altında:
 * `GREATEST(0, points + delta)`. Okuma yok, yarış yok.
 *
 * 🔴 TABAN 0: sıralama sıfırın ALTINA inmez. İnseydi kaybeden oyuncu geri
 * dönemeyeceği bir çukura düşerdi — TME'nin "0'a düşmek yok" kardeşi.
 */
/**
 * Bir oyuncunun sıralama satırını GARANTİ ET — yoksa başlangıç payıyla doğur.
 *
 * ⚠ `ON CONFLICT DO NOTHING`: satır varsa DOKUNULMAZ. `upsert` ile yazsaydım
 * mevcut puanı başlangıca geri döndürürdüm — sessiz bir sıfırlama.
 */
async function sıraSatiriniGarantiEt(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  userId: string,
): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT INTO "ClashRank" ("userId", "points", "updatedAt")
     VALUES ($1, $2::int, NOW())
     ON CONFLICT ("userId") DO NOTHING`,
    userId,
    CLASH_BASLANGIC_PUANI,
  );
}

/** Sayaç sütununu bir artır (puana DOKUNMAZ). */
async function sayacArtir(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  userId: string,
  alan: SayacAlani,
): Promise<void> {
  // ⚠ Sütun adı parametreleştirilemez; bu yüzden KAPALI KÜMEDEN doğrulanır.
  // Doğrulama olmadan bir gün bir çağrı yeri dışarıdan ad taşırsa SQL
  // enjeksiyonu doğardı — bugün öyle bir çağrı yok, ama kapı bugünden duruyor.
  if (!SAYAC_ALANLARI.includes(alan)) {
    throw new HttpError(500, 'Invalid rank counter', undefined, 'CLASH_BAD_COUNTER');
  }
  await tx.$executeRawUnsafe(
    `UPDATE "ClashRank"
        SET "${alan}" = "ClashRank"."${alan}" + 1, "updatedAt" = NOW()
      WHERE "userId" = $1`,
    userId,
  );
}

/**
 * 🔴 SIRALAMA TRANSFERİ — **puan YARATILAMAZ.**
 *
 * İlk yazımım kazanana koşulsuz `+bahis` veriyor, kaybedenden
 * `GREATEST(0, puan - bahis)` düşüyordu. Yani kaybedenin VERDİĞİ, kazananın
 * ALDIĞINDAN az olabiliyordu ve fark YOKTAN doğuyordu. Herkes 0 puanla
 * başladığı için bu bir kenar durum değil KURAL'dı: merdivendeki her puan
 * böyle üretilirdi ([[feedback_olcek_sessiz_yuvarlar]] — asimetrik bir taban,
 * asimetrik bir yuvarlama gibi, para yaratır).
 *
 * ⚠ VE ÖLÇÜLEBİLİR BİR MUSLUKTU: sıfır puanlı bir hesabı tekrar tekrar yenmek
 * merdiveni SINIRSIZ şişirir; misafir girişi canlı olduğu için kurbanlık
 * hesabın maliyeti sıfır. `mine` musluğunun kardeşi — orada P1X basılıyordu,
 * burada oyunun kendi tezi basılırdı: *"sıralama satın alınamaz"*.
 *
 * 🔒 KİLİT, OKU-DEĞİŞTİR-YAZ DEĞİL: kaybedenin satırı `FOR UPDATE` ile
 * KİLİTLENİR. PostgreSQL varsayılanı READ COMMITTED ve orada kayıp-güncelleme
 * serbesttir — aynı oyuncunun iki maçı yakın anda kapanırsa ikisi de aynı
 * puanı okur ve ikincisi birincinin transferini SİLER
 * ([[feedback_koruma_zamanlamaya_birakilmaz]]).
 */
async function sıralamaTransferi(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  kazananId: string,
  kaybedenId: string,
  bahisMiktari: number,
  kaybedenAlani: SayacAlani,
): Promise<number> {
  await sıraSatiriniGarantiEt(tx, kazananId);
  await sıraSatiriniGarantiEt(tx, kaybedenId);

  const kilitli = await tx.$queryRawUnsafe<{ points: number }[]>(
    `SELECT "points" FROM "ClashRank" WHERE "userId" = $1 FOR UPDATE`,
    kaybedenId,
  );
  const kaybedenPuani = kilitli[0]?.points ?? 0;

  // 🔴 TRANSFER EDİLEN MİKTAR: kaybedenin GERÇEKTEN verebildiği kadar.
  const transfer = Math.max(0, Math.min(bahisMiktari, kaybedenPuani));

  await tx.$executeRawUnsafe(
    `UPDATE "ClashRank"
        SET "points" = "ClashRank"."points" - $2::int, "updatedAt" = NOW()
      WHERE "userId" = $1`,
    kaybedenId,
    transfer,
  );
  await tx.$executeRawUnsafe(
    `UPDATE "ClashRank"
        SET "points" = "ClashRank"."points" + $2::int, "updatedAt" = NOW()
      WHERE "userId" = $1`,
    kazananId,
    transfer,
  );

  await sayacArtir(tx, kazananId, 'wins');
  await sayacArtir(tx, kaybedenId, kaybedenAlani);
  return transfer;
}

/**
 * Maçı kapat ve sıralamayı yaz.
 *
 * @param zorla `null` ise sonuç MOTORDAN hesaplanır (6. tur sonu);
 *              doluysa çekilme sonucudur.
 */
async function macıKapatTx(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  c: ClashSatir,
  zorla: { kazananId: string; stake: number; cekilme: boolean } | null,
): Promise<void> {
  let kazananId: string | null;
  let kaybedenId: string | null;
  let stake: number;
  let berabere = false;

  if (zorla) {
    kazananId = zorla.kazananId;
    kaybedenId = kazananId === c.playerAId ? c.playerBId : c.playerAId;
    stake = zorla.stake;
  } else {
    // 🔴 SONUÇ MOTORDAN. İstemci hiçbir sonuç bildirmez.
    const satirlar = await tx.clashPlay.findMany({
      where: { clashId: c.id },
      select: { userId: true, turn: true, cardKey: true, slot: true },
    });
    const a = satirlar.filter(s => s.userId === c.playerAId);
    const b = satirlar.filter(s => s.userId === c.playerBId);
    // 🔴 ETKİLER TOHUMDAN — istemci hiçbir alan bildirmez, sunucu türetir.
    const sonuc = macıCoz(a, b, macinAlanlari(c));
    stake = bahis(c.raises);
    if (sonuc.kazanan === 'A') {
      kazananId = c.playerAId;
      kaybedenId = c.playerBId;
    } else if (sonuc.kazanan === 'B') {
      kazananId = c.playerBId;
      kaybedenId = c.playerAId;
    } else {
      kazananId = null;
      kaybedenId = null;
      berabere = true;
    }
  }

  // 🔴 ATOMİK KAPANIŞ SAHİPLENMESİ — koşulsuz `update` İDİ ve ÇİFT ÖDÜL
  // üretiyordu. İki oyuncu aynı anda son turu teslim ederse ikisi de
  // "her ikisi de teslim etti" görür ve ikisi de kapanışı çağırır; koşulsuz
  // yazımda sıralama İKİ KEZ işlenirdi. Aynı şey iki eşzamanlı çekilmede de
  // olurdu. `updateMany` + `status: 'ACTIVE'` koşulu, kapanışı TEK bir
  // koşucuya verir ([[feedback_koruma_zamanlamaya_birakilmaz]]).
  const sahiplen = await tx.clash.updateMany({
    where: { id: c.id, status: 'ACTIVE' },
    data: {
      status: 'COMPLETED',
      winnerId: kazananId,
      stakeAwarded: berabere ? 0 : stake,
      completedAt: new Date(),
    },
  });
  // Kaybeden koşucu SESSİZCE döner: maç zaten kapandı, hata değil.
  if (sahiplen.count === 0) return;

  if (berabere) {
    // ⚠ Berabere sıralamaya DOKUNMAZ. Bir tarafa vermek bahsi haksız kılardı.
    // Ama satır DOĞAR ve sayaç artar: oynanmış bir maç merdivende görünmeli.
    await sıraSatiriniGarantiEt(tx, c.playerAId);
    await sıraSatiriniGarantiEt(tx, c.playerBId);
    await sayacArtir(tx, c.playerAId, 'draws');
    await sayacArtir(tx, c.playerBId, 'draws');
    return;
  }

  await sıralamaTransferi(
    tx,
    kazananId as string,
    kaybedenId as string,
    stake,
    zorla?.cekilme ? 'retreats' : 'losses',
  );
}

/* ═══════════════════════════════════════════════════════════════════════
 * OKUMA — 🔴 BİLGİ SIZINTISININ KAPANDIĞI YER
 * ═══════════════════════════════════════════════════════════════════════ */

export type ClashGorunum = {
  id: string;
  status: string;
  turn: number;
  stake: number;
  youAre: Etiket;
  yourHand: string[];
  yourPlays: ClashOynanmis[];
  /** ⚠ YALNIZ AÇILMIŞ turlar. Açılmamış tur SORGUDAN çıkarılır. */
  opponentPlays: ClashOynanmis[];
  /**
   * Üç alan ve etkileri. ⚠ **AÇILMAMIŞ ALANIN ETKİSİ `null`** — kartlarla
   * aynı sızıntı yasası: henüz oynanamayan bir alanın kuralını görmek,
   * oyuncuya oynanacak turu ÖNCEDEN planlatır ve "taahhüt et, sonra öğren"
   * gerilimini bitirir.
   */
  fields: { slot: number; pair: string; effect: ClashAlanEtkisi | null }[];
  youSubmitted: boolean;
  opponentSubmitted: boolean;
  canRaise: boolean;
  /**
   * Kendi sıralama puanın — ve BURADA OLMASININ SEBEBİ BİR DÜRÜSTLÜK AÇIĞI.
   *
   * Transfer artık `min(bahis, kaybedenin puanı)`. Ekran *"çekilmek N RP'ye
   * mal olur"* diyordu ve N bahisti — puanı N'den az olan oyuncu için bu bir
   * TUTULMAYAN VAAT: söylenenden azı alınırdı. Gerçek bedeli hesaplamak için
   * ekranın kendi puanını bilmesi gerekir.
   *
   * ⚠ YALNIZ KENDİ PUANIN: rakibin puanı sızıntıdır — kaç puanı olduğunu
   * bilmek, çekilmesinin ona neye mal olacağını ve dolayısıyla ne kadar
   * baskı altında olduğunu okumaktır.
   */
  yourRankPoints: number;
  /** Şu an çekilirsen GERÇEKTEN kaybedeceğin miktar (`min(bahis, puanın)`). */
  yourRetreatCost: number;
  winnerId: string | null;
  stakeAwarded: number | null;
};

/**
 * Bir maçın alan etkileri — **TEK KAYNAK**.
 *
 * 🔴 BİR MUTASYON BUNU DOĞURDU. `alanEtkileri(c.seed)` İKİ yerden çağrılıyordu:
 * çözümlemeden ve görünümden. Yalnız çözümlemeyi başka bir tohuma çeviren
 * mutasyon YEŞİL kaldı — çünkü hiçbir test *"gösterilen tahta ile yargılayan
 * tahta AYNI mı"* diye sormuyordu. Ve bu, mümkün olan en sahtekâr kusurdur:
 * oyuncu bir tahta görür, başka bir tahtayla yargılanır.
 *
 * Kusur testte değil TASARIMDAYDI — kural iki yere yazılıydı
 * ([[feedback_muhur_kapsami_tiptir]]). İki kopya kaldırıldı; artık iki yol da
 * BURADAN geçiyor, yani bir mutasyon ikisini birden kırar.
 */
function macinAlanlari(c: { seed: string }) {
  return alanEtkileri(c.seed);
}

export async function getClashView(input: {
  clashId: string;
  userId: string;
}): Promise<ClashGorunum> {
  await bayrakAcikOlmali(input.userId);
  const c = await macGetir(input.clashId);
  const etiket = etiketBul(c, input.userId);
  const rakipId = etiket === 'A' ? c.playerBId : c.playerAId;
  const benTeslim = (etiket === 'A' ? c.aSubmitted : c.bSubmitted) >= c.turn;
  const rakipTeslim = (etiket === 'A' ? c.bSubmitted : c.aSubmitted) >= c.turn;

  /**
   * 🔴 AÇILMIŞ TUR SINIRI — bu satır bu dosyanın en önemli satırı.
   *
   * Maç sürerken rakibin YALNIZ tamamlanmış turları görünür. `c.turn` hâlâ
   * açılmamış tur olduğu için sınır `c.turn - 1`. Maç bittiğinde her şey
   * açılır (`COMPLETED`).
   *
   * ⚠ Filtre SORGUDA. İstemcide yapılsaydı veri cihaza ULAŞIRDI ve gizlilik
   * yalnız bir çizim kararı olurdu — `chat.service.listMessages`'ta aynı
   * karar aynı gerekçeyle verildi.
   */
  const acikTurSiniri = c.status === 'COMPLETED' ? CLASH_TUR_SAYISI : c.turn - 1;

  const [benimkiler, rakipinkiler] = await Promise.all([
    prisma.clashPlay.findMany({
      where: { clashId: c.id, userId: input.userId },
      select: { turn: true, cardKey: true, slot: true },
      orderBy: { turn: 'asc' },
    }),
    prisma.clashPlay.findMany({
      where: { clashId: c.id, userId: rakipId, turn: { lte: acikTurSiniri } },
      select: { turn: true, cardKey: true, slot: true },
      orderBy: { turn: 'asc' },
    }),
  ]);

  const etkiHavuzu = macinAlanlari(c);
  // ⚠ Satır henüz doğmamış olabilir (ilk maç): o hâlde başlangıç payı geçerli.
  const kendiSira = await prisma.clashRank.findUnique({
    where: { userId: input.userId },
    select: { points: true },
  });
  const kendiPuanim = kendiSira?.points ?? CLASH_BASLANGIC_PUANI;

  return {
    id: c.id,
    status: c.status,
    turn: c.turn,
    stake: bahis(c.raises),
    youAre: etiket,
    // ⚠ OYNANMIŞLAR DÜŞÜLÜR. `eldekiler` çekilenleri verir ve doğrulama için
    // doğru girdi odur; ama oyuncuya oynadığı kartı elinde göstermek, seçtiği
    // anda "zaten oynandı" cevabı almasına yol açar — kural doğru, ARAYÜZ
    // yalan söyler. Bu ayrımı ilk yazımda atlamıştım, test yakaladı.
    yourHand: eldeKalanlar(
      c.seed,
      etiket,
      c.turn,
      benimkiler.map(o => o.cardKey),
    ).map(k => k.key),
    yourPlays: benimkiler,
    opponentPlays: rakipinkiler,
    // ⚠ FİLTRE BURADA, ŞEMADA DEĞİL: `alanAcikMi` motorun TEK açılış kuralı
    // ve kartların oynanabilirliğini de o belirliyor. İkinci bir zamanlama
    // sabiti yazsaydım bir gün ayrışırdı — alan oynanabilir olur ama etkisi
    // görünmez (ya da tersi) kalırdı.
    fields: etkiHavuzu.map((effect, slot) => ({
      slot,
      pair: CLASH_ALANLAR[slot],
      effect: alanAcikMi(slot, c.turn) ? effect : null,
    })),
    yourRankPoints: kendiPuanim,
    // Sunucunun uyguladığı formülün AYNISI — istemci hesaplamaz, okur.
    yourRetreatCost: Math.max(0, Math.min(bahis(c.raises), kendiPuanim)),
    youSubmitted: benTeslim,
    // ⚠ Rakibin TESLİM ETTİĞİ bilgisi sızıntı DEĞİL — ne oynadığı sızıntı.
    // "Bekliyor musun?" sorusunun cevabı olmadan oyuncu ekranda kör kalır.
    opponentSubmitted: rakipTeslim,
    canRaise:
      c.status === 'ACTIVE' &&
      !(etiket === 'A' ? c.aRaised : c.bRaised) &&
      c.raises < CLASH_AZAMI_KATLAMA,
    winnerId: c.winnerId,
    stakeAwarded: c.stakeAwarded,
  };
}

/**
 * Kart kataloğu — istemci kendi tablosunu TUTMAZ.
 *
 * 🔴 Güç/maliyet/yetenek istemcide sabit yazılsaydı, havuz dengelendiği gün
 * iki kaynak ayrışırdı: sunucu 4 der, ekran 5 gösterir; oyuncu GÖRDÜĞÜNE göre
 * karar verir, BAŞKA bir kuralla yargılanır ([[feedback_muhur_kapsami_tiptir]]).
 * Katalog sır değil — deste iki oyuncuda da aynı, gizli olan yalnız KARIŞTIRMA.
 *
 * ⚠ Bayrak kapısı BURADA, controller'da değil: kapı iki katmana dağılırsa
 * biri bir gün unutulur.
 */
export async function getClashCards(userId: string) {
  await bayrakAcikOlmali(userId);
  return CLASH_HAVUZ;
}

/**
 * Sıralama tablosu.
 *
 * 🔴 H-clash-3 (2026-12-03): merdiven yalnız `userId` taşıyordu ve istemci
 * (`ClashLobbyView` › `siralamaBlogu`) kimliğin ilk 8 harfini basıyordu —
 * oyuncu rakibini bir kimlik parçası olarak görüyordu.
 *
 * ŞEKİL = `/leaderboards` (şef kararı, onarım S-bildirim 2026-12-03): satır
 * HAM `name` (null olabilir) + `username` taşır — `leaderboard.service`
 * `mapRow`daki `name: row.user.name ?? null, username: row.user.username`
 * ile birebir. İstemci `name ?? username` basar (iOS `RankUserScore`
 * emsali: boş ad → username). Sunucu "görünen ad" HESAPLAMAZ: aynı adlı
 * alan iki uçta iki anlam taşımasın — iOS okumaya başlayınca anlam donar.
 * `username` ayrıca Witness vitrinini açar (`GET /showcases/:username`).
 * Misafirde `name` hiç yazılmaz, `username` sunucunun ürettiği kod adıdır
 * (`guest.service` › `generateGuestCodename`, örn. `still_blade_47`).
 *
 * GERİYE UYUMLU: eski alanlar (userId · points · wins · losses · draws ·
 * retreats) AYNEN; `name` + `username` EK alandır — bugünkü istemci
 * (`ClashLadderRow` yalnız bildiği alanları çözer) onları yok sayar.
 * `user` ilişkisi yanıta SIZMAZ.
 */
export async function getClashLadder(limit = 50) {
  const satirlar = await prisma.clashRank.findMany({
    orderBy: [{ points: 'desc' }, { wins: 'desc' }],
    take: Math.min(Math.max(1, limit), 100),
    select: {
      userId: true,
      points: true,
      wins: true,
      losses: true,
      draws: true,
      retreats: true,
      user: { select: { name: true, username: true } },
    },
  });
  return satirlar.map(({ user, ...satir }) => ({
    ...satir,
    name: user.name ?? null,
    username: user.username,
  }));
}

/** Oyuncunun açık maçları. */
export async function listClashes(userId: string) {
  return prisma.clash.findMany({
    where: {
      status: { in: ['PENDING', 'ACTIVE'] },
      OR: [{ playerAId: userId }, { playerBId: userId }],
    },
    select: { id: true, status: true, turn: true, raises: true, playerAId: true, playerBId: true },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
}
