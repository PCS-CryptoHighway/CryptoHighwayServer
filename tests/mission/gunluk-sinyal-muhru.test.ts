/**
 * GÜNLÜK SİNYAL MÜHRÜ + TUR DEVRİ + STREAK BİRLEŞMESİ (2026-12-02, Reader kararı)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * Reader her gün "çeyrek dakika — sinyali uygula" videosu atacak. Canlıda:
 *  - Tur yalnız SEPETTEN tanınıyordu → sinyal SHORT'tan LONG'a dönse de tur dönmüyor,
 *    Uygula oyuncuyu eski yönde bırakıyordu.
 *  - Aynı sinyalde Uygula "Sinyalleri zaten uygulamışsın" diyordu → ertesi gün basan
 *    oyuncu için hiçbir şey olmuyordu; her gün tıklamanın KARŞILIĞI yoktu.
 *  - Sinyal uygulamak TME streak'ine sayılmıyordu.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. Mühür: günün ilk basışı MÜHÜRLER, ikincisi "zaten" der, ertesi gün yeniden mühürler.
 * 2. Aynı anda N basış = TEK mühür (koşullu tek UPDATE; zamanlamaya bırakılmaz —
 *    sıralı ikinci basış testi koşulun KENDİSİNİ sınar).
 * 3. Tur kimliği yön içerir: yön değişirse kimlik değişir; ham enum (ATTACK/REINFORCE)
 *    aynı yöne düşer.
 * 4. Tur devri: eski tur kapanır, tek bir yeni tur açılır; eşzamanlı devirde de TEK açık tur.
 * 5. Yapısal: NOOP dalları yok; uygulama `REACTION` ile seriye sayar.
 */
jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(async () => {
    const { Decimal } = jest.requireActual('@prisma/client/runtime/library');
    return new Decimal(100);
  }),
}));

import fs from 'fs';
import path from 'path';
import prisma from '../../src/core/config/db';
import { gunlukSinyalMuhru } from '../../src/features/mission/mission.service';
import {
  ensureSignalCycleForSignal,
  signalHashOf,
  yonAnahtari,
} from '../../src/features/mission/mission.cycle.service';

const DAY = 86_400_000;
const olusturulanKullanici: string[] = [];
const olusturulanSinyal: string[] = [];
let oncedenAcikTurlar: string[] = [];

let seq = 0;
async function mkUser(tag: string): Promise<string> {
  seq += 1;
  const id = `muhur${String(seq).padStart(3, '0')}${tag}`.slice(0, 40);
  await prisma.user.create({
    data: {
      id,
      username: id.toLowerCase(),
      email: `${id.toLowerCase()}@cryptohighway.com`,
      name: id,
      identities: { email: [`${id.toLowerCase()}@cryptohighway.com`] },
      provider: 'password',
      platform: 'IOS',
      isVerified: true,
      status: 'ACTIVE',
      isGuest: false,
    },
  });
  olusturulanKullanici.push(id);
  return id;
}

async function mkSinyal(label: string, assets: { symbol: string; percentage: number }[], createdAt: Date) {
  const m = await prisma.mission.create({
    data: {
      truePositionLabel: label,
      currentMarket: 'NEUTRAL',
      marketTrend: 'SIDEWAYS',
      trendValue: 0,
      mediumTermProbability: 'LOW',
      mtpiValue: 0,
      longTermProbability: 'LOW',
      ltpiValue: 0,
      description: 'test',
      createdAt,
      assets: { create: assets },
    },
    include: { assets: true },
  });
  olusturulanSinyal.push(m.id);
  return m;
}

beforeAll(async () => {
  // Tur GLOBALDİR: testin turu dışındaki açık turlar geçici olarak kapatılır, sonra geri açılır.
  const acik = await prisma.missionCycle.findMany({ where: { status: 'OPEN' }, select: { id: true } });
  oncedenAcikTurlar = acik.map(c => c.id);
  if (oncedenAcikTurlar.length) {
    await prisma.missionCycle.updateMany({ where: { id: { in: oncedenAcikTurlar } }, data: { status: 'CLOSED' } });
  }
});

