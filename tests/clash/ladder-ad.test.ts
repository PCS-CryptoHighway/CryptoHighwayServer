/**
 * 🔴 CLASH SIRALAMASINDA OYUNCU ADI — kimlik parçası değil (H-clash-3, 2026-12-03).
 *
 * ═══ KUSUR ════════════════════════════════════════════════════════════════
 *   `getClashLadder` yalnız `userId · points · wins · losses · draws ·
 *   retreats` seçiyordu; istemci (`ClashLobbyView` › `siralamaBlogu`) adı
 *   bilmediği için `String(r.userId.prefix(8))` basıyordu. Oyuncu rakibini
 *   bir kimlik parçası olarak görüyordu. (Karede sıralama boştu — kusur veri
 *   gelince görünür.)
 *
 * ═══ ÇÖZÜM ════════════════════════════════════════════════════════════════
 *   Satıra EK alan `name` = `name` doluysa o, değilse `username`
 *   (`gorunenAd`; emsal Vanguard + etkinlik sıralaması). Eski alanlar aynen —
 *   bugünkü istemci yeni alanı yok sayar. İstemcinin adı basması sonraki
 *   iOS turunun işi.
 *
 * ═══ NE ÇİVİLER ═══════════════════════════════════════════════════════════
 *  ① Adı olan oyuncu → adı; adı olmayan → username; boş/boşluk ad → username.
 *  ② 🔴 MİSAFİR — GERÇEK yaratılış yolundan (`createGuestUser`): satırda
 *     `name` yok, `username` sunucunun kod adı ⇒ sıralamada KOD ADI görünür.
 *     (Bir gün misafire sabit bir `name` yazılırsa tüm misafirler aynı adla
 *     görünürdü — bu test o gün kırmızı yanar.)
 *  ③ Geriye uyum: eski alanlar ve değerleri aynen, sıra (puan ↓) aynen,
 *     `user` ilişkisi yanıta SIZMAZ (anahtar kümesi tam çivili).
 *  ④ Hiçbir satırın adı kimliğin ilk 8 harfi değil.
 *
 * ═══ NEDEN BAYRAK KAPISI TAKLİT — ÖLÇÜLDÜ (2026-12-03) ════════════════════
 *   İlk sürüm misafir bayrağını DB'de açıp `feature-flags:all` önbelleğini
 *   siliyordu. O anahtar TEK Redis'te durur ve her izole test kutusu onu
 *   paylaşır: mutasyon sınavı sırasında üç başka çalışma ağacından 9 jest
 *   süreci aynı Redis'e yazıyordu. Bir koşuda başka bir kutunun "misafir
 *   kapalı" seti araya girdi → `createGuestUser` 403 → `beforeAll` düştü →
 *   7/7 kırmızı (L6 tek başına 1/7 — tasarlandığı gibi). Ters yön de vardı:
 *   bu test o anahtara 60 sn "misafir AÇIK" yazıp başkalarının "kapalıyken
 *   403" iddiasını bozabiliyordu.
 *   ⇒ Yalnız BAYRAK KAPISI taklit edilir; yaratılışın kendisi (kod adı
 *   üretimi, `name` yazılmaması, rol + MemoryCore) GERÇEK koşar. Ödül olayı
 *   da taklit: paylaşılan kuyrukta artık iş bırakılmaz.
 */
jest.mock('../../src/features/configuration/feature-flag.service', () => ({
  ...jest.requireActual('../../src/features/configuration/feature-flag.service'),
  evaluateFlagsForUser: jest.fn().mockResolvedValue({ GUEST_ENABLED: { enabled: true } }),
}));
jest.mock('../../src/features/reward/reward.queue', () => ({
  ...jest.requireActual('../../src/features/reward/reward.queue'),
  sendRewardEvent: jest.fn().mockResolvedValue(undefined),
}));

import prisma from '../../src/core/config/db';
import { getClashLadder, gorunenAd } from '../../src/features/clash/clash.service';
import { createGuestUser } from '../../src/features/user/guest.service';
import { resetDatabase } from '../utils/resetDatabase';
import { seed } from '../seed/seed.start';

const ADLI = 'ladder-adli-0001';
const ADSIZ = 'ladder-adsiz-0001';
const BOS = 'ladder-bosad-0001';
const MISAFIR_UID = 'guest_ladder_0000000000000001';

async function kullanici(id: string, username: string, name: string | null) {
  await prisma.user.create({
    data: {
      id,
      username,
      name,
      email: `${id}@cryptohighway.test`,
      provider: 'password',
      platform: 'IOS',
      identities: {},
      status: 'ACTIVE',
    },
  });
}

