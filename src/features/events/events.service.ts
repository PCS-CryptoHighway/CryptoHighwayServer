/**
 * FAZ-4 — LiveOps Etkinlik & Turnuva servisi.
 *
 * Kurallar (master plan §120-128 + guardrail'ler):
 *  - EVENTS_ENABLED kapalıyken available:false; LiveEvent ayrıca active:false
 *    doğar — çifte karanlık.
 *  - Skor SERVER-AUTHORITATIVE: yalnız enroll edilmiş kullanıcıya, gerçek oyun
 *    eyleminden (tickEventScore fire-and-forget) işlenir. İstemci skor yazmaz.
 *  - Settlement DETERMİNİSTİK rank-based (score desc, tie-break enrolledAt asc)
 *    + idempotent (EconomyMutation idempotencyKey `event:<eventId>:<userId>`).
 *  - Ödül YALNIZ Gold + item; economy fasadı (kind EVENT_REWARD, source
 *    GAMEPLAY → P1X-satılmaz invariant otomatik).
 *  - LFA mekaniğine SIFIR temas — skor sadece mevcut event'leri OKUR.
 *  - State machine: SCHEDULED → ACTIVE → SETTLING → ENDED (reconciler cron).
 */

import prisma from '../../core/config/db';
import { TESLIM_EDILEBILIR_URUN } from '../purchase/storefront-guard';
import logger from '../../core/config/logger';
import { publisher } from '../../core/config/redis';
import { HttpError } from '../../core/types/error';
import { evaluateFlagsForUser } from '../configuration/feature-flag.service';
import { applyMutation, EconomyItemGrant } from '../memoryCore/economy.service';
import { utcWeekKey } from '../orders/orders.service';
import { isEffortMetric } from '../season/effort-metrics.config';
import {
  HXP_CARPAN_ETKINLIK_TIPI,
  HXP_VAAT_YOK,
  HxpVaatBaglami,
  hxpEtkinligiDuyurulur,
  hxpVaatBaglami,
} from '../season/season.service';
import { getExcludedRewardUserIds } from '../user/account-link.guard';

const LIVE_EVENT_LEADERBOARD_CHANNEL = 'liveEvent:leaderboard';

interface RewardTierConfig {
  rankStart: number;
  rankEnd: number;
  gold?: number;
  items?: EconomyItemGrant[];
}

type OyuncuBayraklari = Awaited<ReturnType<typeof evaluateFlagsForUser>>;

async function eventsEnabled(userId: string): Promise<boolean> {
  const flags = await evaluateFlagsForUser(userId);
  return flags.EVENTS_ENABLED?.enabled === true;
}

/**
 * 🔴 BOŞ VAAT KAPISI — oyuncu bağlamı (gerekçe: `season.service › hxpEtkinligiDuyurulur`).
 * Takvim, detay ve katılım AYNI karardan geçer: takvimde gizlenen "2X HIGHWAY PASS XP"
 * eski bir listeden kodla basılsa da açılmaz. `SEASON_ENABLED` kapalı oyuncuya
 * `tickSeasonXp` hiç yazmaz → bağlam boş, hiçbir HXP etkinliği duyurulmaz.
 */
async function oyuncununHxpBaglami(flags: OyuncuBayraklari, now: Date): Promise<HxpVaatBaglami> {
  return flags.SEASON_ENABLED?.enabled === true ? hxpVaatBaglami(now) : HXP_VAAT_YOK;
}

/** Takvimde gizli HXP etkinliği detaydan ve katılımdan da verilmez — yokmuş gibi 404. */
async function gizliHxpEtkinliginiReddet(
  event: { type: string; status: string; startsAt: Date; endsAt: Date },
  flags: OyuncuBayraklari,
  now: Date,
): Promise<void> {
  if (event.type !== HXP_CARPAN_ETKINLIK_TIPI) return;
  if (!hxpEtkinligiDuyurulur(event, await oyuncununHxpBaglami(flags, now), now)) {
    throw new HttpError(404, 'Event not found');
  }
}

// ── CALENDAR ─────────────────────────────────────────────────────────────────

export interface EventSummary {
  code: string;
  title: string;
  theme: string | null;
  type: string;
  status: string;
  startsAt: string;
  endsAt: string;
  hasScore: boolean;
  enrolled: boolean;
  score: number;
}

