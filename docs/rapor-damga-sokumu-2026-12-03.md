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
> ⚠ **DÜZELTME (onarım C6):** "sinyal metinlerinde damga YOK" cümlesi YANLIŞTI — tarama yalnız `src/`'yi
> kapsıyordu. Sinyal korpusu üreteci (`scripts/uret-mission-korpusu.ts`) her açıklamaya EN + TR damga cümlesi
> ekliyordu ve canlı güncel sinyal bugün o cümleyle bitiyor. Ayrıntı ve yapılan: aşağıda **ONARIM C6**.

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
  *(Karne onarım C6'da onarılmış koşucuyla YENİDEN koşuldu: 28 test, M1–M8 + KONTROL — aşağıda.)*

---

## ONARIM C6 (2026-12-03) — şüpheci incelemenin iki bulgusu

**Taban:** `main` `2b77a45`'e rebase (çakışmasız). Dal aynı: `fix/oyuncu-metni-damga`. Push / merge / deploy /
canlıya yazma YOK. Commit'ler: `63938a6` (korpus) · `11ca49e` (koşucu) · `7c4cab3` (ölçücü aralığı `\u`
kaçışıyla — kaynakta görünmez karakter kalmasın; anlam aynı) · bu rapor. İki mutasyon karnesi `7c4cab3`'ün koduyla
YENİDEN koşuldu ve kayıtlı karnelerle BİREBİR aynı çıktı.

### 1 · Sinyal korpusu üreteci damga cümlesi taşıyordu — inceleme "düşük" dedi, canlı ölçüm YÜKSELTTİ

**Kusur:** kolun ilk taraması yalnız `src/`'yi gezdi. `scripts/uret-mission-korpusu.ts › satirTuret` her
açıklamanın sonuna EN "Simulated market on public price data." / TR "Halka açık fiyat verisi üzerinde simüle
piyasa." ekliyordu. Bu korpus 2026-09-11'de canlıya yazıldı (42 sinyal + 84 TR çeviri; CEVAPLAR 2026-09-11 (79),
`tools/prod-yaz/mission-yaz.js`).

**Ölçüm (salt-okur, 2026-12-03 sabahı):** `cryptohighway.app/?lang=en|tr` "Bugünün sinyali" kartı oyunun okuduğu
AYNI kaydı basar (`gunun-sinyali.ts › sinyalKaynagi` = `getCurrentSignal` sıralaması, createdAt desc). Canlı güncel
sinyal (yayın 2026-12-02) EN açıklaması "…1h, 24h and 7d weigh equally. **Simulated market on public price data.**"
ile, TR çevirisi "…1 saat, 24 saat ve 7 gün eşit ağırlıkta. **Halka açık fiyat verisi üzerinde simüle piyasa.**"
ile BİTİYOR. iOS'ta tek tüketici `Signal.swift` → `TruePositionCard(description: signal.description)`: açıklama 2
satıra kısılı, dokununca açılır, VoiceOver tamamını okur. Geçmiş kartı (`SignalHistorySection`) açıklama basmıyor.
- **Eminim (mekanizma):** inceleme "güncel sinyal panelden yazıldıysa oyuncu damgayı görmez" diyordu — görüyor.
  Panel formu yayındaki metinle dolar (`intel-panel.html.ts`, `el('description').value = s.description`): korpus
  metni damga cümlesiyle birlikte panelden yazılan YENİ sinyallere taşınıyor. 2026-12-02 kaydı bunun örneği
  (sepet %100 BTC, metin korpusun 50/30/20 × HARMAN satırı).
- **Emin değilim:** canlıda kaç satırın damgalı olduğu (42 korpus + panelden türeyenler) — sayım canlı veritabanı
  sorgusu ister; yapılmadı.

**Yapılan (`63938a6`):**
- yalnız damga cümlesi düştü (EN + TR); açıklama mercek cümlesiyle biter; yerine yeni cümle YAZILMADI
- üretecin kendi kapısı: `yasakTara` damgayı da tarar (aksan + Türkçe İ/ı düzlenir) → `main` çıkış 5, kuru JSON da
  doğmaz. Panelin taraması (`YASAK_KALIPLAR`, `yasak-dil.ts`) bilerek DEĞİŞMEDİ — Reader'ın panel akışı aynı
- nöbet: `tests/notification/oyuncu-metni-damga-yok.test.ts` korpus bloğu — 4 piyasa hâli (LONG/SHORT/yön yok/
  ters hareket) × her metin alanı damgasız · açıklama mercek cümlesiyle BİTER · kapı canlı · vakum koruması
- `tools/plan/kanit/mutasyon_mission_korpusu.py`: MM3 çıpası damga cümlesini içeriyordu → mercek cümlesiyle biten
  şablona taşındı; çıpa artık TEKİL olmalı; çalışma ağacından ana deponun `test-izole.sh`'ı `--rootDir` ile koşar.
  Karne `tools/plan/kanit/mission-korpusu-mutasyon-2026-12-03.txt`: M0 18/18 · MM1–MM6 kırmızı · KONTROL yeşil

