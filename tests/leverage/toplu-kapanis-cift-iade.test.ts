/**
 * TOPLU KAPANIŞ TEMİNATI İKİ KEZ İADE EDİYORDU (2026-08-22)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * `closeAllActiveMissions` açık pozisyonları TRANSACTION'IN DIŞINDA okuyor:
 *     prisma.activeMission.findMany({ where: { userId, status: OPEN } })
 * sonra `processBulkClose` ayrı bir `$transaction` açıyor, iadeyi
 * (`baseEnergy + finalPnl`) yatırıyor ve pozisyonu ŞÖYLE kapatıyordu:
 *     tx.activeMission.update({ where: { id } })        ← status YÜKLEMİ YOK
 *
 * İki eşzamanlı "hepsini kapat" isteği AYNI OPEN kümesini görür. İkisi de
 * iade yatırır; ikincinin `update`i aynı satırı aynı değerlerle yeniden
 * yazar ve BAŞARILI olur — hata yok, iz yok. Teminat açılışta BİR KEZ
 * çekilmişti, İKİ KEZ iade ediliyordu. Pozisyon başına tam
 * `baseEnergy + finalPnl` yoktan para; N eşzamanlı istek = N kat.
 *
 * ⚠ Harvest yolundaki `settledP1x` gibi kendini düzelten bir mahsup bu
 * yolda YOKTUR — ikinci kapanış hiçbir kalıcı iz bırakmaz.
 *
 * ═══ İKİZ KURALI — depo doğru deseni ZATEN BİLİYORDU ══════════════════════
 * Aynı dosyadaki TEKLİ yol (`closeActiveMission`) yüklemi taşıyor:
 *     updateMany({ where: { id, userId, status: OPEN } }) + count===0 → throw
 * Toplu yol ondan ayrı yazılmış ve yüklemi almamıştı. Kusur "bilinmiyordu"
 * değil, "ikizine uygulanmamıştı".
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 İki eşzamanlı toplu kapanış teminatı BİR KEZ iade eder.
 * 2. 🔴 Kaybeden yarış ATLANIR, transaction DÜŞÜRÜLMEZ — tek bir yarış
 *    kaybı yüzünden diğer N-1 kapanışı geri almak bir çıkmaz üretirdi.
 * 3. 🔴 Kapanmayan pozisyon için olay/bildirim/TME üretilmez.
 * 4. 🔴 Atlama SESSİZ değildir (`bulkClose.alreadyClosed`), yani sayılabilir.
 * 5. Kaynakta koşulsuz `update` KALMAZ — yüklem yapısal olarak denetlenir.
 */
jest.mock('bullmq', () => ({
  Queue: class {
    add = jest.fn().mockResolvedValue(undefined);
    addBulk = jest.fn().mockResolvedValue(undefined);
    close = jest.fn().mockResolvedValue(undefined);
  },
  Worker: class {
    on() {
      return this;
    }
    close = jest.fn().mockResolvedValue(undefined);
  },
}));

jest.mock('../../src/core/config/redis', () => ({
  __esModule: true,
  default: { get: jest.fn(), set: jest.fn(), del: jest.fn(), isOpen: false },
  redisOptions: { url: 'redis://localhost:6379' },
  publisher: { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') },
  subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn(), isOpen: false },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: {
    add: jest.fn().mockResolvedValue(undefined),
    // ⚠ `.mockResolvedValue` ŞART: üretim kodu dönüşe `.catch(...)` zinciri
    // kuruyor; çıplak `jest.fn()` `undefined` döndürür ve test kendi
    // kurulumundan patlar (kusur sanılırdı).
    addBulk: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/features/tme/tme.service', () => ({
  tickTme: jest.fn().mockResolvedValue(undefined),
  openStandAttempt: jest.fn().mockResolvedValue(undefined),
  rollTmeDays: jest.fn().mockResolvedValue({ processed: 0, skipped: false }),
  isMovementCloseReason: (r: unknown) => r === 'MANUAL',
}));

import fs from 'fs';
import path from 'path';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import {
  closeAllActiveMissions,
  processBulkClose,
  harvestOpenProfits,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';

const mockedQuoted = getQuotedPrice as jest.Mock;
// Testin KENDİ ağacı (koşu ana klasörden `--rootDir <çalışma ağacı>` ile de başlar; cwd başka bir sürümün kaynağıdır).
const KAYNAK = path.resolve(
  __dirname,
  '../../src/features/leverage/activeMission/activeMission.service.ts',
);

let seq = 0;
const uid = () => `bkc${String(++seq).padStart(3, '0')}${Date.now() % 100000}`.slice(0, 30);

async function kur(teminat = 100, acikSayisi = 1) {
  const id = uid();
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
    },
  });
  // Teminat açılışta ZATEN çekilmiş kabul edilir: havuzda 10.000 − N×teminat.
  const kalan = 10_000 - teminat * acikSayisi;
  const core = await prisma.memoryCore.create({
    data: { userId: id, p1xBalance: kalan, strategyMode: 'BARBELL' },
  });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: kalan, p1xReserved: 0 },
  });
  for (let i = 0; i < acikSayisi; i++) {
    await prisma.activeMission.create({
      data: {
        userId: id,
        symbol: 'BTCUSDT',
        side: 'REINFORCE',
        mode: 'MARKET',
        source: 'MARKETPLACE',
        status: 'OPEN',
        powerMultiplier: 10,
        deploymentIndex: new Decimal(100),
        energyP1x: new Decimal(teminat * 10),
        baseEnergy: new Decimal(teminat),
      },
    });
  }
  return id;
}