export interface EventCalendar {
  available: boolean;
  now?: EventSummary[];
  soon?: EventSummary[];
  past?: EventSummary[];
}

function toSummary(
  e: { code: string; title: string; theme: string | null; type: string; status: string; startsAt: Date; endsAt: Date; scoreMetric: string | null },
  entry?: { score: number },
): EventSummary {
  return {
    code: e.code,
    title: e.title,
    theme: e.theme,
    type: e.type,
    status: e.status,
    startsAt: e.startsAt.toISOString(),
    endsAt: e.endsAt.toISOString(),
    hasScore: e.scoreMetric != null,
    enrolled: entry != null,
    score: entry?.score ?? 0,
  };
}

/**
 * Sentetik "THE CONVERGENCE" takvim girişi — Doctrine Orders haftalık yarışını
 * Live Events takviminde ACTIVE COMMUNITY_GOAL olarak gösterir (hafta-sonu geri
 * sayımı). LiveEvent satırı yönetmez; endsAt = haftanın Pazartesi-UTC + 7 gün.
 * code 'convergence' → client tap'i Order Hub'a yönlendirir (event detay değil).
 */
function buildConvergenceEntry(now: Date): EventSummary {
  const monday = new Date(`${utcWeekKey(now)}T00:00:00.000Z`);
  const nextMonday = new Date(monday.getTime() + 7 * 24 * 60 * 60 * 1000);
  return {
    code: 'convergence',
    title: 'THE CONVERGENCE',
    theme: 'orders',
    type: 'COMMUNITY_GOAL',
    status: 'ACTIVE',
    startsAt: monday.toISOString(),
    endsAt: nextMonday.toISOString(),
    hasScore: false,
    enrolled: false,
    score: 0,
  };
}

export async function getEventCalendar(userId: string, now: Date = new Date()): Promise<EventCalendar> {
  const flags = await evaluateFlagsForUser(userId);
  if (flags.EVENTS_ENABLED?.enabled !== true) return { available: false };
  // Orders + Events birlikte açıksa Convergence takvimde görünür (cross-promo).
  const convergence = flags.ORDERS_ENABLED?.enabled === true ? buildConvergenceEntry(now) : null;

  const pastCutoff = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  const adaylar = await prisma.liveEvent.findMany({
    where: {
      active: true,
      OR: [
        { status: 'ACTIVE' },
        { status: 'SCHEDULED' },
        { status: 'ENDED', endsAt: { gte: pastCutoff } },
      ],
    },
    orderBy: { startsAt: 'asc' },
  });
  // 🔴 BOŞ VAAT KAPISI (2026-12-03) — gerekçe `season.service › hxpEtkinligiDuyurulur`.
  // HXP çarpan etkinliği ("2X HIGHWAY PASS XP") yalnız HXP İŞLEYEN yerde listelenir:
  // ŞİMDİ rafında `tickSeasonXp` ŞU AN 2× yazıyor olmalı (iOS PulseLedger'ın CANLI
  // noktası bu raftan beslenir), YAKINDA rafında kalan penceresi, GEÇMİŞ rafında
  // penceresi açılmış bir sezonla kesişmeli; bu oyuncu için `SEASON_ENABLED` açık
  // olmalı (kapalıysa `tickSeasonXp` ona hiç yazmaz). Diğer tipler DOKUNULMADAN
  // geçer; sezon sorgusu yalnız listede HXP etkinliği varsa atılır.
  const hxpEtkinligiVar = adaylar.some(e => e.type === HXP_CARPAN_ETKINLIK_TIPI);
  const hxpBaglami = hxpEtkinligiVar ? await oyuncununHxpBaglami(flags, now) : HXP_VAAT_YOK;
  const events = adaylar.filter(
    e => e.type !== HXP_CARPAN_ETKINLIK_TIPI || hxpEtkinligiDuyurulur(e, hxpBaglami, now),
  );
  if (events.length === 0) {
    return { available: true, now: convergence ? [convergence] : [], soon: [], past: [] };
  }

  const entries = await prisma.userLiveEventEntry.findMany({
    where: { userId, eventId: { in: events.map(e => e.id) } },
    select: { eventId: true, score: true },
  });
  const byEvent = new Map(entries.map(e => [e.eventId, e]));

  const nowList: EventSummary[] = convergence ? [convergence] : [];
  const soonList: EventSummary[] = [];
  const pastList: EventSummary[] = [];
  for (const e of events) {
    const s = toSummary(e, byEvent.get(e.id));
    if (e.status === 'ACTIVE') nowList.push(s);
    else if (e.status === 'SCHEDULED') soonList.push(s);
    else pastList.push(s);
  }
  return { available: true, now: nowList, soon: soonList, past: pastList };
}

