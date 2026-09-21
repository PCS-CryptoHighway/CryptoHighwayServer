/**
 * SİNYAL CANLI KANALI — yayıncı ile fanout'un TEK ortak kaynağı (21.307).
 *
 * ═══ KAPATTIĞI KUSUR ═════════════════════════════════════════════════════
 * `mission.service.ts` sinyal yazıldığında `signal:update` kanalına yayın
 * yapıyordu ve yorumu *"Socket.IO broadcast: signal created"* diyordu.
 * Ölçüldü (2026-09-21): **o kanala HİÇ KİMSE ABONE DEĞİLDİ.** Yayın redis'e
 * düşüyor ve orada bitiyordu — hata yok, log yok, yalnız ölü bir kanal
 * ([[feedback_vakum_basari]]). Sonuç: panelden yazılan sinyal, uygulaması
 * açık duran oyuncuya ULAŞMIYORDU; oyuncu 24 saatlik önbellekteki eski kartı
 * görmeye devam ediyordu.
 *
 * ═══ İKİ UÇTA İKİ METİN = SESSİZ SÜRÜKLENME ══════════════════════════════
 * Kanal adı iki dosyada ayrı ayrı yazılsaydı, birini yeniden adlandırmak
 * ötekini sessizce ölü bırakırdı (canlı sıralamada aynısı yaşandı:
 * fanout `has('leaderboard')` sorarken allowlist o anahtarı kabul etmiyordu).
 * Bu yüzden ad BURADA bir kez tanımlanır; iki uç da buradan alır.
 *
 * ═══ ŞEKİL NEDEN SAF BİR FONKSİYONDA ═════════════════════════════════════
 * Yayının gövdesi `{type, signalId, ts}` — deponun başka yerlerinde kullanılan
 * `PubSubEvent` ZARFI DEĞİL. Fanout'u `evt.payload...` bekleyecek şekilde
 * yazmak, derlenen ama hiçbir zaman eşleşmeyen bir kapı üretirdi: yine ölü,
 * yine sessiz. Şekil eşleşmesi bu yüzden `sinyalKaresi`de yalnız başına durur
 * ve gerçek gövdeyle sınanır — soket sunucusu ayağa kaldırmadan.
 */

/** Redis kanalı — yayıncı (`mission.service`) ve fanout (`wssOnline`) ortak. */
export const SIGNAL_UPDATE_CHANNEL = 'signal:update';

/** İstemciye giden WS kare tipi. iOS `RealTimeService` bunu tanır. */
export const SIGNAL_WS_TYPE = 'signal:update';

/** Yayının gövdesi — `mission.service` tam olarak bunu basar. */
export type SinyalYayini = {
  type: 'CREATED' | 'UPDATED';
  signalId: string;
  ts: string;
};

const GECERLI_TIPLER = new Set(['CREATED', 'UPDATED']);

/**
 * Ham redis mesajını istemciye gidecek WS karesine çevirir.
 *
 * ⚠ SATIR GÖNDERİLMEZ, YALNIZ "DEĞİŞTİ" SİNYALİ: sinyalin kendisi dile/çeviriye
 * ve oyuncunun oturumuna göre çözülüyor (`/intel/current`). Kareyi burada
 * doldurmak ikinci bir gerçek üretirdi; istemci haberi alır ve KENDİ ucundan
 * çeker.
 *
 * @returns gönderilecek JSON kare, ya da gövde tanınmazsa `null` (sessizce
 *          yutulmaz: çağıran hiçbir şey göndermez ve bu TESTLE çivilidir).
 */
export function sinyalKaresi(ham: string): string | null {
  let govde: unknown;
  try {
    govde = JSON.parse(ham);
  } catch {
    return null;
  }
  if (!govde || typeof govde !== 'object') return null;
  const y = govde as Partial<SinyalYayini>;
  if (typeof y.type !== 'string' || !GECERLI_TIPLER.has(y.type)) return null;
  if (typeof y.signalId !== 'string' || y.signalId.trim() === '') return null;

  return JSON.stringify({
    type: SIGNAL_WS_TYPE,
    payload: {
      kind: y.type,
      signalId: y.signalId,
      ts: typeof y.ts === 'string' ? y.ts : new Date().toISOString(),
    },
  });
}
