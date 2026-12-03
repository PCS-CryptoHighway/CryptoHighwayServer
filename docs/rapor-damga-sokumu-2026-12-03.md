# KOL C6 — sunucu: oyuncu metninde damga sökümü (2026-12-03)

**Dal:** `fix/oyuncu-metni-damga` (main `daa7f41` ucundan) · push/merge/deploy YOK · prod'a yazma YOK.
**Hüküm:** HUKUM-DEFTERI DOKUNULMAZ 7 (a4f27c0) — oyun yüzeyinde SIMULATED/Simülasyon/Sanal/Virtual
damgası yok; "gerçek para yok" bilgisi TEK yerde (ilk açılış bildirimi + Ayarlar › Yasal + mağaza açıklaması).

## Bulunan ve sökülen (yalnız damga parçası düştü, yeni cümle YOK)

| Yer | Önce | Sonra |
|---|---|---|
| `trade_tp_hit` TR/EN | `… kapandı (dolum {{price}}). Simülasyon.` / `… (filled at {{price}}). Simulated.` | ek düştü |
| `trade_sl_hit` TR/EN | aynı ek | ek düştü |
| `trade_order_filled` TR/EN | `… fiyattan doldu. Simülasyon.` / `… order filled at {{price}}. Simulated.` | ek düştü |
| `trade_position_opened` TR/EN | `{{symbol}} {{side}} pozisyonun açıldı. Simülasyon.` / `… position is open. Simulated.` | ek düştü |
| `trade_position_closed` TR/EN | `{{symbol}} pozisyonun {{price}} fiyattan kapandı. Simülasyon.` / `… closed at {{price}}. Simulated.` | ek düştü |
| TP/SL hata sheet'i (EN, iOS AYNEN basar) | `…liquidation happens first in this simulation — …` · `…% from entry in this simulation. …` | künye düştü |
| `/games` Market betimi EN/TR | `Simulated market. Real discipline.` / `Simüle piyasa. Gerçek disiplin.` | `Real discipline.` / `Gerçek disiplin.` |

Toplam: **5 bildirim şablonu (10 gövde)** + 2 TP/SL cümlesi + 2 oyun betimi = 14 oyuncu dizesi.
E-posta, likidasyon, hasat, sinyal, ödül, sıralama metinlerinde damga YOK (tarama: `src/` tüm uzantılar,
`simül|simul|sanal|virtual` + `SİMÜL`).

## Dokunulmayan (bilerek)

- **İlk açılış bildirimi** (`disclaimer.config.ts` firstLaunch EN+TR) — TEK uyum yeri. Nöbet onun
  "gerçek para yok" cümlesini artık ÇİVİLİYOR.
- **`/app-disclaimer` içindeki `tradingFooter.text` + `priceTag`** (EN: "Simulated prices for gameplay only…",
  "Simulated"; TR: "Fiyatlar yalnızca oynanış için simüledir…", "Simüle") — uyum sözleşmesinin içinde olduğu için
  bu kolun kapsamı dışında bırakıldı. Ölçüm: 1.3.1 iOS (`inis/gorsel-1`) ikisini de BASMIYOR
  (`TradingDisclaimerFooter()` kullanılmıyor, `priceTag` tüketicisi 0). Canlı 1.3 footer basıyorsa: istemci
  `if !tradingFooterText.isEmpty` ile kapılı → sunucu boş dize dönerse footer canlı 1.3'te de kaybolur. **Şefin kararı.**
- **Site** (`gunun-sinyali.ts` "Simulated money on live prices…", landing/site/legal) — oyun yüzeyi değil, tasarımı korunur.
- **`magaza-dili.ts`** — mağaza açıklaması denetçisi (TEK yerin parçası).
- Kod yorumları / log / test-içi dizeler (mock.adapter, kata.sim, analytics "simulator"…) — oyuncuya gitmez.

## ⚠ Telefona ulaşma şartı — deploy TEK BAŞINA YETMEZ

Bildirim metinleri veritabanındaki şablon satırlarından okunur (`template.service.ts`); `deploy.sh` şablon
yüklemez. Yeni bildirimlerin temiz çıkması için canlıda şablonların yeniden yüklenmesi gerekir (canlıya yazma →
açık onay ister; bu kol YAPMADI):

    node dist/seed/start.js notification-templates     # sunucuda ts-node/tsc YOK, Mac build'inin dist'i

Bu komut TÜM şablonları seed metniyle ezer. Telefonda görülen "Short **pozisyonu** açıldı" seed'deki
"pozisyonun açıldı"dan farklı → canlı satırlar seed'den sapmış olabilir (ölçülmedi). Market betimi için tekil
seed yolu yok (yalnız tam seed) — canlı oyun satırı ayrı bir yazım ister.
**Veritabanında ZATEN yazılmış eski bildirim kayıtları damgalı kalır; yeniler temiz.**

## P8 — yeni cümle isteyebilecek yer (öneri, UYGULANMADI)

- Market betimi artık tek vuruş ("Real discipline."). İki vuruş istenirse mağazanın onaylı alt başlığı hazır:
  "Real prices. Real discipline." / "Gerçek fiyatlar. Gerçek disiplin." — Reader onayı ister.

## Nöbet ve kanıt

- Yeni: `tests/notification/oyuncu-metni-damga-yok.test.ts` (24 test) — şablonlar TR+EN, TP/SL çalışma-anı
  çıktısı, `/games` + GAME_TR/ITEM_TR damgasız; ilk açılış EN+TR "gerçek para yok" VAR; Türkçe İ/ı düzleyen ölçücü;
  her blokta vakum koruması.
- Güncellenen: `tpsl.band.test.ts`, `tpsl.put.test.ts` — künyenin VARLIĞI yerine YOKLUĞU (gerekçe yorumda, a4f27c0).
- `tsc --noEmit` rc=0 · izole: 3 süit 71/71 · ilgili 21 süit 229/229 yeşil.
- Mutasyon (ham: `tools/nobet/damga-sokumu-mutasyon-karnesi.txt`, koşucu `tools/nobet/damga_sokumu_mutasyon.py`):
  M1 şablona " Simülasyon." · M2 TP/SL'ye " in this simulation" · M3 ilk açılıştan "no real money" ·
  M4 GAME_TR'ye "Simüle piyasa." → dördü de FAIL (1/24, derlenmiş), ağaç geri alındı.