// ── DETAIL ───────────────────────────────────────────────────────────────────

export async function getEventDetail(userId: string, code: string, now: Date = new Date()) {
  const flags = await evaluateFlagsForUser(userId);
  if (flags.EVENTS_ENABLED?.enabled !== true) throw new HttpError(404, 'Events not available');
  const event = await prisma.liveEvent.findUnique({ where: { code } });
  if (!event || !event.active) throw new HttpError(404, 'Event not found');
  await gizliHxpEtkinliginiReddet(event, flags, now);

  const entry = await prisma.userLiveEventEntry.findUnique({
    where: { userId_eventId: { userId, eventId: event.id } },
    select: { score: true },
  });

  let rank: number | null = null;
  if (entry) {
    const higher = await prisma.userLiveEventEntry.count({
      where: { eventId: event.id, score: { gt: entry.score } },
    });
    rank = higher + 1;
  }

  // Event-tagged Caravan packs — bu event'e etiketli, ŞU AN pencerede olanlar
  // (dinamik pencere; sahte kıtlık yok — gerçek startsAt/endsAt). Satın alım
  // mevcut ITEM IAP yolundan (appleProductId).
  const packRows = await prisma.caravanItem.findMany({
    /**
     * 🔴 TESLİM EDİLEBİLİRLİK SÜZGECİ EKSİKTİ (2026-08-28).
     *
     * Bu sorgu `caravan.item.service`in `buildVisibleWhere`i ile AYNI tabloya
     * bakıyor ama süzgeci taşımıyordu: kervan yüzeyinden GİZLENEN bir
     * `CaravanItem`, etkinlik detayından **görünüyordu**. Yani tek yerde
     * kapatılan kusur ikizinde yaşıyordu ([[feedback_muhur_kapsami_tiptir]]).
     *
     * Sonuç ÖLÜ BUTON: ödeme kapısı (`purchase.service`) engelliyor, yani
     * para alınmıyor — ama oyuncuya basılamayacak bir düğme çiziliyordu ve
     * hiçbir test kırılmıyordu.
     *
     * ⚠ Süzgeç elle yazılmaz: parça kalkandan gelir.
     */
    where: {
      liveEventId: event.id,
      startsAt: { lte: now },
      endsAt: { gt: now },
      storeProduct: { is: TESLIM_EDILEBILIR_URUN },
      item: { is: { status: 'ACTIVE' } },
    },
    select: {
      id: true,
      storeProduct: { select: { appleProductId: true, defaultPrice: true, defaultPriceCurrency: true } },
      item: { select: { name: true, imageUrl: true } },
    },
  });
  const packs = packRows.map(p => ({
    caravanItemId: p.id,
    name: p.item.name,
    imageUrl: p.item.imageUrl,
    appleProductId: p.storeProduct.appleProductId,
    priceUsd: p.storeProduct.defaultPrice != null ? p.storeProduct.defaultPrice.toString() : null,
    priceCurrency: p.storeProduct.defaultPriceCurrency ?? null,
  }));

  return {
    ...toSummary(event, entry ?? undefined),
    goalTarget: event.goalTarget,
    rewardConfig: (event.rewardConfigJson as RewardTierConfig[] | null) ?? [],
    rank,
    packs,
  };
}

// ── ENROLL ───────────────────────────────────────────────────────────────────