async function bakiye(userId: string) {
  const core = await prisma.memoryCore.findUniqueOrThrow({
    where: { userId },
    include: { poolBalances: true },
  });
  return Number(core.poolBalances.find(p => p.pool === 'MAIN')!.p1xBalance);
}

beforeEach(() => {
  // Giriş fiyatı = kapanış fiyatı ⇒ PnL 0 ⇒ iade tam olarak teminat kadar.
  // Tek değişken kuralı: bu suitin konusu KAÇ KEZ iade edildiği, ne kadar
  // iade edildiği değil.
  mockedQuoted.mockResolvedValue({ price: new Decimal(100), source: 'MEASURED' });
});

afterAll(async () => {
  await prisma.$disconnect();
});

/** Bir fonksiyonun gövdesi — SABİT PENCERE DEĞİL, süslü parantez dengesi. */
function fonksiyonGovdesi(imza: string): string {
  const kod = fs
    .readFileSync(KAYNAK, 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(l => {
      const i = l.indexOf('//');
      if (i < 0) return l;
      const once = l.slice(0, i);
      return (once.match(/"/g)?.length ?? 0) % 2 === 1 ? l : once;
    })
    .join('\n');
  const i = kod.indexOf(imza);
  expect(i).toBeGreaterThan(-1);
  const a = kod.indexOf('{', i);
  let derinlik = 0;
  let j = a;
  for (; j < kod.length; j++) {
    if (kod[j] === '{') derinlik++;
    else if (kod[j] === '}') {
      derinlik--;
      if (derinlik === 0) break;
    }
  }
  return kod.slice(a, j + 1);
}

describe('Toplu kapanış — teminat bir kez iade edilir', () => {
  it('🔴 VAKUM KORUMASI: kurulum gerçekten açık pozisyon ve eksik bakiye üretiyor', async () => {
    const u = await kur(100, 1);
    expect(await bakiye(u)).toBe(9_900);
    const acik = await prisma.activeMission.count({ where: { userId: u, status: 'OPEN' } });
    expect(acik).toBe(1);
    // Ve fiyat mock'u gerçekten ÖLÇÜLMÜŞ dönüyor (FALLBACK olsaydı pozisyon
    // hiç işlenmez, test yanlışlıkla "çift ödeme yok" derdi).
    await expect(getQuotedPrice('BTCUSDT')).resolves.toMatchObject({ source: 'MEASURED' });
  }, 30000);

  it('TEK kapanış teminatı iade eder — normal yol bozulmadı', async () => {
    const u = await kur(100, 1);
    let sonuc;
    try {
      sonuc = await closeAllActiveMissions(u);
    } catch (e: any) {
      // eslint-disable-next-line no-console
      const ic = e?.details?.error;
      console.log('GERÇEK HATA:', String(ic?.message ?? ic ?? e?.message).slice(0, 600));
      console.log('YIĞIN:', String(ic?.stack ?? '').split('\n').slice(0, 6).join(' | '));
      throw e;
    }
    expect(sonuc).toHaveLength(1);
    expect(await bakiye(u)).toBe(10_000);
    expect(await prisma.activeMission.count({ where: { userId: u, status: 'OPEN' } })).toBe(0);
  }, 30000);

  it('🔴 İKİ AKIŞ AYNI KÜMEYİ OKUDU — teminat İKİ KEZ iade edilmez', async () => {
    // ⚠ BU TEST ÖNCE `Promise.all` İLE YAZILDI VE MUTASYONU KAÇIRDI (ölçüldü,
    // 2026-08-22): tek pozisyonda iki `$transaction` DB kilidinde sıralandı,
    // yarış penceresi kendiliğinden kapandı ve kusurlu kod YEŞİL geçti. Üç
    // pozisyonluda yakalandı — yani koruma POZİSYON SAYISINA bağlıydı, kurala
    // değil. Zamanlamaya bırakılan test bir güvence değil, bir yalancıdır.
    //
    // Deterministik kurulum: `closeAllActiveMissions`in transaction DIŞINDA
    // yaptığı okumayı BİR KEZ yapıp, aynı diziyi iki akışa veriyoruz. Bu,
    // "iki istek aynı OPEN kümesini gördü" durumunun tam karşılığıdır.
    const u = await kur(100, 1);
    const kume = await prisma.activeMission.findMany({
      where: { userId: u, status: 'OPEN' },
    });
    expect(kume).toHaveLength(1); // 🔴 VAKUM: boş küme her iddiayı geçirir

    const a = await processBulkClose(u, kume, 'CLOSE_ALL');
    const b = await processBulkClose(u, kume, 'CLOSE_ALL'); // ikinci akış

    expect(await bakiye(u)).toBe(10_000); // kusurlu hâlde 10.100
    // İkinci akış hiçbir kapanış RAPOR ETMEZ — olay/bildirim/TME üretilmesin.
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(0);
  }, 30000);

  it('🔴 ÜÇ POZİSYON, İKİ AKIŞ — kat kat iade yok', async () => {
    const u = await kur(100, 3);
    const kume = await prisma.activeMission.findMany({
      where: { userId: u, status: 'OPEN' },
    });
    expect(kume).toHaveLength(3);

    const a = await processBulkClose(u, kume, 'CLOSE_ALL');
    const b = await processBulkClose(u, kume, 'CLOSE_ALL');
    const c = await processBulkClose(u, kume, 'CLOSE_ALL'); // üçüncü akış

    expect(await bakiye(u)).toBe(10_000); // kusurlu hâlde 10.600
    expect(a).toHaveLength(3);
    expect(b).toHaveLength(0);
    expect(c).toHaveLength(0);
  }, 30000);

  it('🔴 ÇOK POZİSYONDA da tek kat — üç pozisyon, iki eşzamanlı istek', async () => {
    const u = await kur(100, 3);
    expect(await bakiye(u)).toBe(9_700);
    const [a, b] = await Promise.all([closeAllActiveMissions(u), closeAllActiveMissions(u)]);
    expect(await bakiye(u)).toBe(10_000); // kusurlu hâlde 10.300
    expect(a.length + b.length).toBe(3);
  }, 30000);

  it('🔴 KAYBEDEN YARIŞ TRANSACTION\'I DÜŞÜRMEZ — çıkmaz yasak', async () => {
    // Tekli yol `throw` eder (tek bir şey ister). Toplu yolda tek bir yarış
    // kaybı yüzünden diğerlerini geri almak "hepsini kapat"ı hiç çalışmayan
    // bir tuşa çevirirdi. İki istek birlikte ÜÇ pozisyonun ÜÇÜNÜ de kapatmalı.
    const u = await kur(100, 3);
    await Promise.all([closeAllActiveMissions(u), closeAllActiveMissions(u)]);
    expect(await prisma.activeMission.count({ where: { userId: u, status: 'OPEN' } })).toBe(0);
    expect(await prisma.activeMission.count({ where: { userId: u, status: 'CLOSED' } })).toBe(3);
  }, 30000);

  // ── HARVEST — aynı kusurun BİREBİR İKİZİ, aynı dosyada ────────────────
  //
  // `harvestOpenProfits` de `actioned:false` kapısını transaction DIŞINDA
  // okuyup KOŞULSUZ yazıyordu. `settledP1x: { increment }` bunu kurtarmaz:
  // mahsup ancak pozisyon KAPANIRSA uygulanır; açık kaldığı sürece fazladan
  // ödenen tutar oyuncunun bakiyesindedir.
  describe('Harvest — aynı kâr iki kez ödenmez', () => {
    it('🔴 VAKUM: kârlı pozisyon gerçekten harvest edilebiliyor', async () => {
      const u = await kur(100, 1);
      mockedQuoted.mockResolvedValue({ price: new Decimal(110), source: 'MEASURED' });
      const r = await harvestOpenProfits(u);
      expect(r.harvested).toBe(1);
      expect(Number(r.totalUsd)).toBeGreaterThan(0);
    }, 30000);

    it('🔴 İKİ EŞZAMANLI HARVEST aynı kârı İKİ KEZ ÖDEMEZ', async () => {
      const u = await kur(100, 1);
      mockedQuoted.mockResolvedValue({ price: new Decimal(110), source: 'MEASURED' });

      const oncesi = await bakiye(u);
      // İki akış da `actioned:false` kümesini görmüş olur (kapı tx dışında).
      const [a, b] = await Promise.all([harvestOpenProfits(u), harvestOpenProfits(u)]);
      const sonrasi = await bakiye(u);

      const odenen = sonrasi - oncesi;
      const kar = Number(a.totalUsd) + Number(b.totalUsd);
      // Bakiyeye giren tutar, RAPOR EDİLEN tutarı aşamaz.
      expect(odenen).toBe(kar);
      // Ve toplam yalnız BİR harvest kadar olmalı.
      expect(a.harvested + b.harvested).toBe(1);

      // `settledP1x` de bir kez artmalı — iki kez artsaydı kapanışta
      // oyuncudan fazladan düşülürdü (kusurun diğer yüzü).
      const poz = await prisma.activeMission.findFirstOrThrow({ where: { userId: u } });
      expect(Number(poz.settledP1x)).toBe(odenen);
      expect(poz.actioned).toBe(true);
    }, 30000);

    it('🔴 HARVEST YAZIMI KOŞULSUZ DEĞİL — yüklem yapısal olarak duruyor', () => {
      const govde = fonksiyonGovdesi('export const harvestOpenProfits');
      expect(govde.length).toBeGreaterThan(800);
      expect(govde).toContain('depositFunds');
      expect(govde).toMatch(/\[isaretlenen\] = await tx\.activeMission\.updateManyAndReturn\(/);
      expect(govde).toMatch(/actioned:\s*false/);
      expect(govde).toMatch(/if \(!isaretlenen\)/);
      expect(govde).not.toMatch(/activeMission\.update\(/);
      expect(govde).toMatch(/harvestOpenProfits\.alreadyHarvested/);
    });
  });

  it('🔴 KAYNAKTA KOŞULSUZ `update` KALMADI — yüklem yapısal olarak duruyor', () => {
    const kod = fs
      .readFileSync(KAYNAK, 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map(l => {
        const i = l.indexOf('//');
        if (i < 0) return l;
        const once = l.slice(0, i);
        return (once.match(/"/g)?.length ?? 0) % 2 === 1 ? l : once;
      })
      .join('\n');

    // `processBulkClose` gövdesi — sabit pencere DEĞİL, süslü parantez dengesi.
    const i = kod.indexOf('const processBulkClose');
    expect(i).toBeGreaterThan(-1);
    const a = kod.indexOf('{', i);
    let derinlik = 0;
    let j = a;
    for (; j < kod.length; j++) {
      if (kod[j] === '{') derinlik++;
      else if (kod[j] === '}') {
        derinlik--;
        if (derinlik === 0) break;
      }
    }
    const govde = kod.slice(a, j + 1);

    // 🔴 VAKUM: gövde gerçekten bulundu mu (boş gövde her kuralı geçirir).
    expect(govde.length).toBeGreaterThan(1500);
    expect(govde).toContain('depositFunds');

    // Koşullu kapatma + yüklem + kazanan kontrolü.
    expect(govde).toMatch(/activeMission\.updateMany\(/);
    expect(govde).toMatch(/status:\s*ActiveMissionStatus\.OPEN/);
    expect(govde).toMatch(/count === 0/);
    // Ve koşulsuz tekil `update(` bu gövdede KALMAMALI.
    expect(govde).not.toMatch(/activeMission\.update\(/);
    // Atlama sessiz değil.
    expect(govde).toMatch(/bulkClose\.alreadyClosed/);
  });
});
