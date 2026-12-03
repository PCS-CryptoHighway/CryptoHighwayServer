/**
 * 🔴 `{{tierName}}` İKİ GÖNDERİCİDE AYNI ANLAM — ödülün KADEMESİ
 * (C-notifications-2, 2026-12-03).
 *
 * ═══ KUSUR — telefon karesi ═══════════════════════════════════════════════
 *   Aynı başlık (*"🏆 GÜNLÜK · 1. SIRA"*) altında iki bildirim:
 *     · *"#1-1 · APS Master envanterine geçti."*   ← ortak servis (ham SIRA ARALIĞI)
 *     · *"Primal · FireMaster envanterine geçti."* ← LFA worker'ı (KADEME)
 *   İlk alan birinde başlıktaki sırayı ham biçimde tekrar ediyordu, ötekinde
 *   kazanılanın kademesini söylüyordu. Şablonun kendi notu yuvanın anlamını
 *   yazıyor: *"yerine kademe (`{{tierName}}`) geçti"*.
 *
 * ═══ ÇÖZÜM — mevcut sözlük, yeni metin YOK ═══════════════════════════════
 *   İki gönderici de LFA ödül tablosunun kademe adlarını kullanır (Primal ·
 *   Ancient · Paragon · Normal · Basic). Ortak servis kademeyi VERİLENDEN
 *   türetir (`odulKademesi`): seviye-0 item → `Normal`, Gold/scroll → `Basic`.
 *   1. sıraya "Primal" yazılmaz — ortak tahtada 1. sıra Primal item ALMIYOR.
 *
 * ═══ NE ÇİVİLER ═══════════════════════════════════════════════════════════
 *  ① `odulKademesi` saf kuralları (item · Gold · scroll · karışık · P1X · boş).
 *  ② KAYAN İKİZ: `BASIC_ODUL_KODLARI` = worker'ın `BASIC_CONSUMABLE_CODES`;
 *     `Normal` (level 0, consumable değil) ve `Basic` (consumableOnly)
 *     satırları worker tablosunda VAR — sözlük oradan, uydurma değil.
 *  ③ Tohumdaki HER ödül kademesi sınıflanır — canlı konfigürasyonlardan
 *     hiçbiri eski "#a-b" yedeğine düşmez.
 *  ④ GERÇEK İKİ GÖNDERİCİ (kuyruk taklit): ortak servis 1. sıraya `Normal ·
 *     APS Master`, 2. sıraya `Basic · 300 Gold`; LFA worker'ı `Primal`.
 *     Üçü de AYNI sözlükte; hiçbiri `#a-b` değil.
 *  ⑤ YEDEK DAL (onarım 2026-12-03 — inceleme: dal hiçbir testle ısırılmıyordu;
 *     `return '#a-b'` → `return ''` mutasyonu 18 süit / 106 test YEŞİL kaldı):
 *     yalnız-P1X kademe gerçek dağıtımdan geçer → kademe UYDURULMAZ, eski
 *     aralık `#1-1` basılır ve `leaderboard.reward.kademe_siniflanamadi`
 *     uyarısı TAM BİR KEZ düşer; P1X'in yanında Gold taşıyan komşu kademe
 *     `Basic` olur ve uyarı DÜŞÜRMEZ. Bugünkü tohumda bu dal tetiklenmiyor
 *     (③), ama canlı konfigürasyon admin API'siyle değişebilir.
 *
 * ⚠ LFA worker'ına DOKUNULMADI (mekanik DONUK) — yalnız okunur ve koşturulur.
 */