**⚠ Telefona ulaşma — bu düzeltme canlı veriyi DEĞİŞTİRMEZ.** Kapatmak canlı yazımdır (Reader onayı, T20 PARK):
1. **Güncel sinyal (2026-12-02):** `Mission.description` + `ContentTranslation(MISSION, tr, description)` sonundaki
   damga cümlesi silinmeli. Aynı kayıt için zaten bekleyen "düzelt" onayı var (sepet %100 BTC ↔ açıklama 50/30/20,
   iOS `CEVAPLAR.md`) — iki düzeltme TEK yazımda yapılabilir; düzeltilen metin damga cümlesini taşımamalı.
   Onaysız yol: Reader bir sonraki sinyali panelden yazarken önceden dolu metnin son cümlesini siler.
2. **42 korpus satırı + 84 TR:** güncel değiller, geçmiş kartı açıklama basmıyor → oyuncuya bugün görünmüyorlar ama
   panel ön-dolumu yoluyla yeniden yüzeye çıkabilirler. Onay gelirse: düzeltilmiş üreteçle kuru JSON
   (`--cikti`) → `tools/prod-yaz/mission-yaz.js YAZ <json>` (idempotent, createdAt değişmez; metinler O ANKİ piyasa
   durumuyla yeniden türetilir — sayılar da değişir).
3. **Öneri (sinyal kolu, YAPILMADI):** panel doğrulaması damgalı açıklamayı sebep satırıyla reddedebilir (metni
   ezmeden, 016e8d4'ün çelişki kapısı gibi). Reader'ın günlük panel akışına yeni bir ret ekler → sinyal kolunun ve
   Reader'ın kararı.

### 2 · Mutasyon koşucusu sahte geçiş verebilirdi — inceleme "düşük"

**Kusur:** (a) ana depo "üç klasör yukarısı" sayılıyordu — yalnız `.claude/worktrees/<ad>` içinden doğru; dosya ana
depoya inince npm yanlış klasörde düşer ve rc=1 "mutasyon öldü" gibi okunurdu. (b) Hüküm rc'den okunuyordu, beklenen
testin ✕ ile düştüğü denetlenmiyordu. (c) Geri alma `git checkout -- <dosya>` idi: kirli ağaçta kaydedilmemiş işi siler.

**Yapılan (`11ca49e`, `tools/nobet/damga_sokumu_mutasyon.py`):**
- kökler git'e sorulur (`show-toplevel` + `--path-format=absolute --git-common-dir`); koşu klasörü DOĞRULANIR
  (`.env.test` yalnız VARLIĞI — okunmaz, kopyalanmaz — + `package.json › test:izole` + `node_modules/jest` + süit);
  değilse AÇIK HATA, npm hiç çağrılmaz
- hüküm jest çıktısından: "Tests:" yok / "0 total" / süit yüklenemedi = DERLENMEDİ; KIRMIZI yalnız beklenen testin
  ✕ (ya da "● … › ad") satırıyla; KONTROL'de düşen test = YANLIŞ; M0 yeşil değilse mutasyon koşulmaz
- kirli hedefle koşu BAŞLAMAZ; geri alma bellekteki özgün baytla + sha256 doğrulaması; çıpa TEKİL olmalı
- M5–M8 (korpus) + KONTROL eklendi

**Kanıt:**
- `tools/nobet/damga-sokumu-mutasyon-karnesi.txt` (yeniden koşuldu): M0 28/28 · M1–M8 her biri ADI VERİLEN testi ✕
  ile düşürdü · KONTROL yeşil · hedefler geri alındıktan sonra temiz
- **Yeni nöbet** `python3 -I tools/nobet/damga_sokumu_mutasyon.py --oz-sinama`: 22 madde (H hüküm · K koşu klasörü ·
  G git kökü — eski kusurun birebiri, geçici depo + worktree · D kirli ağaç / geri alma), hepsi ✓; npm/DB yok
- **Yeni nöbet** `python3 -I tools/nobet/damga_sokumu_kosucu_mutasyon.py` (koşucunun GEÇİCİ kopyasında, depoya
  dokunmaz): RM1 rc-hükmü → H2 ✗ · RM2 ✕ adı denetlenmez → H4 ✗ · RM3 üç-klasör kökü → G1 ✗ · RM4 .env.test
  denetimi yok → K3 ✗ · RM5 git checkout geri alma → D2 ✗ · RM6 kirli denetimi yok → D1 ✗ · KONTROL yeşil.
  Karne `tools/nobet/damga-sokumu-kosucu-mutasyon-karnesi.txt`
- canlı gösteri: kirli hedefle koşu rc=1 "BAŞLAMADI", kaydedilmemiş satır korundu · ana depodaki yoldan kök =
  (ana, ana); süit ana depoda henüz yokken AÇIK HATA (npm çağrılmadı) — birleşince ana depoda `--rootDir`'siz koşar
- **Kapsam dışı (backlog):** inceleme diğer koşucularda da kök tahmini olduğunu söyledi ("proje alışkanlığı"). Bu
  kolda yalnız damga koşucusu ve korpus mutasyon betiği düzeltildi.

### Doğrulama (onarım sonrası)
- `tsc --noEmit` — `tsconfig.json` · `tsconfig.scripts.json` · `tsconfig.tests.json` üçü de rc=0
- izole: `tests/mission` + `tests/notification` + `tests/tpsl` + `tests/app/gunun-sinyali.test.ts` = 35 süit 346/346
- `.env*` hiçbir yere kopyalanmadı; sır basılmadı; ana depo çalışma ağacına yazılmadı
