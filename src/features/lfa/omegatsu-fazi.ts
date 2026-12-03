/**
 * BOSS FAZI AÇIK MI — telefona giden `isOmegatsuActive` bayrağının TEK hesabı (2026-12-03).
 *
 * Aynı soruyu iki yol soruyor: bağlantı anındaki durum karesi (`wssOnline` › `pushCurrentLFAState`) ve
 * ateş/combo işçilerinin `lfa:decay_update` yayınını ileten abone. İkincisi cevabı SABİT `false` yazıyordu;
 * ateş yükü olan oyuncuda o kare 100 ms'de bir gittiği için faz ekranı açılıp kapanıyor, mantra sesi her
 * açılışta yeniden çalıyordu. Alanı taşımayan (eski biçimli) yayın "kapalı" sayılır.
 *
 * ⚠ LFA mekaniği buradan OKUMAZ: combo/skor hesabının faz kapısı `lfa.service`te durur ve DONUKTUR.
 *
 * Nöbet: tests/lfa/boss-fazi-bayragi.test.ts
 */
export const omegatsuFaziAcikMi = (bitisTs: string | undefined, simdi: number): boolean => {
  const bitis = parseInt(bitisTs ?? '0', 10);
  return bitis > 0 && simdi <= bitis;
};