export async function enrollEvent(userId: string, code: string, now: Date = new Date()) {
  const flags = await evaluateFlagsForUser(userId);
  if (flags.EVENTS_ENABLED?.enabled !== true) throw new HttpError(404, 'Events not available');
  const event = await prisma.liveEvent.findUnique({ where: { code } });
  if (!event || !event.active) throw new HttpError(404, 'Event not found');
  await gizliHxpEtkinliginiReddet(event, flags, now);
  if (event.status !== 'ACTIVE') throw new HttpError(409, 'Event is not open for entry');

  await prisma.userLiveEventEntry.upsert({
    where: { userId_eventId: { userId, eventId: event.id } },
    update: {},
    create: { userId, eventId: event.id },
  });
  return { enrolled: true };
}

// ── SCORE (fire-and-forget) ──────────────────────────────────────────────────

export async function tickEventScore(
  userId: string,
  metric: string,
  amount = 1,
  now: Date = new Date(),
): Promise<void> {
  try {
    // 🔴 ORTAK SÖZLÜK KAPISI — BU RAYIN HİÇ TABLOSU YOKTU (2026-08-22).
    //
    // KUSUR: aşağıdaki sorgu `scoreMetric: metric` ile atılıyor ve
    // `schema.prisma` → `scoreMetric String?` SERBEST STRING (enum yok).
    // Yani "hangi eylem skor sayılır" sorusunun cevabı kısmen VERİTABANINDA
    // duruyordu: DB'ye yazılan bir LiveEvent satırı, kodda hiçbir yerde
    // tanımlı olmayan bir metriği skor kaynağına çevirebilirdi ve bunu
    // sınırlayan tek satır YOKTU. Diğer iki ray (`XP_CONFIG`, `ORDER_POINTS`)
    // en azından kendi tablolarıyla kapalıydı — bu ray tamamen açıktı.
    //
    // ÇÖZÜM: vokabüleri ortak sözlükle sınırla. Kapı ÇAĞIRAN tarafı bağlar;
    // DB'deki uydurma bir `scoreMetric` artık ancak sözlükte olan bir isimle
    // eşleşebilir, yani "yeni bir efor kaynağı" yalnız KOD değişikliğiyle
    // doğar — DB satırıyla değil.
    //
    // ⚠ BUGÜN ÖDEMEYİ DEĞİŞTİRMEZ (ölçüldü): `tickEventScore`ın TÜM çağrı
    // noktaları yalnız OMEGATSU_COMPLETE · LFA_DROP · TRADE_COMPLETE ·
    // FIGHTARENA_BOUT geçiyor, dördü de sözlüğün İÇİNDE. Tohumlanan tüm
    // `scoreMetric` değerleri de sözlüğün içinde (OMEGATSU_COMPLETE,
    // TRADE_COMPLETE, null). Kapı bugün hiçbir meşru tick'i düşürmez.
    //
    // Flag kontrolünden ÖNCE: sözlük dışı bir ad için bayrak/DB'ye hiç
    // gidilmez (en ucuz reddetme) ve sinyal bayrak durumundan bağımsız kalır.
    if (!isEffortMetric(metric)) {
      logger.warn('events.tick_unknown_metric', {
        userId,
        metric,
        why: 'metrik ortak sözlükte (EFFORT_METRICS) yok — skor işlenmedi',
      });
      return;
    }
    if (!(await eventsEnabled(userId))) return;
    const events = await prisma.liveEvent.findMany({
      where: { status: 'ACTIVE', active: true, scoreMetric: metric },
      select: { id: true, code: true },
    });
    if (events.length === 0) return;
    // Yalnız ENROLL edilmiş kullanıcıya skor işlenir (entry varsa updateMany).
    const res = await prisma.userLiveEventEntry.updateMany({
      where: { userId, eventId: { in: events.map(e => e.id) } },
      data: { score: { increment: amount } },
    });
    // Skor değiştiyse canlı leaderboard fanout'u (throttled, fire-and-forget).
    if (res.count > 0) {
      for (const e of events) void publishEventLeaderboard(e.id, e.code);
    }
  } catch (err) {
    logger.warn('events.tick_failed', { userId, metric, err: String(err) });
  }
}

// ── LEADERBOARD ──────────────────────────────────────────────────────────────

interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  avatarUrl: string | null;
  score: number;
}

