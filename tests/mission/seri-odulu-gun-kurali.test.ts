/**
 * SERİ ÖDÜLÜ — "O GÜN ÖDENİR MİYDİ" TEK KURALI (2026-12-03 · onarım S-seri)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * Telafi betiği ve salt-okur sayım betiği "o gün misafirdi"yi ayrı ayrı ve
 * GÜN SINIRIYLA kesiyordu (`linkedAt ≥ gün + 1 gün`). Aynı gün önce misafirken
 * oynayıp SONRA bağlanan oyuncunun günü "uygun" görünüyordu; canlı hat o
 * zincirde misafiri gördüğü için o günü hiç ödemezdi → telafi fazla öderdi.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 *  Z1 İlk zincir anı = sıralama satırının en erken izi (createdAt ile
 *     bestScoredAt'in küçüğü); alan seçilmemişse BAĞIRIR.
 *  Z2 Misafirlik o günün ilk zincir anına göre: zincir ≤ linkedAt → ödenmez;
 *     zincir > linkedAt → ödenir (gün sınırı hakkı kesmez).
 *  Z3 Uygunluk ödülün TEK predikatıyla aynı (`isDailyStreakRewardEligible`).
 *  Z4 İki betik de kuralı BU dosyadan okur; kendi kopyasını yazmaz, gereken
 *     alanları seçer. (Dosya yolları test dosyasının konumundan kurulur —
 *     `process.cwd()` ana depoyu gösterebilir, dalı değil.)
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { ilkZincirAni, seriGunuUygunlugu } from '../../src/features/mission/seri-odulu-gun-kurali';
import { isDailyStreakRewardEligible } from '../../src/features/mission/mission.progress.service';

const KOK = path.join(__dirname, '../..');
const t = (iso: string) => new Date(iso);
const kisi = (o: Partial<{ id: string; isBot: boolean; isGuest: boolean; linkedAt: Date | null; isVerified: boolean }> = {}) => ({
  id: 'oyuncu-1',
  isBot: false,
  isGuest: false,
  linkedAt: null as Date | null,
  isVerified: true,
  ...o,
});

describe('Z1 · ilk zincir anı', () => {
  it('en iyi zincirin anı satırın doğuşundan önceyse O okunur (kuyruk gecikmesi zincir anını kaydırmaz)', () => {
    expect(
      ilkZincirAni({ createdAt: t('2031-03-01T10:01:00.000Z'), bestScoredAt: t('2031-03-01T10:00:00.000Z') }).toISOString(),
    ).toBe('2031-03-01T10:00:00.000Z');
  });

  it('en iyi zincir günün ilerisindeyse satırın doğuşu okunur', () => {
    expect(
      ilkZincirAni({ createdAt: t('2031-03-01T09:00:00.050Z'), bestScoredAt: t('2031-03-01T18:00:00.000Z') }).toISOString(),
    ).toBe('2031-03-01T09:00:00.050Z');
    expect(ilkZincirAni({ createdAt: t('2031-03-01T09:00:00.050Z'), bestScoredAt: null }).toISOString()).toBe(
      '2031-03-01T09:00:00.050Z',
    );
  });

  it('🔴 alan seçilmemişse BAĞIRIR — eksik veriyle sessizce gevşemez', () => {
    expect(() => ilkZincirAni({ createdAt: t('2031-03-01T09:00:00.000Z') } as never)).toThrow(/bestScoredAt/);
  });
});

describe('Z2 + Z3 · o gün uygun muydu', () => {
  const zincir = t('2031-03-01T10:00:00.000Z');

  it('kullanıcı yok · bot (bayrak ya da kimlik öneki) · ödül predikatı', () => {
    expect(seriGunuUygunlugu(undefined, zincir)).toBe('kullanici-yok');
    expect(seriGunuUygunlugu(kisi({ isBot: true }), zincir)).toBe('bot');
    expect(seriGunuUygunlugu(kisi({ id: 'bot_7' }), zincir)).toBe('bot');
    expect(seriGunuUygunlugu(kisi({ isGuest: true, isVerified: false }), zincir)).toBe('uygun-degil');
    expect(seriGunuUygunlugu(kisi({ linkedAt: t('2031-02-01T00:00:00.000Z'), isVerified: false }), zincir)).toBe(
      'uygun-degil',
    );
    // Eski hesap (hiç misafir olmamış, linkedAt yok): doğrulanmışlık sorulmaz — regresyon yok.
    expect(seriGunuUygunlugu(kisi({ isVerified: false }), zincir)).toBeNull();
  });

  it('🔴 aynı gün önce oynayıp SONRA bağlanan o gün misafirdi → ödenmez', () => {
    expect(seriGunuUygunlugu(kisi({ linkedAt: t('2031-03-01T14:00:00.000Z') }), zincir)).toBe('o-gun-misafirdi');
    // Ertesi gün bağlanan da (eski kuralın yakaladığı tek hâl) yine yakalanır.
    expect(seriGunuUygunlugu(kisi({ linkedAt: t('2031-03-02T12:00:00.000Z') }), zincir)).toBe('o-gun-misafirdi');
    // Eşitlik: belirsizse ödenmez.
    expect(seriGunuUygunlugu(kisi({ linkedAt: zincir }), zincir)).toBe('o-gun-misafirdi');
  });

  it('🔴 aynı gün önce bağlanıp SONRA oynayan uygundur — gün sınırı hakkı kesmez', () => {
    expect(seriGunuUygunlugu(kisi({ linkedAt: t('2031-03-01T08:00:00.000Z') }), zincir)).toBeNull();
    expect(seriGunuUygunlugu(kisi({ linkedAt: t('2031-03-01T09:59:59.999Z') }), zincir)).toBeNull();
  });

  it('🔴 Z3 ödül predikatının İKİZİ DEĞİL, kendisi: 8 bileşimin hepsinde canlı hatla aynı karar', () => {
    const sonra = t('2031-03-01T10:00:00.000Z');
    const once = t('2031-02-01T00:00:00.000Z');
    let sayac = 0;
    for (const isGuest of [false, true]) {
      for (const linkedAt of [null, once]) {
        for (const isVerified of [false, true]) {
          const k = kisi({ isGuest, linkedAt, isVerified });
          expect([isGuest, linkedAt, isVerified, seriGunuUygunlugu(k, sonra) === null]).toEqual([
            isGuest,
            linkedAt,
            isVerified,
            isDailyStreakRewardEligible({ isGuest, linkedAt, isVerified }),
          ]);
          sayac += 1;
        }
      }
    }
    expect(sayac).toBe(8); // vakum: döngü gerçekten koştu
  });

  it('🔴 alan seçilmemişse BAĞIRIR (düz JS çağıranı select\'ten alan düşürürse)', () => {
    const { isBot: _atla, ...isBotsuz } = kisi();
    expect(() => seriGunuUygunlugu(isBotsuz as never, zincir)).toThrow(/isBot/);
  });
});

/** Yorumları söker — yorumda geçen bir çağrı "kullanılıyor" sayılmasın. */
function koduAyikla(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(l => {
      const i = l.indexOf('//');
      if (i < 0) return l;
      const once = l.slice(0, i);
      return (once.match(/'/g) ?? []).length % 2 === 1 ? l : once;
    })
    .join('\n');
}

const say = (metin: string, aranan: string | RegExp): number =>
  typeof aranan === 'string' ? metin.split(aranan).length - 1 : (metin.match(new RegExp(aranan, 'g')) ?? []).length;

describe('Z4 · iki betik aynı kuraldan okur', () => {
  const KURAL = path.join(KOK, 'src/features/mission/seri-odulu-gun-kurali.ts');
  const SAYIM = path.join(KOK, 'tools/prod-yaz/seri-odulu-kayip-oku.js');
  const TELAFI = path.join(KOK, 'scripts/telafi-seri-odulu.ts');
  const sayim = koduAyikla(fs.readFileSync(SAYIM, 'utf-8'));
  const telafi = koduAyikla(fs.readFileSync(TELAFI, 'utf-8'));

  it('VAKUM: üç dosya da okundu, yorum sökücü kör değil', () => {
    expect(sayim).toMatch(/SET TRANSACTION READ ONLY/);
    expect(telafi).toMatch(/applyMutationTx/);
    expect(koduAyikla("// seriGunuUygunlugu(u, z)")).not.toMatch(/seriGunuUygunlugu/);
    expect(fs.readFileSync(KURAL, 'utf-8')).toMatch(/export function seriGunuUygunlugu/);
  });

  it('🔴 salt-okur sayım kuralı DİST\'TEN okur (kaynağı bu dosya) — kendi kopyası yok', () => {
    const yol = '/home/ubuntu/CryptoHighwayServer/dist/features/mission/seri-odulu-gun-kurali';
    const istekler = Array.from(sayim.matchAll(/require\('\/home\/ubuntu\/CryptoHighwayServer\/dist\/([^']+)'\)/g)).map(m => m[1]);
    expect(istekler.filter(i => i === 'features/mission/seri-odulu-gun-kurali')).toHaveLength(1);
    // dist yolu kaynağa eşlenir: derlenince bu dosya oraya düşer.
    expect(fs.existsSync(path.join(KOK, 'src', `${yol.split('/dist/')[1]}.ts`))).toBe(true);
    expect(say(sayim, 'seriGunuUygunlugu(')).toBe(1);
    expect(say(sayim, 'ilkZincirAni(')).toBe(1);
    // Kendi uygunluk mantığı yok: bu alanlar yalnız `select`te geçer.
    for (const alan of ['linkedAt', 'isGuest', 'isVerified']) expect([alan, say(sayim, alan)]).toEqual([alan, 1]);
    expect(say(sayim, "'bot_'")).toBe(0);
  });

  it('🔴 sayım kuralın istediği alanları SEÇER (eksik alan kuralı sessizce gevşetmez)', () => {
    expect(say(sayim, /select:\s*\{[^}]*\bcreatedAt: true[^}]*\bbestScoredAt: true[^}]*\}/)).toBe(1);
    expect(say(sayim, /select:\s*\{[^}]*\bisBot: true[^}]*\blinkedAt: true[^}]*\bisVerified: true[^}]*\}/)).toBe(1);
  });

  it('salt-okur sayım sözdizimi geçerli (sunucuda `node -` ile koşar)', () => {
    const r = spawnSync(process.execPath, ['--check', SAYIM], { encoding: 'utf-8' });
    expect([r.status, r.stderr]).toEqual([0, '']);
  });

  it('🔴 telafi betiği de aynı kuraldan okur — kendi kopyası yok', () => {
    expect(say(telafi, /from '\.\.\/src\/features\/mission\/seri-odulu-gun-kurali'/)).toBe(1);
    expect(say(telafi, 'seriGunuUygunlugu(')).toBe(1);
    expect(say(telafi, 'ilkZincirAni(')).toBe(1);
    expect(say(telafi, 'linkedAt')).toBe(1); // yalnız select
    expect(say(telafi, /select:\s*\{[^}]*\bcreatedAt: true[^}]*\bbestScoredAt: true[^}]*\}/)).toBe(1);
  });
});