afterAll(async () => {
  const turlar = await prisma.missionCycle.findMany({
    where: { missionId: { in: olusturulanSinyal } },
    select: { id: true },
  });
  await prisma.missionCycle.deleteMany({ where: { id: { in: turlar.map(t => t.id) } } });
  await prisma.mission.deleteMany({ where: { id: { in: olusturulanSinyal } } });
  if (oncedenAcikTurlar.length) {
    await prisma.missionCycle.updateMany({ where: { id: { in: oncedenAcikTurlar } }, data: { status: 'OPEN' } });
  }
  await prisma.userMissionProgress.deleteMany({ where: { userId: { in: olusturulanKullanici } } });
  await prisma.user.deleteMany({ where: { id: { in: olusturulanKullanici } } });
  await prisma.$disconnect();
});

describe('1 — GÜNLÜK MÜHÜR: ilk basış mühürler, ikincisi "zaten", ertesi gün yeniden', () => {
  it('ilerleme satırı YOKKEN bile mühürler (satırı kendisi açar)', async () => {
    const u = await mkUser('yok');
    expect(await prisma.userMissionProgress.findUnique({ where: { userId: u } })).toBeNull();
    expect(await gunlukSinyalMuhru(u)).toBe('MUHURLENDI');
    const p = await prisma.userMissionProgress.findUniqueOrThrow({ where: { userId: u } });
    const n = new Date();
    expect(p.lastSignalSealDate?.getTime()).toBe(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
  });

  it('🔴 aynı gün İKİNCİ basış mühürlemez — koşulun kendisi (sıralı, zamanlama yok)', async () => {
    const u = await mkUser('iki');
    const simdi = new Date('2026-12-02T09:00:00Z');
    expect(await gunlukSinyalMuhru(u, simdi)).toBe('MUHURLENDI');
    expect(await gunlukSinyalMuhru(u, new Date('2026-12-02T23:59:00Z'))).toBe('ZATEN_MUHURLU');
  });

  it('🔴 ertesi UTC gün YENİDEN mühürler — her gün bir gerçek tık', async () => {
    const u = await mkUser('ertesi');
    const g1 = new Date('2026-12-02T23:00:00Z');
    expect(await gunlukSinyalMuhru(u, g1)).toBe('MUHURLENDI');
    expect(await gunlukSinyalMuhru(u, new Date(g1.getTime() + 2 * 3600_000))).toBe('MUHURLENDI'); // 01:00 ertesi gün
  });

  it('🔴 aynı anda 6 basış = TEK mühür', async () => {
    const u = await mkUser('es');
    const sonuclar = await Promise.all(Array.from({ length: 6 }, () => gunlukSinyalMuhru(u)));
    expect(sonuclar.filter(s => s === 'MUHURLENDI')).toHaveLength(1);
    expect(sonuclar.filter(s => s === 'ZATEN_MUHURLU')).toHaveLength(5);
  });
});

describe('3 — TUR KİMLİĞİ YÖN İÇERİR', () => {
  const sepet = [
    { symbol: 'BTCUSD', percentage: 50 },
    { symbol: 'ETHUSD', percentage: 30 },
    { symbol: 'SOLUSD', percentage: 20 },
  ];
  it('VAKUM: aynı sinyal → aynı kimlik (fonksiyon gerçekten çalışıyor)', () => {
    expect(signalHashOf({ truePositionLabel: 'SHORT', assets: sepet })).toBe(
      signalHashOf({ truePositionLabel: 'SHORT', assets: [...sepet].reverse() }),
    );
  });
  it('🔴 yön değişirse kimlik DEĞİŞİR (aynı sepet)', () => {
    expect(signalHashOf({ truePositionLabel: 'SHORT', assets: sepet })).not.toBe(
      signalHashOf({ truePositionLabel: 'LONG', assets: sepet }),
    );
  });
  it('ham enum toleransı: ATTACK=SHORT, REINFORCE=LONG; bilinmeyen boş', () => {
    expect(yonAnahtari('ATTACK')).toBe('SHORT');
    expect(yonAnahtari(' reinforce ')).toBe('LONG');
    expect(yonAnahtari(null)).toBe('');
    expect(signalHashOf({ truePositionLabel: 'ATTACK', assets: sepet })).toBe(
      signalHashOf({ truePositionLabel: 'SHORT', assets: sepet }),
    );
  });
  it('sepet değişirse kimlik değişir', () => {
    expect(signalHashOf({ truePositionLabel: 'SHORT', assets: sepet })).not.toBe(
      signalHashOf({ truePositionLabel: 'SHORT', assets: [{ symbol: 'BTCUSD', percentage: 100 }] }),
    );
  });
});

describe('4 — TUR DEVRİ (gerçek DB)', () => {
  const sepet = [
    { symbol: 'BTCUSD', percentage: 50 },
    { symbol: 'ETHUSD', percentage: 50 },
  ];
  it('🔴 aynı sepet, yön değişti → eski tur KAPANIR, yeni tek tur açılır; tekrar çağrı yeni tur açmaz', async () => {
    const t0 = new Date(Date.now() - 2 * DAY);
    const dun = await mkSinyal('SHORT', sepet, t0);
    const tur1 = await ensureSignalCycleForSignal(dun);
    expect(tur1.signalHash).toBe(signalHashOf(dun));

    const bugun = await mkSinyal('LONG', sepet, new Date(t0.getTime() + DAY));
    const tur2 = await ensureSignalCycleForSignal(bugun);
    expect(tur2.id).not.toBe(tur1.id);
    expect((await prisma.missionCycle.findUniqueOrThrow({ where: { id: tur1.id } })).status).toBe('CLOSED');

    const tekrar = await ensureSignalCycleForSignal(bugun);
    expect(tekrar.id).toBe(tur2.id);
    expect(await prisma.missionCycle.count({ where: { status: 'OPEN' } })).toBe(1);
  });

  it('🔴 aynı sinyal, AYNI yön ertesi gün → tur DÖNMEZ (mühür dalı devreye girer)', async () => {
    const acik = await prisma.missionCycle.findFirstOrThrow({ where: { status: 'OPEN' } });
    const ayni = await mkSinyal('LONG', sepet, new Date());
    const tur = await ensureSignalCycleForSignal(ayni);
    expect(tur.id).toBe(acik.id);
  });

  it('🔴 eşzamanlı devir: 4 Uygula aynı anda yeni sinyali görür → TEK açık tur', async () => {
    const yeni = await mkSinyal('SHORT', [{ symbol: 'SOLUSD', percentage: 100 }], new Date());
    const sonuc = await Promise.allSettled(Array.from({ length: 4 }, () => ensureSignalCycleForSignal(yeni)));
    // Kilit sıraya sokar: kazanan devreder, diğerleri kilitten sonra YENİDEN OKUYUP aynı
    // yeni turu bulur. Aynı sinyali gören oyuncu ASLA hata görmez (409 yalnız BAŞKA bir
    // sinyale devir yarışında). Mutasyon M3 (yeniden okuma silindi) burada kırmızı olmalı.
    const basarili = sonuc.filter(s => s.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>[];
    expect(basarili).toHaveLength(4);
    expect(new Set(basarili.map(b => b.value.id)).size).toBe(1);
    expect(await prisma.missionCycle.count({ where: { status: 'OPEN' } })).toBe(1);
  });
});

describe('5 — YAPISAL: uygulama mühürler ve seriye sayar', () => {
  const ham = fs.readFileSync(path.join(process.cwd(), 'src/features/mission/mission.service.ts'), 'utf-8');
  const kod = ham
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(l => (l.indexOf('//') < 0 ? l : l.slice(0, l.indexOf('//'))))
    .join('\n');
  const bas = kod.indexOf('export const executeSignal');
  const govde = kod.slice(bas, kod.indexOf('export const applySignal', bas));

  it('VAKUM: executeSignal gövdesi bulundu, yorumlar söküldü', () => {
    expect(bas).toBeGreaterThan(-1);
    expect(govde.length).toBeGreaterThan(2000);
    expect(kod).not.toMatch(/KAPATILAN KUSUR|GÜNLÜK MÜHÜR \(2026/);
  });
  it('🔴 "zaten uygulamışsın" NOOP dalları yok; tur bugünün sinyalinden kurulur', () => {
    expect(govde).not.toMatch(/NOOP_ALREADY_APPLIED|NOOP_FOLLOWING/);
    expect(govde).not.toMatch(/ensureSignalCycleFromCurrentSignal/);
    expect(govde.match(/ensureSignalCycleForSignal\(signal\)/g)).toHaveLength(1);
  });
  it('🔴 üç başarı dalının ÜÇÜ de mühürler ve seriye sayar (satış · eylemli · mühür)', () => {
    expect(govde.match(/gunlukSinyalMuhru\(userId\)/g)).toHaveLength(3);
    expect(govde.match(/sinyaliSeriyeSay\(userId\)/g)).toHaveLength(3);
    expect(kod).toMatch(/recordActivity\(userId, 'REACTION', 0\)/);
  });
});
