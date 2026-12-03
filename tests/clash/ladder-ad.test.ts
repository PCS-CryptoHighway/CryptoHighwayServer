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
 * ═══ ÇÖZÜM — ŞEKİL `/leaderboards` İLE AYNI (şef kararı, onarım 2026-12-03) ═
 *   Satıra EK iki alan: HAM `name` (null olabilir) + `username` —
 *   `leaderboard.service` `mapRow`daki `name: row.user.name ?? null,
 *   username: row.user.username` ile birebir. İstemci `name ?? username`
 *   basar (iOS `RankUserScore` emsali). Sunucu "görünen ad" HESAPLAMAZ:
 *   ilk sürüm `name`e hesaplanmış görünen adı koyuyordu — aynı adlı alan
 *   `/leaderboards`ta ham, burada hesaplanmış olurdu (iki uç, iki anlam;
 *   iOS okumaya başlayınca anlam donar). Eski alanlar aynen — bugünkü
 *   istemci yeni alanları yok sayar. İstemcinin adı basması sonraki iOS
 *   turunun işi.
 *
 * ═══ NE ÇİVİLER ═══════════════════════════════════════════════════════════
 *  ① HAM şekil: adı olan → `name` adı · adı olmayan → `name: null` · boşluk
 *     ad → olduğu gibi (`/leaderboards` da kırpmaz) · `username` HER satırda.
 *  ② 🔴 MİSAFİR — GERÇEK yaratılış yolundan (`createGuestUser`): satırda
 *     `name: null`, `username` sunucunun kod adı ⇒ istemci KOD ADI basar.
 *     (Bir gün misafire sabit bir `name` yazılırsa tüm misafirler aynı adla
 *     görünürdü — bu test o gün kırmızı yanar.)
 *  ③ Geriye uyum: eski alanlar ve değerleri aynen, sıra (puan ↓) aynen,
 *     `user` ilişkisi yanıta SIZMAZ (anahtar kümesi tam çivili).
 *  ④ İstemcinin basacağı ad (`name ?? username`) hiçbir satırda kimliğin
 *     ilk 8 harfi değil.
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
import { getClashLadder } from '../../src/features/clash/clash.service';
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

/** İstemcinin basacağı ad — iOS `RankUserScore` kuralı: boş değilse `name`, yoksa `username`. */
const istemciAdi = (s: { name: string | null; username: string }) =>
  s.name && s.name.length > 0 ? s.name : s.username;

describe('H-clash-3 · sıralama satırı ad taşır — `/leaderboards` şekli', () => {
  it('🔴 ① HAM şekil: adı olan → ad · adı olmayan → null · boşluk ad → olduğu gibi · username her satırda', async () => {
    const satirlar = await getClashLadder();
    const ad = (id: string) => {
      const s = satirlar.find(x => x.userId === id)!;
      return { name: s.name, username: s.username };
    };
    expect(ad(ADLI)).toEqual({ name: 'Demir Usta', username: 'ladder_named' });
    expect(ad(ADSIZ)).toEqual({ name: null, username: 'ladder_plain' });
    // `/leaderboards` `mapRow` da kırpmaz — sunucu ham verir, karar istemcinin.
    expect(ad(BOS)).toEqual({ name: '   ', username: 'ladder_blank' });
  });

  it('🔴 ② MİSAFİR — gerçek yaratılış yolu: `name: null` + sunucunun KOD ADI', async () => {
    const satir = await prisma.user.findUniqueOrThrow({ where: { id: MISAFIR_UID } });
    // Doğrulama: misafirde `name` yazılmıyor, `username` kod adı (`still_blade_47` biçimi).
    expect(satir.isGuest).toBe(true);
    expect(satir.name).toBeNull();
    expect(satir.username).toMatch(/^[a-z]+_[a-z]+_\d{2}$/);

    const satirlar = await getClashLadder();
    const m = satirlar.find(s => s.userId === MISAFIR_UID)!;
    expect({ name: m.name, username: m.username }).toEqual({ name: null, username: satir.username });
    expect(istemciAdi(m)).toBe(satir.username);
  });

  it('🔴 ③ geriye uyum: eski alanlar aynen, sıra aynen, `user` sızmaz', async () => {
    const satirlar = await getClashLadder();
    expect(satirlar.map(s => s.userId)).toEqual([ADLI, MISAFIR_UID, ADSIZ, BOS]);
    for (const s of satirlar) {
      expect(Object.keys(s).sort()).toEqual(
        ['draws', 'losses', 'name', 'points', 'retreats', 'userId', 'username', 'wins'],
      );
    }
    expect(satirlar[0]).toEqual({
      userId: ADLI, points: 140, wins: 3, losses: 1, draws: 0, retreats: 0,
      name: 'Demir Usta', username: 'ladder_named',
    });
    expect(satirlar[2]).toMatchObject({ points: 100, wins: 1, losses: 1, draws: 0, retreats: 1 });
  });

  it('④ istemcinin basacağı ad hiçbir satırda kimliğin ilk 8 harfi değil', async () => {
    const satirlar = await getClashLadder();
    expect(satirlar.length).toBe(4);
    for (const s of satirlar) expect(istemciAdi(s)).not.toBe(s.userId.slice(0, 8));
  });

  it('`limit` sözleşmesi bozulmadı (1..100 kıskacı)', async () => {
    expect((await getClashLadder(2)).map(s => s.userId)).toEqual([ADLI, MISAFIR_UID]);
    expect((await getClashLadder(0)).length).toBe(1);
  });
});
