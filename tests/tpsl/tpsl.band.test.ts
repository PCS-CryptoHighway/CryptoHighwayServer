/**
 * TP/SL GEÇERLİ BANT — T1..T7.
 *
 * Bant, `calculatePnL` + `isPastLiquidationThreshold`'tan TÜRETİLİR; bu dosya
 * türetmeyi RAKAMLA pinler ve en kritik değişmezi kapar (T7): bandın uçlarında
 * üretilen her değer, kabul kuralından İSTİSNASIZ geçer. Gösterilen sınır ile
 * kabul edilen sınır ayrışamaz.
 *
 * Yön HER YERDE `directionOf`'tan gelir — bu dosyada tek bir ham
 * `side === 'ATTACK'` yorumu YOKTUR (T2 aynalama testi bunu da kanıtlar).
 */
import { Decimal } from '@prisma/client/runtime/library';

import {
  TP_SL_GRID,
  computeTpSlBand,
  formatLevel,
  isWithinStopLossBand,
  isWithinTakeProfitBand,
  liquidationPriceOf,
  stopLossOutOfBandMessage,
  stopLossUnavailableMessage,
  toWireBand,
} from '../../src/features/leverage/activeMission/tp-sl.band';
import { calculatePnL } from '../../src/utils/p1xelScore';
import { isPastLiquidationThreshold } from '../../src/features/leverage/activeMission/liquidation.safety';

const D = (v: number | string) => new Decimal(v);

const pos = (side: 'REINFORCE' | 'ATTACK', entry: number | string, leverage: number) => ({
  side,
  deploymentIndex: D(entry),
  powerMultiplier: leverage,
});

describe('T1 — LONG (REINFORCE) bandı', () => {
  const band = computeTpSlBand(pos('REINFORCE', 100_000, 10))!;

  it('likidasyon = E × (1 − 1/L)', () => {
    expect(band.liquidation.toFixed(6)).toBe(D(90_000).toFixed(6));
  });

  it('bant uçları ızgaraya İÇERİ yuvarlanmış ve kapsayıcı', () => {
    expect(band.stopLossMin!.toFixed(6)).toBe('90000.000001');
    expect(band.stopLossMax!.toFixed(6)).toBe('99999.999999');
    expect(band.takeProfitMin.toFixed(6)).toBe('100000.000001');
    expect(band.takeProfitMax).toBeNull();
    expect(band.stopLossAvailable).toBe(true);
  });

  it('stop odası = 100 / kaldıraç', () => {
    expect(band.stopLossRoomPct.toString()).toBe('10');
  });

  it('likidasyon fiyatı ürünün TEK eşiğiyle tutarlı (türetme kanıtı)', () => {
    // Tam likidasyon fiyatında |pnl| = teminat ⇒ eşik AŞILMIŞ sayılır (`gte`).
    const p = { ...pos('REINFORCE', 100_000, 10), baseEnergy: D(100) } as never;
    const pnl = calculatePnL(p, band.liquidation);
    expect(isPastLiquidationThreshold(pnl, D(100))).toBe(true);
    // Bir ızgara adımı yukarısı HENÜZ likidasyon değildir ⇒ SL orada durabilir.
    const pnlInside = calculatePnL(p, band.stopLossMin!);
    expect(isPastLiquidationThreshold(pnlInside, D(100))).toBe(false);
  });
});

describe('T2 — SHORT (ATTACK) bandı LONG\'un AYNASIDIR', () => {
  const band = computeTpSlBand(pos('ATTACK', 100_000, 10))!;

  it('likidasyon = E × (1 + 1/L)', () => {
    expect(band.liquidation.toFixed(6)).toBe(D(110_000).toFixed(6));
  });

  it('bant uçları aynalanmış', () => {
    expect(band.stopLossMin!.toFixed(6)).toBe('100000.000001');
    expect(band.stopLossMax!.toFixed(6)).toBe('109999.999999');
    expect(band.takeProfitMin.toFixed(6)).toBe('0.000001');
    expect(band.takeProfitMax!.toFixed(6)).toBe('99999.999999');
  });

  it('yön `directionOf`\'tan gelir: ATTACK ⇒ SHORT (donuk tel kelimesi DEĞİL)', () => {
    expect(band.direction).toBe('SHORT');
    expect(computeTpSlBand(pos('REINFORCE', 100_000, 10))!.direction).toBe('LONG');
    // Bozuk/yabancı enum ⇒ tahmin YOK.
    expect(computeTpSlBand({ ...pos('REINFORCE', 100, 1), side: 'LONG' })).toBeNull();
    expect(liquidationPriceOf({ ...pos('REINFORCE', 100, 1), side: 'WAT' })).toBeNull();
  });
});