beforeAll(async () => {
  await resetDatabase();
  // Roller + izinler — misafir yaratılışı `assignRole('USER')`a muhtaç.
  await seed();

  await kullanici(ADLI, 'ladder_named', 'Demir Usta');
  await kullanici(ADSIZ, 'ladder_plain', null);
  await kullanici(BOS, 'ladder_blank', '   ');

  // Bayrak kapısı yukarıda taklit (paylaşılan Redis önbelleği yarışı); yaratılış GERÇEK.
  await createGuestUser({
    uid: MISAFIR_UID,
    provider: 'anonymous',
    platform: 'IOS',
    birthDate: new Date('2000-01-01T00:00:00.000Z'),
  });

  for (const [userId, points, wins, losses, draws, retreats] of [
    [ADLI, 140, 3, 1, 0, 0],
    [MISAFIR_UID, 120, 2, 1, 1, 0],
    [ADSIZ, 100, 1, 1, 0, 1],
    [BOS, 80, 0, 2, 0, 0],
  ] as const) {
    await prisma.clashRank.create({ data: { userId, points, wins, losses, draws, retreats } });
  }
}, 120000);

describe('H-clash-3 · sıralama satırı adı taşır', () => {
  it('🔴 ① adı olan → adı · adı olmayan → username · boş ad → username', async () => {
    const satirlar = await getClashLadder();
    const ad = (id: string) => satirlar.find(s => s.userId === id)?.name;
    expect(ad(ADLI)).toBe('Demir Usta');
    expect(ad(ADSIZ)).toBe('ladder_plain');
    expect(ad(BOS)).toBe('ladder_blank');
  });

  it('🔴 ② MİSAFİR — gerçek yaratılış yolu: sıralamada sunucunun KOD ADI', async () => {
    const satir = await prisma.user.findUniqueOrThrow({ where: { id: MISAFIR_UID } });
    // Doğrulama: misafirde `name` yazılmıyor, `username` kod adı (`still_blade_47` biçimi).
    expect(satir.isGuest).toBe(true);
    expect(satir.name).toBeNull();
    expect(satir.username).toMatch(/^[a-z]+_[a-z]+_\d{2}$/);

    const satirlar = await getClashLadder();
    expect(satirlar.find(s => s.userId === MISAFIR_UID)?.name).toBe(satir.username);
  });

  it('🔴 ③ geriye uyum: eski alanlar aynen, sıra aynen, `user` sızmaz', async () => {
    const satirlar = await getClashLadder();
    expect(satirlar.map(s => s.userId)).toEqual([ADLI, MISAFIR_UID, ADSIZ, BOS]);
    for (const s of satirlar) {
      expect(Object.keys(s).sort()).toEqual(
        ['draws', 'losses', 'name', 'points', 'retreats', 'userId', 'wins'],
      );
    }
    expect(satirlar[0]).toEqual({
      userId: ADLI, points: 140, wins: 3, losses: 1, draws: 0, retreats: 0, name: 'Demir Usta',
    });
    expect(satirlar[2]).toMatchObject({ points: 100, wins: 1, losses: 1, draws: 0, retreats: 1 });
  });

  it('④ hiçbir satırın adı kimliğin ilk 8 harfi değil', async () => {
    const satirlar = await getClashLadder();
    expect(satirlar.length).toBe(4);
    for (const s of satirlar) expect(s.name).not.toBe(s.userId.slice(0, 8));
  });

  it('`limit` sözleşmesi bozulmadı (1..100 kıskacı)', async () => {
    expect((await getClashLadder(2)).map(s => s.userId)).toEqual([ADLI, MISAFIR_UID]);
    expect((await getClashLadder(0)).length).toBe(1);
  });
});

describe('gorunenAd — saf kural', () => {
  it('ad doluysa ad (kenar boşlukları kırpılır)', () => {
    expect(gorunenAd({ name: 'Demir Usta', username: 'u' })).toBe('Demir Usta');
    expect(gorunenAd({ name: '  Ayşe  ', username: 'u' })).toBe('Ayşe');
  });
  it('🔴 ad yok / boş / boşluk → username', () => {
    expect(gorunenAd({ name: null, username: 'still_blade_47' })).toBe('still_blade_47');
    expect(gorunenAd({ name: '', username: 'u1' })).toBe('u1');
    expect(gorunenAd({ name: '   ', username: 'u2' })).toBe('u2');
  });
});
