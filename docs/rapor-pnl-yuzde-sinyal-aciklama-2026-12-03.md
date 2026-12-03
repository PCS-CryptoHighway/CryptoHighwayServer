# RAPOR — PnL yüzdesi + sinyal açıklaması (2026-12-03)

Dal: `fix/pnl-yuzde-sinyal-aciklama` (tabanı `daa7f41`) · push YOK · deploy YOK · prod'a yazım YOK.

## Oyuncu dilinde

- **PnL:** telefondaki "24sa +%6.385.858" sayısı, kasana para girince (mağaza, hediye, ödül)
  şişen bir "servet sayacı"ydı. Artık yalnız **savaş sonucunu** gösteriyor: kapattığın ve açık
  duran pozisyonların kârı/zararı, ortaya koyduğun teminata bölünür. Kasaya giren para kâr sayılmaz.
- **Sinyal:** panel formu dünkü sinyalin metniyle dolu açılıyordu; sepeti değiştirip metne
  dokunmayınca "50/30/20 · SHORT" yazısı "%100 BTC" sepetin üstünde yayına çıkıyordu. Artık panel
  böyle bir kaydı **kabul etmiyor** ve hangi satırın neyle çeliştiğini yazıyor. Metni sen yazarsın;
  sunucu senin metnini değiştirmez.
- **Para kapısı bağı:** ikisi de "iddia doğruluğu" (ağırlık merdiveni 2). Yalan yüzde ve kendi kartıyla
  çelişen sinyal, oyuncunun güvenini — dolayısıyla Ödeyen% ve Tekrar terimlerini — aşındırır.

## 1 · PnL yüzdesi

**Kök neden:** `src/features/p1xelScore/p1xelScore.service.ts` › `getPnlStats` (iç `calcPnL`, 24s/7g)
ve `getUnifiedPnlStats` (`totalPnl`) yüzdeyi `(şimdiki servet − eski servet anlık görüntüsü) / eski servet`
ile hesaplıyordu. Servete giriş akışları da girdiği için 1.000'lik hesaba gelen 1.000.000 hibe
"+%99.900 kâr" oluyordu. Eski anlık görüntü 0 iken de +%100 basıyordu.

**Düzeltme (tek kaynak `islemPnlHesapla`):**

```
pay   = Σ dönemde KAPANAN (craftedP1x + settledP1x) + Σ AÇIK (ödenecek uPnL + settledP1x)
payda = Σ o pozisyonların teminatı (baseEnergy)
yüzde = pay / payda × 100      (payda 0 ⇒ 0)
```

- `craftedP1x` kapanışta ÖDENEN tutardır ve hasatla önceden ödenmiş kârı düşer; tam işlem sonucu
  `craftedP1x + settledP1x`. Açık pozisyonda uPnL `getActiveMissionsWithPnl` ile (kartın bastığı sayı).
- Giriş akışları `ActiveMission` satırı üretmez ⇒ yapısal olarak PnL sayılamaz.
- `getPnlStats`: açıklar bir kez okunur, 7g kapanışlar bir kez okunur, 24s bellekte süzülür.
- `getUnifiedPnlStats`: `totalPnl` = işlem PnL'i; `realizedPnl` artık `settledP1x`'i de sayar
  (kapanan pozisyonun tam sonucu); `unrealizedPnl` değişmedi. Pozisyon okuma hatası artık YUTULMAZ
  (eskiden sessizce 0 dönerdi → artık 500).
- Kullanılmayan servet anlık görüntüsü sorguları bu iki uçtan söküldü; `calculateCurrentNetWorth`
  ve günlük anlık görüntü işi aynen duruyor (`currentNetWorth` servettir, adı bunu söylüyor).

**Bilinen sınırlar (emin değilim → yönetimi):**
- Hasat ANI kayıtlı değil ⇒ açık pozisyonun hasadı pozisyonun ömrüne sayılır; 24s penceresine bölünemez.
- Açık pozisyonun uPnL'i açıldığından beri olandır (geçmiş fiyat kaydı yok) ⇒ 24s ve 7g aynı açık
  pozisyonu aynı tutarla sayar. Kapanışlar pencereye göre süzülür.
- Fiyat ölçülemezse uPnL satırın son kayıtlı değeri kalır (mevcut `getActiveMissionsWithPnl` kuralı).