describe('T3 — 11011x: bant DAR ama BOŞ DEĞİL', () => {
  const band = computeTpSlBand(pos('REINFORCE', 100_000, 11011))!;

  it('stopLossRoomPct TAM olarak 100/L', () => {
    expect(band.stopLossRoomPct.toString()).toBe(D(100).div(11011).toString());
    expect(band.stopLossRoomPct.lt(0.01)).toBe(true);
  });

  it('bant temsil edilebilir ⇒ STOP_LOSS_UNAVAILABLE DÖNMEZ', () => {
    expect(band.stopLossAvailable).toBe(true);
    const width = band.stopLossMax!.minus(band.stopLossMin!);
    expect(width.gt(0)).toBe(true);
    // BTC@100.000 için oda ≈ 9,08 $ — dar, ama 6 basamakta temsil edilebilir.
    expect(Number(band.entry.div(11011).toFixed(2))).toBeCloseTo(9.08, 2);
  });
});

describe('T4 — bandın GERÇEKTEN boş olduğu sentetik senaryo', () => {
  // Boşluk için E/L < 2g gerekir. 3 coin kapsamında ERİŞİLEMEZ (E < 0,022
  // olurdu); bu yüzden sentetik. Kapı yine de sunucuda durur.
  const band = computeTpSlBand(pos('REINFORCE', '0.01', 11011))!;

  it('stopLossAvailable = false ve sınırlar null', () => {
    expect(band.stopLossAvailable).toBe(false);
    expect(band.stopLossMin).toBeNull();
    expect(band.stopLossMax).toBeNull();
    expect(isWithinStopLossBand(band, D('0.009'))).toBe(false);
  });

  it('mesaj kaldıracı ve yüzdeyi RAKAMLA taşır — simülasyon damgası YOK', () => {
    const msg = stopLossUnavailableMessage(band);
    expect(msg).toContain('11011x');
    expect(msg).toContain('%');
    // 2026-12-03 Reader hükmü (HUKUM-DEFTERI DOKUNULMAZ 7, a4f27c0): oyun
    // yüzeyinde SIMULATED/simülasyon damgası yok; "gerçek para yok" bilgisi
    // TEK yerde (ilk açılış + Ayarlar › Yasal + mağaza açıklaması). Bu iddia
    // eskiden 'in this simulation' künyesinin VARLIĞINI çiviliyordu — artık
    // YOKLUĞUNU çiviler. Cümle BU pozisyonu anlatmaya devam eder.
    expect(msg.toLowerCase()).not.toContain('simulation');
    expect(msg).toContain('liquidation IS your stop');
  });
});

describe('T5 — kapsayıcı sınırlar tam kabul, bir ızgara dışı ret', () => {
  const band = computeTpSlBand(pos('REINFORCE', 100_000, 10))!;

  it('slMin / slMax / tpMin TAM olarak kabul edilir', () => {
    expect(isWithinStopLossBand(band, band.stopLossMin!)).toBe(true);
    expect(isWithinStopLossBand(band, band.stopLossMax!)).toBe(true);
    expect(isWithinTakeProfitBand(band, band.takeProfitMin)).toBe(true);
  });

  it('bir g dışarısı reddedilir', () => {
    expect(isWithinStopLossBand(band, band.stopLossMin!.minus(TP_SL_GRID))).toBe(false);
    expect(isWithinStopLossBand(band, band.stopLossMax!.plus(TP_SL_GRID))).toBe(false);
    expect(isWithinTakeProfitBand(band, band.takeProfitMin.minus(TP_SL_GRID))).toBe(false);
  });

  it('mesaj İKİ sınır rakamını da taşır', () => {
    const msg = stopLossOutOfBandMessage(band);
    expect(msg).toContain(formatLevel(band.stopLossMin!));
    expect(msg).toContain(formatLevel(band.stopLossMax!));
    expect(msg).toContain('LONG');
  });
});

