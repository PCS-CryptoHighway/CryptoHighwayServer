/**
 * KAPANAN POZİSYON GERİ DİRİLMEZ — iki izleyicinin ortak defteri (iOS `KapananMezar` ile aynı kural, 2026-12-03).
 *
 * `liquidation.watcher` ve `activeMission.worker` açık pozisyonları BELLEKTE tutar; yayınların sırası garantili değildir.
 * Hasadın ya da TP/SL kaydının UPDATED'ı CLOSED'dan SONRA gelince kapanmış pozisyon belleğe geri giriyor, süreç yeniden
 * başlayana dek hayalet kâr yayınlanıyordu (toplam 13.175, gerçek 11.525) ve ~5 sn'de bir boş kapatma deneniyordu.
 *
 * Kapanış SON durumdur: gömülen kimlik bir daha açık sayılmaz. Bellek sınırlıdır — son `tavan` kimlik tutulur, en eski
 * düşer (geciken yayın saniyeler içinde gelir).
 */
export class KapananMezar {
  private readonly kimlikler = new Set<string>();

  constructor(private readonly tavan = 10_000) {}

  gom(id: string): void {
    this.kimlikler.add(id);
    if (this.kimlikler.size > this.tavan) {
      const [enEski] = this.kimlikler;
      this.kimlikler.delete(enEski);
    }
  }

  gomuluMu(id: string): boolean {
    return this.kimlikler.has(id);
  }
}