/** Top-N leaderboard (viewer-agnostik). getEventLeaderboard + fanout paylaşır. */
async function fetchLeaderboardEntries(eventId: string, limit: number): Promise<LeaderboardEntry[]> {
  const top = await prisma.userLiveEventEntry.findMany({
    where: { eventId },
    orderBy: [{ score: 'desc' }, { enrolledAt: 'asc' }],
    take: Math.min(limit, 100),
    select: { userId: true, score: true },
  });
  if (top.length === 0) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: top.map(t => t.userId) } },
    select: { id: true, username: true, name: true, avatarUrl: true },
  });
  const userMap = new Map(users.map(u => [u.id, u]));

  return top.map((t, i) => {
    const u = userMap.get(t.userId);
    return {
      rank: i + 1,
      userId: t.userId,
      name: u?.name ?? u?.username ?? 'Racer',
      avatarUrl: u?.avatarUrl ?? null,
      score: t.score,
    };
  });
}

export async function getEventLeaderboard(userId: string, code: string, limit = 50) {
  if (!(await eventsEnabled(userId))) throw new HttpError(404, 'Events not available');
  const event = await prisma.liveEvent.findUnique({ where: { code }, select: { id: true } });
  if (!event) throw new HttpError(404, 'Event not found');

  const base = await fetchLeaderboardEntries(event.id, limit);
  const entries = base.map(e => ({ ...e, isMe: e.userId === userId }));

  const mine = await prisma.userLiveEventEntry.findUnique({
    where: { userId_eventId: { userId, eventId: event.id } },
    select: { score: true },
  });
  let me: { rank: number; score: number } | null = null;
  if (mine) {
    const higher = await prisma.userLiveEventEntry.count({
      where: { eventId: event.id, score: { gt: mine.score } },
    });
    me = { rank: higher + 1, score: mine.score };
  }

  return { entries, me };
}

/**
 * WS canlı fanout — event leaderboard top-N snapshot'unu `liveEvents` topic'ine
 * yayımlar. LEADING-EDGE THROTTLE: en fazla 2 sn'de bir yayım (SET NX EX) →
 * skor patlamalarında coalesce; DB/WS yükü sınırlı. Fire-and-forget; hata skor
 * yoluna taşmaz. Sıralama SUNUCUDA hesaplanır — client yalnız render (pay-to-win
 * yok; skor server-authoritative).
 */
async function publishEventLeaderboard(eventId: string, code: string): Promise<void> {
  try {
    const ok = await publisher.set(`liveEvent:lb:pub:${eventId}`, '1', { NX: true, EX: 2 });
    if (!ok) return; // throttle penceresi açık — atla
    const entries = await fetchLeaderboardEntries(eventId, 20);
    await publisher.publish(
      LIVE_EVENT_LEADERBOARD_CHANNEL,
      JSON.stringify({ payload: { code, entries } }),
    );
  } catch (err) {
    logger.warn('events.publish_failed', { eventId, err: String(err) });
  }
}

// ── SETTLEMENT (deterministik rank-based, idempotent) ────────────────────────

