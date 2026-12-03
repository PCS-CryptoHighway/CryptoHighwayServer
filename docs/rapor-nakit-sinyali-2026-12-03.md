# Nakit sinyali — "Hepsini sat" gerçekten satar (2026-12-03)

Dal `fix/nakit-sinyali` · canlıya İNMEDİ (yayın şefte) · canlıda bugüne dek 0 nakit sinyali var (şefin ölçümü).

**Ne bozuktu:** panelin "Hepsini sat" düğmesi sinyale `USDT %100` yazar. Sunucu bunu nakit değil, alınacak
bir coin sanıyordu (`USDTUSD`). Kök: 2026-04-11 alan adı göçü (`a30a24c`).

## Önce → sonra (gerçek yol: panel → veritabanı → oyuncunun Uygula basışı; 10.000 P1X)

| Basış | Önce | Sonra |
|---|---|---|
| Satış günü, ilk basış | Pozisyon kapanıyor ama oyuncu "pozisyonların zaten uyuyor, gün mühürlendi" duyuyor; arkada `USDTUSD` emri düşüyor | "All signal positions have been closed." · gün mühürlü · seri +1 |
| Sabah BTC uygulamış oyuncu satınca | "Zaten uyguladın, yarın gel" | Satış mesajı |
| Aynı gün ikinci basış | "Zaten uyguladın" + oyuncu "sapmış" işaretleniyor | "Zaten uyguladın" |
| Kapanacak pozisyonu yok | Gün mühürleniyor | Aynı: "gün mühürlendi" (kapatıldı denmez) |
| Fiyat beslemesi karanlık | "Gün mühürlendi" deniyor, pozisyon AÇIK | "Fiyat beslemesi yok" hatası; gün mühürlenmez, yeniden basılır |
| Karma sepet BTC 50 + nakit 50 | BTC 4.500 + düşen `USDTUSD` emri | BTC 4.500, gerisi bakiyede |
| Panelde yön/uyarı/gerekçe boş | Yayın reddediliyor (400) | Satış günü yayınlanır |

## Değişmeyen

- **Tur kimliği:** BTC'li sinyalin özeti aynı (kod dışında hesaplanıp teste çivilendi) → canlıdaki açık tur kopmaz.
- **1.3 istemcisi:** yeni eylem adı yok; `SOLD_ALL` cümlesi 1.3'ün kendi yedek cümlesidir.
- **`buildTargetMargins`:** dokunulmadı.

## Reader kararı (dokunulmadı)

Karma sepette nakit payı bugün bakiyede kalıyor; bu korundu. Kalan coinlere dağıtılsın denirse oyuncu iki kat BTC
taşır (4.500 → 9.000).

## Bulundu, dokunulmadı

- Panelin `OVERRIDE_ASSETS` kuralı hep boş listeyle yazılıyor; sunucu bunu "hepsini sat" sayıyor ve basan oyuncu
  herkesin turunu kapatıyor (ölçüldü). Bu kural seçilmemeli.
- Yönsüz ALIM sinyali ("yön yok, bekle") panelden yayınlanamıyor; sebep artık Türkçe yazıyor.
- Bayat ekrandan basış pozisyonu kapatıp açamıyor (eski kusur, ayrı kalem): sistem kartı §4 madde 11.

## Onarım (inceleme sonrası, aynı gün)

| Sorun | Dalın ilk hâli | Şimdi |
|---|---|---|
| Her gün basan oyuncu, BTC · sat · sat · sat · ETH · BTC: "yeni sinyal" bildirimi | 5 yayından 2'si | 5'te 5 |
| Satış cevabının dili | Türkçe | 1.3'ün kendi İngilizce cümlesi |
| Pozisyonu önceden kapanmış oyuncu | "kapatıldı" | "gün mühürlendi" |
| Aynı anda iki basış | iki "kapatıldı", XP 9 | bir "kapatıldı", XP 6 |
| Yönsüz alım | "received null" | "yön seçilmedi — LONG ya da SHORT seç" |

Bildirim listesinde süre sınırı YOK: bir nakit dönemi haftalar sürebilir. Düzeltmesiz kod (main) da böyle davranıyor:
40 gündür basmamış oyuncunun testi orada yeşil.

## Kanıt

`tests/mission/nakit-sinyali.test.ts` — 28 test: düzeltmesiz kodda (main) 16 kırmızı, dalın ilk hâlinde 7
kırmızı, şimdi 28 yeşil. Mutasyon 20/20 kırmızı, kontrol yeşil (`tools/nobet/nakit-sinyali-mutasyon-karnesi.txt`).