jest.mock('../../src/features/notification/notification.queue', () => ({
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

import fs from 'fs';
import path from 'path';
import prisma from '../../src/core/config/db';
import logger from '../../src/core/config/logger';
import redisClient from '../../src/core/config/redis';
import { sendNotificationEvent } from '../../src/features/notification/notification.queue';
import { distributeLeaderboardRewards } from '../../src/features/leaderboard/reward/leaderboard.reward.service';
import { __processLeaderboardRewardsForTest } from '../../src/workers/lfa-leaderboard-reward.worker';
import {
  BASIC_ODUL_KODLARI,
  odulKademesi,
} from '../../src/features/leaderboard/reward/odul-ozeti';
import { invalidateBotIdentityCache } from '../../src/features/bots/bot.identity';
import { renderString, type SablonVerisi } from '../../src/features/notification/render-string';
import { NOTIFICATION_TEMPLATES } from '../../src/seed/notification-templates.data';
import { resolvePeriodDates } from '../../src/utils/time';
import { resetDatabase } from '../utils/resetDatabase';

const KOK = path.resolve(__dirname, '..', '..');
const gonderilen = sendNotificationEvent as jest.Mock;

/** Yorumları ayıkla — yorum kusurun metnini alıntılar ve nöbeti kandırır. */
function koduAyikla(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map(l => {
      const i = l.indexOf('//');
      if (i < 0) return l;
      const once = l.slice(0, i);
      return (once.match(/["']/g) ?? []).length % 2 === 1 ? l : once;
    })
    .join('\n');
}

const WORKER = koduAyikla(
  fs.readFileSync(path.join(KOK, 'src/workers/lfa-leaderboard-reward.worker.ts'), 'utf-8'),
);

/** Worker `REWARD_TABLE` satırları: [kademe, level, consumableOnly]. */
const TABLO = [
  ...WORKER.matchAll(/tierName:\s*"([A-Za-z]+)",\s*level:\s*(\d+),\s*consumableOnly:\s*(true|false)/g),
].map(m => ({ ad: m[1], level: Number(m[2]), consumableOnly: m[3] === 'true' }));

/** İki göndericinin ortak sözlüğü — worker tablosundan OKUNUR, elle yazılmaz. */
const SOZLUK = new Set(TABLO.map(t => t.ad));

const HAM_ARALIK = /^#\d+-\d+$/;

describe('① odulKademesi — kademe VERİLENDEN türer', () => {
  it('🔴 seviye-0 item → Normal (ortak servis 1. sıra ödülü)', () => {
    expect(odulKademesi([{ type: 'ITEM', itemCode: 'APS_MASTER', amount: 1 }])).toBe('Normal');
  });

  it('🔴 Gold → Basic', () => {
    expect(odulKademesi([{ type: 'GOLD', amount: 300 }])).toBe('Basic');
  });

  it('scroll item → Basic (LFA Basic kademesinin kodları)', () => {
    expect(odulKademesi([{ type: 'ITEM', itemCode: 'REFINEMENT_BOOST_SCROLL', amount: 3 }])).toBe('Basic');
    expect(odulKademesi([{ type: 'ITEM', itemCode: 'REFINEMENT_COPY_SCROLL', amount: 1 }])).toBe('Basic');
  });

  it('🔴 karışık ödül → en yüksek kademe (Normal > Basic), sıra fark etmez', () => {
    expect(odulKademesi([{ type: 'GOLD', amount: 10 }, { type: 'ITEM', itemCode: 'APS_MASTER' }])).toBe('Normal');
    expect(odulKademesi([{ type: 'ITEM', itemCode: 'APS_MASTER' }, { type: 'GOLD', amount: 10 }])).toBe('Normal');
  });

  it('sınıflanamayan ödül kademe taşımaz; hiçbiri sınıflanmıyorsa null (UYDURULMAZ)', () => {
    expect(odulKademesi([{ type: 'P1X', amount: 500 }])).toBeNull();
    expect(odulKademesi([{ type: 'P1X', amount: 500 }, { type: 'GOLD', amount: 5 }])).toBe('Basic');
    expect(odulKademesi([{ type: 'ITEM' }])).toBeNull();
    expect(odulKademesi([])).toBeNull();
    expect(odulKademesi('x')).toBeNull();
    expect(odulKademesi(null)).toBeNull();
  });
});

describe('② KAYAN İKİZ — sözlük ve kodlar LFA ödül tablosundan', () => {
  it('🔴 VAKUM: worker tablosu gerçekten okundu (beş kademe)', () => {
    expect(TABLO.map(t => t.ad)).toEqual(['Primal', 'Ancient', 'Paragon', 'Normal', 'Basic']);
  });

  it('🔴 `Normal` = level 0 item · `Basic` = consumableOnly — eşleme bunun üstüne kurulu', () => {
    expect(TABLO).toContainEqual({ ad: 'Normal', level: 0, consumableOnly: false });
    expect(TABLO).toContainEqual({ ad: 'Basic', level: 0, consumableOnly: true });
  });

  it('🔴 BASIC_ODUL_KODLARI = worker BASIC_CONSUMABLE_CODES', () => {
    const m = WORKER.match(/BASIC_CONSUMABLE_CODES\s*=\s*\[([^\]]*)\]/);
    expect(m).not.toBeNull();
    const workerKodlari = [...m![1].matchAll(/['"]([A-Z_]+)['"]/g)].map(x => x[1]).sort();
    expect(workerKodlari.length).toBeGreaterThan(0);
    expect([...BASIC_ODUL_KODLARI].sort()).toEqual(workerKodlari);
  });

  it('ortak servis item\'ı SEVİYE 0\'da veriyor — `Normal` eşlemesinin dayanağı', () => {
    const odul = koduAyikla(fs.readFileSync(path.join(KOK, 'src/features/reward/reward.service.ts'), 'utf-8'));
    // grantReward: addUserItemByCode(tx, userId, code, qty, 0, 'EARNED', ...)
    expect(odul).toMatch(/addUserItemByCode\(\s*tx,\s*userId,\s*code,\s*reward\.quantity \?\? reward\.amount \?\? 1,\s*0,/);
  });
});

describe('③ tohumdaki HER ödül kademesi sınıflanır', () => {
  it('🔴 hiçbir canlı konfigürasyon "#a-b" yedeğine düşmez', () => {
    type Tohum = { leaderboardId: string; periodType: string; tiers: { minRank: number; maxRank: number; rewards: unknown }[] }[];
    const tohum = JSON.parse(
      fs.readFileSync(path.join(KOK, 'src/seed/leaderboard-rewards.seed.json'), 'utf-8'),
    ) as Tohum;
    const satirlar = tohum.flatMap(c =>
      c.tiers.map(t => ({ ad: `${c.leaderboardId}/${c.periodType}#${t.minRank}-${t.maxRank}`, kademe: odulKademesi(t.rewards) })),
    );
    expect(satirlar.length).toBeGreaterThanOrEqual(15);
    const siniflanamayan = satirlar.filter(s => s.kademe === null).map(s => s.ad);
    expect(siniflanamayan).toEqual([]);
    // Her kademe değeri sözlükte.
    for (const s of satirlar) expect(SOZLUK.has(String(s.kademe))).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ④ GERÇEK İKİ GÖNDERİCİ — kuyruk taklit edilir, ödül yolu gerçek koşar.
// ─────────────────────────────────────────────────────────────────────────────
const BOARD = 'mergefall';
const PERIOD = 'DAILY' as const;
const BIRINCI = 'kdm-birinci';
const IKINCI = 'kdm-ikinci';
const LFA_OYUNCU = 'kdm-lfa';
const LFA_KEY = 'lfa:leaderboard:test-kademe';
const SIMDI = new Date('2026-12-03T00:00:04.000Z');

async function kullanici(id: string) {
  await prisma.user.create({
    data: {
      id,
      username: id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20),
      email: `${id}@cryptohighway.test`,
      provider: 'password',
      platform: 'IOS',
      identities: {},
      status: 'ACTIVE',
    },
  });
}

/** Servisin hedeflediği dönem — servisle AYNI formül (offsetDays = 1). */
function hedefDonem(): Date {
  const t = new Date();
  t.setDate(new Date().getDate() - 1);
  return resolvePeriodDates(PERIOD, t).periodStart;
}

type Yuk = { userId: string; templateKey: string; data: SablonVerisi };
const odulHaberleri = (): Yuk[] =>
  gonderilen.mock.calls.map(c => c[0] as Yuk).filter(y => y.templateKey === 'leaderboard_reward');

const toplanan: { gonderici: string; tierName: string }[] = [];

beforeAll(async () => {
  await resetDatabase();
  invalidateBotIdentityCache();
  if (!redisClient.isOpen) await redisClient.connect();
  for (const id of [BIRINCI, IKINCI, LFA_OYUNCU]) await kullanici(id);

  await prisma.item.create({
    data: {
      itemCode: 'APS_MASTER', name: 'APS Master', imageUrl: 'https://example.test/aps.png',
      description: 'test', status: 'ACTIVE', consumable: false,
    },
  });
  await prisma.item.create({
    data: {
      itemCode: 'GOLD', name: 'Gold', imageUrl: 'https://example.test/gold.png',
      description: 'test', status: 'ACTIVE', consumable: true,
    },
  });

  const periodStart = hedefDonem();
  for (const [userId, bestScore] of [[BIRINCI, 900], [IKINCI, 500]] as const) {
    await prisma.mergefallLeaderboard.create({
      data: { userId, periodType: PERIOD, periodStart, bestScore, bestFinishedAt: periodStart, playCount: 1 },
    });
  }
  // Tohumun mergefall/DAILY konfigürasyonunun aynısı (ilk iki kademe).
  await prisma.leaderboardRewardConfig.create({
    data: {
      leaderboardId: BOARD,
      periodType: PERIOD,
      isActive: true,
      tiers: {
        createMany: {
          data: [
            { minRank: 1, maxRank: 1, rewards: [{ type: 'ITEM', amount: 1, itemCode: 'APS_MASTER' }] },
            { minRank: 2, maxRank: 3, rewards: [{ type: 'GOLD', amount: 300 }] },
          ],
        },
      },
    },
  });
}, 120000);

afterAll(async () => {
  if (redisClient.isOpen) await redisClient.del(LFA_KEY).catch(() => undefined);
});

describe('④ gerçek iki gönderici — aynı sözlük', () => {
  it('🔴 ORTAK SERVİS: 1. sıra `Normal · APS Master`, 2. sıra `Basic · 300 Gold` — "#1-1" YOK', async () => {
    const r = await distributeLeaderboardRewards(BOARD, PERIOD, 1);
    expect(r.status).toBe('COMPLETED');

    const yukler = odulHaberleri();
    expect(yukler.map(y => y.userId).sort()).toEqual([BIRINCI, IKINCI].sort());
    const birinci = yukler.find(y => y.userId === BIRINCI)!.data;
    const ikinci = yukler.find(y => y.userId === IKINCI)!.data;

    expect(birinci).toMatchObject({ rank: '1', tierName: 'Normal', itemName: 'APS Master' });
    expect(ikinci).toMatchObject({ rank: '2', tierName: 'Basic', itemName: '300 Gold' });

    // Oyuncunun okuyacağı cümle — gerçek şablon gövdesiyle.
    const tr = NOTIFICATION_TEMPLATES.find(t => t.key === 'leaderboard_reward')!.variants.find(v => v.locale === 'tr-TR')!;
    expect(renderString(tr.body, birinci, 'tr-TR')).toBe('Normal · APS Master envanterine geçti.');
    expect(renderString(tr.title, birinci, 'tr-TR')).toBe('🏆 GÜNLÜK · 1. SIRA');

    for (const y of yukler) toplanan.push({ gonderici: 'servis', tierName: String(y.data.tierName) });
  }, 60000);

  it('🔴 LFA WORKER: 1. sıra `Primal` (değişmedi)', async () => {
    await redisClient.del(LFA_KEY);
    await redisClient.zAdd(LFA_KEY, [{ score: 0, value: `000:${LFA_OYUNCU}` }]);

    const r = await __processLeaderboardRewardsForTest(LFA_KEY, 'Daily', 'DAILY', SIMDI);
    expect(r.rewarded).toBe(1);

    const yukler = odulHaberleri();
    expect(yukler.map(y => y.userId)).toEqual([LFA_OYUNCU]);
    expect(yukler[0].data).toMatchObject({ rank: '1', tierName: 'Primal', itemName: 'APS Master' });

    for (const y of yukler) toplanan.push({ gonderici: 'lfa', tierName: String(y.data.tierName) });
  }, 60000);

  it('🔴 TUTARLILIK: iki göndericinin her tierName\'i AYNI sözlükte, hiçbiri ham aralık değil', () => {
    // VAKUM: iki gönderici de gerçekten konuştu (2 + 1 haber).
    expect(toplanan.map(t => t.gonderici).sort()).toEqual(['lfa', 'servis', 'servis']);
    for (const t of toplanan) {
      expect(`${t.gonderici}:${t.tierName}:${SOZLUK.has(t.tierName)}`).toBe(`${t.gonderici}:${t.tierName}:true`);
      expect(HAM_ARALIK.test(t.tierName)).toBe(false);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ⑤ YEDEK DAL — sınıflanamayan kademe (yalnız P1X) gerçek dağıtımdan geçer.
// ─────────────────────────────────────────────────────────────────────────────
const YEDEK_BOARD = 'minerift';
const YEDEK_BIRINCI = 'kdm-yedek-1';
const YEDEK_IKINCI = 'kdm-yedek-2';
const KADEME_UYARISI = 'leaderboard.reward.kademe_siniflanamadi';

describe('⑤ sınıflanamayan kademe — yedek dal SESSİZ değil', () => {
  beforeAll(async () => {
    const periodStart = hedefDonem();
    for (const [userId, bestScoreMs] of [[YEDEK_BIRINCI, 1000], [YEDEK_IKINCI, 2000]] as const) {
      await kullanici(userId);
      // P1X ödülü `depositFunds`tan geçer — çekirdek + MAIN havuzu şart.
      const core = await prisma.memoryCore.create({ data: { userId, p1xBalance: 0 } });
      await prisma.memoryCorePoolBalance.create({
        data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 0 },
      });
      await prisma.mineriftLeaderboard.create({
        data: {
          userId, periodType: PERIOD, periodStart, bestScoreMs,
          bestScoredAt: periodStart, bestRankInRoom: 1, bestRoomId: 'oda-yedek', playCount: 1,
        },
      });
    }
    await prisma.leaderboardRewardConfig.create({
      data: {
        leaderboardId: YEDEK_BOARD,
        periodType: PERIOD,
        isActive: true,
        tiers: {
          createMany: {
            data: [
              // Yalnız P1X — LFA sözlüğünde karşılığı yok ⇒ sınıflanamaz.
              { minRank: 1, maxRank: 1, rewards: [{ type: 'P1X', amount: 500 }] },
              // P1X + Gold — Gold `Basic`; P1X sınıflamayı bozmaz.
              { minRank: 2, maxRank: 5, rewards: [{ type: 'P1X', amount: 100 }, { type: 'GOLD', amount: 50 }] },
            ],
          },
        },
      },
    });
  }, 60000);

  it('🔴 yalnız-P1X kademesi `#1-1` basar + uyarı TAM BİR KEZ; komşu kademe `Basic`, uyarısız', async () => {
    const uyari = jest.spyOn(logger, 'warn');
    try {
      const r = await distributeLeaderboardRewards(YEDEK_BOARD, PERIOD, 1);
      expect(r).toMatchObject({ status: 'COMPLETED', distributedCount: 2 });

      const yukler = odulHaberleri();
      expect(yukler.map(y => y.userId).sort()).toEqual([YEDEK_BIRINCI, YEDEK_IKINCI].sort());
      const veri = (id: string) => yukler.find(y => y.userId === id)!.data;

      // Kademe UYDURULMAZ: sözlükte karşılığı olmayan ödül eski aralığı taşır.
      expect(veri(YEDEK_BIRINCI)).toMatchObject({ rank: '1', tierName: '#1-1' });
      expect(SOZLUK.has(String(veri(YEDEK_BIRINCI).tierName))).toBe(false);
      // Komşu kademe sınıflanır — yedek dal yalnız sınıflanamayana düşer.
      expect(veri(YEDEK_IKINCI)).toMatchObject({ rank: '2', tierName: 'Basic' });

      // SESSİZ DEĞİL — ve yalnız sınıflanamayan kademe için.
      // winston'un aşırı yüklemesi `mock.calls`u `[object]` diye tipler — çağrı ham okunur.
      const kademeUyarilari = (uyari.mock.calls as unknown[][]).filter(c => c[0] === KADEME_UYARISI);
      expect(kademeUyarilari).toEqual([
        [KADEME_UYARISI, { leaderboardId: YEDEK_BOARD, minRank: 1, maxRank: 1 }],
      ]);
    } finally {
      uyari.mockRestore();
    }
  }, 60000);
});