export async function settleEvent(eventId: string, now: Date = new Date()): Promise<number> {
  const event = await prisma.liveEvent.findUnique({ where: { id: eventId } });
  if (!event || event.status !== 'SETTLING') return 0;

  const tiers = (event.rewardConfigJson as RewardTierConfig[] | null) ?? [];
  const maxRank = tiers.reduce((m, t) => Math.max(m, t.rankEnd), 0);

  let rewarded = 0;
  let grantFailures = 0;
  if (maxRank > 0) {
    // BOT AYRIMI — bot event sıralamasında görünebilir ama ödül sırasını
    // İŞGAL EDEMEZ. `UserLiveEventEntry`'de `user` ilişkisi tanımlı olmadığı
    // için filtre kimlik kümesiyle yapılır. `take` botlar elendikten SONRA
    // uygulanır — yoksa listenin başındaki botlar gerçek oyuncuları kırpardı.
    // MİSAFİR S2 — dışlama kümesi artık bot ∪ misafir (aynı null semantiği).
    const botIds = await getExcludedRewardUserIds();
    const rankedRaw = await prisma.userLiveEventEntry.findMany({
      where: {
        eventId,
        score: { gt: 0 },
        ...(botIds && botIds.size > 0
          ? { userId: { notIn: Array.from(botIds) } }
          : {}),
      },
      orderBy: [{ score: 'desc' }, { enrolledAt: 'asc' }],
      take: maxRank,
      select: { id: true, userId: true },
    });
    const ranked = rankedRaw;

    for (let i = 0; i < ranked.length; i++) {
      const rank = i + 1;
      const tier = tiers.find(t => rank >= t.rankStart && rank <= t.rankEnd);
      if (!tier) continue;
      try {
        const res = await applyMutation({
          userId: ranked[i].userId,
          kind: 'EVENT_REWARD',
          source: 'GAMEPLAY',
          deltaGold: tier.gold ?? 0,
          items: tier.items ?? [],
          idempotencyKey: `event:${eventId}:${ranked[i].userId}`,
          refId: eventId,
          description: `Live event ${event.code} rank ${rank}`,
        });
        await prisma.userLiveEventEntry.update({
          where: { id: ranked[i].id },
          data: { settledRank: rank, mutationId: res.mutationId },
        });
        rewarded++;
      } catch (err) {
        grantFailures++;
        logger.warn('events.settle_grant_failed', { eventId, userId: ranked[i].userId, rank, err: String(err) });
      }
    }
  }

  // BUG-AVI 1 (2026-08-09) — YARIM SETTLEMENT ENDED'E MÜHÜRLENMEZ: herhangi
  // bir grant düştüyse (ör. rewardConfig'te üretimde olmayan itemCode — H4
  // sınıfı) event SETTLING'de KALIR ve reconciler cron'u yeniden dener;
  // applyMutation idempotencyKey'i başarılı grant'leri çift vermez. Eski
  // davranış yarım dağıtımı ENDED ile kilitliyordu: kaybeden oyuncular
  // ödülünü SONSUZA DEK alamıyordu ve kimse görmüyordu.
  if (grantFailures > 0) {
    logger.error('events.settle_incomplete_left_settling', {
      eventId,
      code: event.code,
      rewarded,
      grantFailures,
    });
    return rewarded;
  }

  await prisma.liveEvent.update({
    where: { id: eventId },
    data: { status: 'ENDED', settledAt: now },
  });
  logger.info('events.settled', { eventId, code: event.code, rewarded });
  return rewarded;
}

// ── RECONCILER (state machine) ───────────────────────────────────────────────

/**
 * BOŞLUK ALARMI KISMASI — son alarmın zamanı (ms). Modül-yereldir, süreç
 * ömrü boyunca yaşar.
 *
 * NEDEN KISMA VAR: reconciler 5 dakikada bir koşar. Kısmasız bir alarm
 * karanlık bir takvimde günde 288 `error` satırı basar ve bu deponun kendi
 * dersi bunu yasaklar: *"Kalıcı `degraded` bir sağlık sinyalini gürültüye
 * çevirir; gürültülü sinyal göz ardı edilir ve BİR SONRAKİ gerçek ihlal onun
 * içinde kaybolur"* (`season-rollover.job.ts`).
 *
 * NEDEN SUSTURMA DEĞİL: saatte bir satır, 19 günlük sessizliği 456 satıra
 * çevirir — hangi günün log'una bakılırsa bakılsın görünür. Ve hat sağlıklıya
 * dönünce sayaç SIFIRLANIR, yani bir sonraki boşluk GECİKMESİZ bağırır.
 */
let sonBoslukAlarmiMs = 0;
const BOSLUK_ALARM_ARALIGI_MS = 60 * 60 * 1000;

/** YALNIZ TEST İÇİNDİR — üretimde çağıran yok (emsal: `cronOlcumleriniSifirla`). */
export function boslukAlarminiSifirla(): void {
  sonBoslukAlarmiMs = 0;
}