describe('T6 — likidasyon fiyatının KENDİSİ SL olarak reddedilir', () => {
  it('LONG', () => {
    const band = computeTpSlBand(pos('REINFORCE', 100_000, 10))!;
    expect(isWithinStopLossBand(band, band.liquidation)).toBe(false);
  });
  it('SHORT', () => {
    const band = computeTpSlBand(pos('ATTACK', 100_000, 10))!;
    expect(isWithinStopLossBand(band, band.liquidation)).toBe(false);
  });
});

describe('T7 — bant ile kabul kuralı AYNI modülden: ayrışma kapanı', () => {
  const cases: Array<['REINFORCE' | 'ATTACK', number, number]> = [
    ['REINFORCE', 100_000, 10],
    ['REINFORCE', 140, 3],
    ['REINFORCE', 3_000, 1],
    ['ATTACK', 100_000, 10],
    ['ATTACK', 140, 7],
    ['ATTACK', 3_000, 11011],
  ];

  it('bant içinde üretilen 200 rastgele değer İSTİSNASIZ kabul edilir', () => {
    for (const [side, entry, leverage] of cases) {
      const band = computeTpSlBand(pos(side, entry, leverage))!;
      for (let i = 0; i < 200; i++) {
        if (band.stopLossAvailable) {
          const span = band.stopLossMax!.minus(band.stopLossMin!);
          const v = band.stopLossMin!
            .plus(span.mul(Math.random()))
            .toDecimalPlaces(6, Decimal.ROUND_FLOOR);
          const clamped = Decimal.max(band.stopLossMin!, Decimal.min(band.stopLossMax!, v));
          expect(isWithinStopLossBand(band, clamped)).toBe(true);
        }
        const tpMax = band.takeProfitMax ?? band.takeProfitMin.plus(1_000);
        const tpSpan = tpMax.minus(band.takeProfitMin);
        const tv = band.takeProfitMin
          .plus(tpSpan.mul(Math.random()))
          .toDecimalPlaces(6, Decimal.ROUND_FLOOR);
        const tpClamped = Decimal.max(band.takeProfitMin, Decimal.min(tpMax, tv));
        expect(isWithinTakeProfitBand(band, tpClamped)).toBe(true);
      }
    }
  });

  it('MESAJDAKİ rakam da kabul edilir — 2 basamağa yuvarlanmış sınır YOK', () => {
    // FIX: `109999.999999` → "110,000.00" gibi bir gösterim bandın DIŞINDA bir
    // sayı basar; oyuncu onu geri yazınca 400 alır. Sınır metni TAM basılır.
    for (const [side, entry, leverage] of cases) {
      const band = computeTpSlBand(pos(side, entry, leverage))!;
      if (!band.stopLossAvailable) continue;
      for (const edge of [band.stopLossMin!, band.stopLossMax!]) {
        const printed = formatLevel(edge).replace(/,/g, '');
        expect(isWithinStopLossBand(band, D(printed))).toBe(true);
      }
      const printedTp = formatLevel(band.takeProfitMin).replace(/,/g, '');
      expect(isWithinTakeProfitBand(band, D(printedTp))).toBe(true);
    }
  });
});

describe('tel bandı — `liquidationPrice` artık SABİT null DEĞİL', () => {
  it('LONG: gösterim likidasyonu bandın DIŞINA yuvarlanır', () => {
    const band = computeTpSlBand(pos('REINFORCE', 100_000, 3))!;
    const wire = toWireBand(band);
    expect(D(wire.liquidationPrice).lt(band.stopLossMin!)).toBe(true);
    expect(wire.fillIsTickPrice).toBe(true);
    expect(wire.direction).toBe('LONG');
  });

  it('SHORT: gösterim likidasyonu bandın ÜSTÜNDE kalır', () => {
    const band = computeTpSlBand(pos('ATTACK', 100_000, 3))!;
    const wire = toWireBand(band);
    expect(D(wire.liquidationPrice).gt(band.stopLossMax!)).toBe(true);
  });

  it('L = 1 LONG ⇒ likidasyon 0, bant neredeyse tüm alt eksen', () => {
    const band = computeTpSlBand(pos('REINFORCE', 100, 1))!;
    expect(band.liquidation.toFixed(6)).toBe('0.000000');
    expect(band.stopLossMin!.toFixed(6)).toBe('0.000001');
    expect(band.stopLossMax!.toFixed(6)).toBe('99.999999');
    expect(band.stopLossAvailable).toBe(true);
  });
});