## 2 · Sinyal açıklaması ↔ sepet

**Kök neden (iOS ajanının bulgusu düzeltilerek):**
- Doğru: açıklama ile sepet aynı yerden türetiliyor — ama o yer **sunucuda çalışmıyor**:
  `scripts/uret-mission-korpusu.ts` › `satirTuret` (korpus betiği). Sunucu açıklamayı hiçbir yerde türetmez.
- Doğru: `PATCH /admin/intel/current` → `mission.service.ts` › `updateCurrentSignal` sepeti değiştirir,
  metne dokunmaz. Eksik: `POST /admin/intel` → `createSignal` da aynı deliği taşıyordu.
- Asıl taşıyıcı: `intel-panel.html.ts` "Bağlan" formu yayındaki sinyalin EN + TR açıklamasıyla
  doldurur; Reader sepeti/yönü değiştirip metne dokunmazsa eski metin yeni sepetle yazılır. Hiçbir
  kapı ikisini karşılaştırmıyordu.

**Karar: yeniden türetme DEĞİL, ret.** Sinyali Reader panelden elle yazar (sistem kartı §1 karar 3:
otomatik üretici yok). Sunucunun metni ezmesi Reader'ın sözünü sessizce değiştirirdi. Çelişki görünür
yapıldı: yazım 400 ile reddedilir, sebep satır satır söylenir.

**Düzeltme:**
- `src/features/mission/sinyal-aciklama-tutarlilik.ts` › `aciklamaCeliskileri` (saf): yalnız BEYAN
  biçimleri iddia sayılır — `BTC/ETH/SOL 50/30/20` · korpus tekli biçimi (`lens on BTC.` /
  `BTC üzerinde … merceği`) · `Direction:` / `Yön:`. Serbest cümle ("short-term", "ETH üzerinde baskı")
  iddia değildir. Semboller `BTCUSD`/`BTCUSDT` → `BTC` normalleşir.
- `intel-panel.route.ts` › `celiskiHatalari`: POST + PATCH; güncellemede ETKİN hâl denetlenir
  (gönderilen ∪ yayındaki ∪ kayıtlı TR çeviri). 400 `PANEL_VALIDATION` + Türkçe satırlar (panel
  bunları zaten listeler).
- `mission.service.ts` › `createSignal` / `updateCurrentSignal`: EN kapısı, `SIGNAL_DESCRIPTION_CONFLICT`
  (Firebase `/intel` yolu da korunur). Tek başına kilit (`executeAllowed`) değişimi denetlenmez — acil
  kilit bayat bir metne takılmaz.
- Sistem kartı güncellendi: §2 kapı paragrafı (çapalı) + §4.6 boşluk.

**Prod'daki 2026-12-02 kaydı DÜZELTİLMEDİ** (prod yazımı Reader onayı ister). Bu dal canlıya inince
panelden o kayda bir sonraki "Güncelle"/"Yayınla", EN + TR açıklama sepete/yöne göre yeniden
yazılmadan reddedilir — bilinçli. Düzeltme yolu: panelde iki açıklamayı yeniden yaz → "Güncelle".

## 3 · Test ve mutasyon

Nöbetler: `tests/p1xelScore/islem-pnl-yuzdesi.test.ts` (4 test) ·
`tests/mission/sinyal-aciklama-sepet.test.ts` (8 test). Araç: `tools/nobet/pnl_sinyal_mutasyon.py` ·
karne: `tools/nobet/pnl-sinyal-mutasyon-karnesi.txt` → **25/25 kırmızı, 2/2 kontrol yeşil, hepsi derlendi.**