export async function reconcileEvents(now: Date = new Date()): Promise<void> {
  try {
    // SCHEDULED → ACTIVE (pencere içinde)
    await prisma.liveEvent.updateMany({
      where: { status: 'SCHEDULED', active: true, startsAt: { lte: now }, endsAt: { gt: now } },
      data: { status: 'ACTIVE' },
    });
    // ACTIVE → SETTLING (süre doldu)
    await prisma.liveEvent.updateMany({
      where: { status: 'ACTIVE', endsAt: { lte: now } },
      data: { status: 'SETTLING' },
    });
    // SETTLING → settle → ENDED
    const settling = await prisma.liveEvent.findMany({
      where: { status: 'SETTLING' },
      select: { id: true },
    });
    // N-26 (2026-08-11) — BAŞ-HATTI TIKANMASI. Döngü tek bir dış `try`in
    // içindeydi: `settleEvent` ilk etkinlikte fırlarsa `catch` yutuyor ve
    // KALAN ETKİNLİKLER HİÇ SETTLE EDİLMİYORDU. Bozuk tek bir etkinlik,
    // arkasındaki bütün kuyruğu süresiz kilitliyordu (tur saatlik, yani
    // hata kalıcıysa kilit de kalıcı). Emsal: bu repodaki diğer gözetimsiz
    // işler zaten per-kalem `catch` kullanıyor
    // (`market.deployment.expiration.job`, `vip.grantMonthlyStipend`,
    // `orders.settleConvergence`). Aynı disiplin buraya da uygulanır:
    // bir etkinliğin arızası yalnız KENDİSİNİ durdurur.
    for (const e of settling) {
      try {
        await settleEvent(e.id, now);
      } catch (err) {
        logger.error('events.settle_failed', { eventId: e.id, err: String(err) });
      }
    }

    // ═══ 🔴 BOŞLUK ALARMI (F09.4, 2026-09-09) ═══════════════════════════
    //
    // KAPATTIĞI SESSİZLİK: prod'da `EVENTS_ENABLED` %100 AÇIKKEN üç tanımın
    // üçü de 15-19 gün önce ENDED oldu ve **19 gün boyunca hiçbir satır bunu
    // söylemedi.** Durum makinesi kusursuz çalışıyordu — kusursuz çalışarak
    // takvimi boşalttı. `getEventDetail`in sattığı etkinlik-etiketli
    // paketlere giden TEK yol da o gün kapandı.
    //
    // EMSAL BİREBİR: `season-rollover.job.ts` → `season.rollover.gap`
    // ("bir sezon kapandı ama yerine hiçbiri açılmadıysa Highway Pass
    // KARARIR"). Aynı sınıfın etkinlik rayındaki ikiziydi ve o rayda alarmın
    // karşılığı YOKTU ([[feedback_ikiz_ekran]]).
    //
    // ⚠ `throw` BUNU YAKALAMAZ: boşluk bir HATA DEĞİL, bir DURUMdur — hiçbir
    // sorgu düşmeden, her adım doğru koşarken oluşur. Denetlenen şey iş değil
    // SONUÇTUR.
    //
    // ⚠ ŞİDDET İKİ DALLI, ANAHTAR TEK: log tarayan araç tek desen bilsin diye
    // ikisi de `events.rotation.gap` yazar; ayrım `scheduledAhead`tedir.
    //   · kuyrukta VAR → boşluk SÜRELİ  → `warn`  (plan var, saat işliyor)
    //   · kuyrukta YOK → boşluk SÜRESİZ → `error` (para yüzeyi plansız kapalı)
    const acikHat = await prisma.liveEvent.count({
      where: { status: 'ACTIVE', active: true, startsAt: { lte: now }, endsAt: { gt: now } },
    });
    if (acikHat > 0) {
      // Hat sağlıklı: kısma sayacı sıfırlanır ki bir sonraki boşluk beklemesin.
      sonBoslukAlarmiMs = 0;
    } else if (now.getTime() - sonBoslukAlarmiMs >= BOSLUK_ALARM_ARALIGI_MS) {
      sonBoslukAlarmiMs = now.getTime();
      const kuyrukta = await prisma.liveEvent.count({
        where: { status: 'SCHEDULED', active: true, startsAt: { gt: now } },
      });
      const govde = {
        acikHat: 0,
        scheduledAhead: kuyrukta,
        why:
          kuyrukta > 0
            ? 'kuyrukta etkinlik VAR ama penceresi henüz açılmadı — boşluk SÜRELİ'
            : 'kuyrukta etkinlik YOK — takvim SÜRESİZ karanlık; etkinlik paket satışına giden tek yol kapalı',
      };
      if (kuyrukta > 0) logger.warn('events.rotation.gap', govde);
      else logger.error('events.rotation.gap', govde);
    }
  } catch (err) {
    logger.error('events.reconcile_failed', { err: String(err) });
  }
}
