# Nakit sinyali — "Hepsini sat" gerçekten satar (2026-12-03)

Dal `fix/nakit-sinyali` · canlıya İNMEDİ (yayın şefte) · canlıda bugüne dek 0 nakit sinyali var (şefin ölçümü).

**Ne bozuktu:** panelin "Hepsini sat" düğmesi sinyale `USDT %100` yazar. Sunucu bunu nakit değil, alınacak
bir coin sanıyordu (`USDTUSD`). Kök: 2026-04-11 alan adı göçü (`a30a24c`).

## Önce → sonra (gerçek yol: panel → veritabanı → oyuncunun Uygula basışı; 10.000 P1X)

| Basış | Önce | Sonra |
|---|---|---|
| Satış günü, ilk basış | Pozisyon kapanıyor ama oyuncu "pozisyonların zaten uyuyor, gün mühürlendi" duyuyor; arkada `USDTUSD` emri düşüyor | "Tüm sinyal pozisyonları kapatıldı." · gün mühürlü · seri +1 |
| Sabah BTC uygulamış oyuncu satınca | "Zaten uyguladın, yarın gel" | Satış mesajı |
| Aynı gün ikinci basış | "Zaten uyguladın" + oyuncu "sapmış" işaretleniyor | "Zaten uyguladın" |
| Kapanacak pozisyonu yok | Gün mühürleniyor | Aynı: "gün mühürlendi" (kapatıldı denmez) |
| Fiyat beslemesi karanlık | "Gün mühürlendi" deniyor, pozisyon AÇIK | "Fiyat beslemesi yok" hatası; gün mühürlenmez, yeniden basılır |
| Karma sepet BTC 50 + nakit 50 | BTC 4.500 + düşen `USDTUSD` emri | BTC 4.500, gerisi bakiyede |
| Panelde yön/uyarı/gerekçe boş | Yayın reddediliyor (400) | Satış günü yayınlanır |

## Değişmeyen

- **Tur kimliği:** BTC'li sinyalin özeti aynı (kod dışında hesaplanıp teste çivilendi) → canlıdaki açık tur kopmaz.
- **1.3 istemcisi:** `SOLD_ALL` ve mesajı aynı; yeni eylem adı ya da metin yok.
- **`buildTargetMargins`:** dokunulmadı.

## Reader kararı (dokunulmadı)

Karma sepette nakit payı bugün bakiyede kalıyor; bu korundu. Kalan coinlere dağıtılsın denirse oyuncu iki kat BTC
taşır (4.500 → 9.000).

## Bulundu, dokunulmadı

- Panelin `OVERRIDE_ASSETS` kuralı hep boş listeyle yazılıyor; sunucu bunu "hepsini sat" sayıyor ve basan oyuncu
  herkesin turunu kapatıyor (ölçüldü). Bu kural seçilmemeli.
- Yönsüz ALIM sinyali ("yön yok, bekle") panelden yayınlanamıyor (400).

## Kanıt

`tests/mission/nakit-sinyali.test.ts` — 23 test: düzeltmesiz kodda 14 kırmızı, şimdi 23 yeşil; tur kimliği testleri
iki hâlde de yeşil. Mutasyon 12/12 kırmızı, kontrol yeşil (`tools/nobet/nakit-sinyali-mutasyon-karnesi.txt`).