| İddia | Kıran mutasyonlar |
|---|---|
| (a) hibe + satın alma sonrası 24s/7g değişmez | P1 eski formül · P8 payda=servet |
| (a) işlemsiz hesap 0 gösterir | P1 · P9 işlemsiz +%100 |
| (b) kapanış işareti, hasat dahil, dönem süzgeci | P1 · P2 hasat düşer · P3 süzgeç yok · P7 işaret kaybı · P8 |
| (c) açık uPnL + teminat + hasat | P1 · P4 uPnL dışı · P5 teminat dışı · P6 hasat kaybolur · P8 |
| U1 12-02 metni ⇒ 4 çelişki | S3 · S4 · S5 · S8 · S10 |
| U2 tutarlı korpus metni ⇒ 0 | S5 normalleşme yok · S6 eşitlik bozuk |
| U4 korpusun 168 satırı tutarlı + görünür | S3 · S4 · S5 · S6 · S8 · S9 · S10 |
| U3 serbest metin yanlış alarm yok | S7 TR gevşek · S10 EN gevşek |
| I1 panel POST ret, satır doğmaz | S1 kapı yok · S3 · S4 |
| I2 panel PATCH (12-02 yolu), metin ezilmez | S2 · S3 · S6 · S11 kayıtlı TR yok · S12 yayındaki EN yok |
| I3a servis sepet değişimi ret | S3 · S6 · S13 · S14 · S16 |
| I3b servis tek kilit geçer | S15 · S16 |

**Ders (test başlığına ve aracın belgesine işlendi):** ilk turda S12 YEŞİL kaldı — iddia `toContain('description: …')` idi ve
"tr.description: …" satırı o alt-dizeyi içeriyordu. İddialar satır başına çevrildi. İlk S4 de
`yon === 'ZZZ'` ile derlenmedi ("Tests: 0 total") ve jest 19 dk asılı kaldı → yeniden yazıldı; araç
derlenmeyeni DERLENMEDİ diye ayırır ve yalnız bu sınavda `--forceExit` kullanır.

**Yeşil koşular (izole DB):** `tests/mission` (tüm klasör) + `tests/app/gunun-sinyali` +
`tests/p1xelScore` + `tests/core/yazma-yayilimi-sozlesmesi` + `tests/memoryCore/defter-izi-zorunlu`
→ 22 süit / 185 test yeşil, temiz çıkış. `npx tsc --noEmit` temiz.

⚠ Kapsam notu: çalışma ağacında `.env.test` yok (kopyalanmaz) ⇒ koşu ana deponun `test:izole`'si +
`--rootDir <ağaç>` ile. `process.cwd()` ile kaynak okuyan süitler (repoda 84) bu kipte ANA deponun
dosyasını okur. Değişikliğe değen ikisi ayrıca ağaçtan doğrulandı: `sinyal-yonu`, `source-encoding`,
`sistem-karti` ağacın kökünden DB'siz koştu (16/16); `gunluk-sinyal-muhru` §5 yapısal iddiaları ağacın
`mission.service.ts`'ine karşı birebir yeniden koşuldu (9/9).

## 4 · iOS'a etkisi

- **Alan şekli AYNI:** `/pcs/stats` (takma ad `/pnl/stats`) → `currentNetWorth` · `pnl24h`/`pnl7d` `{value, percentage}`;
  `/pcs/analysis` (`/pnl/analysis`) → `balance` · `totalPnl` · `unrealizedPnl` · `realizedPnl` (`{value, percentage, trend}`).
  iOS `GetPnlStatsResponse` / `GetPnlAnalysisResponse` decode'u değişmez; testler alan kümesini sorar.
- **Anlam değişti:** `pnl24h/pnl7d.value` artık işlem PnL'i (servet farkı değil); işlemsiz hesapta
  `{0, 0}` (eskiden servet farkı; eski anlık görüntü 0 iken `{servet, 100}`). PnL Analizi ekranındaki `totalPnl` doğru sayıyı alır.
- iOS P2b (Activity başlığı yerel `UpnlTekKaynak.sinyalOzeti`'ye çevrilmişti) bozulmaz. iOS yorumları
  `UpnlTekKaynak.swift` ve `ActivityPozisyonlari.swift` "sunucu yüzdesi TOPLAM SERVET değişimi"
  diyor — bu dal canlıya inince o cümle bayatlar; iOS tarafında güncellenmeli (bu depo dokunmadı).
- Sinyal: oyuncuya giden yanıt şekli değişmedi; yalnız panel/admin yazımı reddedilebilir.

## 5 · Dokunulmayanlar

Prod verisi · deploy · push/merge · `.env*` · `DURUM.md` (ana oturumun imleci) · LFA mekaniği.
Gözlem: yerel Postgres'te bu oturumdan ÖNCE kalmış 11 yetim `chw-test-izole-*` veritabanı var
(2026-09-12 … 2026-12-03 01:25); bu oturumun koşuları kendi DB'lerini düşürdü, yetimlere dokunulmadı.
