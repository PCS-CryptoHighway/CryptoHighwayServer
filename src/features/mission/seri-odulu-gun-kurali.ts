/**
 * SERİ ÖDÜLÜ — "O GÜN ÖDENİR MİYDİ" TEK KURALI (2026-12-03 · onarım S-seri)
 *
 * ═══ KİM SORAR ══════════════════════════════════════════════════════════
 * Geçmiş bir günün seri ödülünü soran İKİ betik, bu dosyadan okur:
 *   · `scripts/telafi-seri-odulu.ts`          — telafi (varsayılan kuru; --uygula yazar)
 *   · `tools/prod-yaz/seri-odulu-kayip-oku.js` — salt-okur sayım (dist'ten `require`)
 * Kural ikisinde AYRI yazılıydı ve ikisi aynı boşluğu taşıyordu. İkiz kopyada
 * biri düzeltilince öteki eski kuralı uygulamaya devam eder
 * ([[feedback-ikiz-ekran]]) — bu yüzden TEK yerde, burada.
 *
 * ═══ KAPATILAN BOŞLUK ═══════════════════════════════════════════════════
 * Eski karar "o gün misafirdi"yi yalnız `linkedAt ≥ gün + 1 gün` iken veriyordu,
 * yani hesap ancak GÜN BİTTİKTEN SONRA bağlandıysa. Sık yol başka: oyuncu
 * misafirken LFA zinciri kapatır, hesabını AYNI GÜN bağlar (`guest.service`
 * aynı kimlikte isGuest=false · isVerified=true · linkedAt=şimdi yazar). Canlı
 * ödeme hattı o zincirde misafiri görür ve ödemez (misafir doktrini 2026-08-11:
 * seri ilerler, para ödenmez); günün sonraki zinciri "ilk" değildir, o da
 * ödemez. Eski karar o günü "ödenmemiş + uygun" sayıp ÖDÜYORDU.
 *
 * ═══ KURAL ═════════════════════════════════════════════════════════════
 * Misafirlik GÜN SINIRINA göre değil o günün İLK ZİNCİR ANINA göre okunur,
 * çünkü canlı hat kararı tam o anda verir (`recordActivity` →
 * `isDailyStreakRewardEligible`):
 *   ilk zincir anı ≤ linkedAt → o zincirde misafirdi → ÖDENMEZ ('o-gun-misafirdi')
 *   ilk zincir anı > linkedAt → bağlıydı → öteki kapılar geçerse ödenir
 * Eşitlikte ödenmez: belirsizse ödenmez. Gün sınırı ise ÖDENMESİ GEREKENİ
 * keserdi: sabah bağlanıp öğleden sonra (önce sinyal, sonra LFA) oynayan
 * oyuncunun o günkü ödülü hakkıdır.
 *
 * ═══ ZİNCİR ANI NEREDEN ════════════════════════════════════════════════
 * O günün `LfaLeaderboard` DAILY satırı iki iz taşır:
 *   · `bestScoredAt` — `lfa.socket.ts`te `recordActivity`den hemen ÖNCE alınan
 *     `scoredAt`; günün en iyi zincirinin anı (tek zincirli günde ilk zincirin
 *     kendisi).
 *   · `createdAt` — satırı doğuran sıralama işinin (BullMQ) işlendiği an.
 * İkisi de gerçek ilk zincirden ÖNCE olamaz; küçüğü en sıkı tahmindir.
 * Emin olmadığım: gerçek ilk zincir bu tahminden en çok kuyruk gecikmesi kadar
 * önce olabilir (olağan akışta milisaniye); hesap TAM o aralıkta bağlandıysa
 * karar yanılabilir.
 *
 * ═══ DOĞRULANMIŞLIK ═════════════════════════════════════════════════════
 * `isVerified`in değiştiği an şemada tutulmaz; bugünkü değer okunur. Bugünkü
 * bağlama yolu (`guest.service`) isVerified=true'yu linkedAt ile AYNI yazımda
 * yazar, yani bağlanmış hesapta bağlanma anı doğrulanma anıdır.
 *
 * ═══ GİRDİ DENETİMİ ═════════════════════════════════════════════════════
 * Sayım betiği düz JS'tir; tip denetimi yok. Bir alan `select`ten düşerse
 * `undefined` sessizce "yok" gibi okunur ve kural fark ettirmeden gevşer
 * (ör. `bestScoredAt` düşerse yalnız `createdAt` kalır). Bu yüzden eksik alan
 * BAĞIRIR (hata) — sessiz eski kural yok.
 */
import { isRewardEligible } from '../user/account-link.guard';
import { BOT_ID_PREFIX } from '../bots/bot.identity';

export type SeriGunuSebebi = 'kullanici-yok' | 'bot' | 'uygun-degil' | 'o-gun-misafirdi';

export interface SeriGunuKullanicisi {
  id: string;
  isBot: boolean;
  isGuest: boolean;
  linkedAt: Date | null;
  isVerified: boolean;
}

export interface SeriGunuZincirSatiri {
  createdAt: Date;
  bestScoredAt: Date | null;
}

function alanVar(nesne: object, alanlar: readonly string[], kimin: string): void {
  const eksik = alanlar.filter(a => (nesne as Record<string, unknown>)[a] === undefined);
  if (eksik.length > 0) {
    throw new Error(`${kimin}: alan seçilmemiş (${eksik.join(', ')}) — kural eksik veriyle karar vermez`);
  }
}

/** O günün İLK zincir anı — sıralama satırının en erken izi (bkz. başlık). */
export function ilkZincirAni(satir: SeriGunuZincirSatiri): Date {
  alanVar(satir, ['createdAt', 'bestScoredAt'], 'ilkZincirAni');
  return satir.bestScoredAt && satir.bestScoredAt.getTime() < satir.createdAt.getTime()
    ? satir.bestScoredAt
    : satir.createdAt;
}

/** `null` = o günün seri ödülüne uygundu; aksi atlama sebebi. */
export function seriGunuUygunlugu(
  kullanici: SeriGunuKullanicisi | null | undefined,
  zincirAni: Date,
): SeriGunuSebebi | null {
  if (!kullanici) return 'kullanici-yok';
  alanVar(kullanici, ['id', 'isBot', 'isGuest', 'linkedAt', 'isVerified'], 'seriGunuUygunlugu');
  if (kullanici.isBot || kullanici.id.startsWith(BOT_ID_PREFIX)) return 'bot';
  // Ödül uygunluğunun TEK predikatı (`isDailyStreakRewardEligible` de bunu döner).
  if (
    !isRewardEligible({
      isGuest: kullanici.isGuest,
      linkedAt: kullanici.linkedAt,
      isVerified: kullanici.isVerified,
    })
  ) {
    return 'uygun-degil';
  }
  // Bugün bağlı ama o günün ilk zincirinde misafirdi: canlı hat o zincirde ödemezdi.
  if (kullanici.linkedAt && zincirAni.getTime() <= kullanici.linkedAt.getTime()) return 'o-gun-misafirdi';
  return null;
}
