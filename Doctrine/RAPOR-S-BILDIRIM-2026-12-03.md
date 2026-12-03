# Kol S-bildirim — rapor (2026-12-03)

**Dal:** `fix/bildirim-ham-deger-clash-ad` (taban `main` 989569a = canlıdaki kod)
**Çalışma ağacı:** `.claude/worktrees/bildirim-ham`
**Kapsam:** B turu sunucu bulguları **C-notifications-2** (bildirimde ham sunucu değeri) ve **H-clash-3** (Clash sıralamasında ad yerine kimlik parçası).
**Push YOK · deploy YOK · main'e merge YOK · canlı veriye yazma YOK · canlı okuma YOK** (kol canlı okumaya izin vermedi; gerek de olmadı).

**Commit'ler (sırayla):**
1. `e4b3644` fix(bildirim) — fiyat cihaz dilinde tam rakam, sembol taban kodu
2. `b9ed9ec` fix(siralama-odulu) — `{{tierName}}` iki göndericide aynı anlam
3. `798e82e` feat(clash) — sıralama satırına görünen ad `name`
4. `30b97f6` test(clash) — paylaşılan Redis bayrak önbelleği yarışından çıkış
5. `534e6d1` test(nobet) — mutasyon sınavı 28/28 · kontrol 3/3
6. docs(S-bildirim): rapor — bu dosya
7. **Onarım turu** (şüpheci inceleme sonrası): `5c5e107` · `a874c71` · `cffe9a3` · `fd5dded` · `7a46584` · rapor — §8

**Canlıya çıkış (şefin işi):** yalnız sunucu kodu deploy'u. Şablon tablosu değişmedi → canlı DB yazımı GEREKMEZ. Deploy sonrası YENİ bildirimler düzelir; DB'deki eski satırlar olduğu gibi kalır (§5 madde 4).

---

## 1. Oyuncu ne görecek (önce → sonra)

Bildirimler ekranında, Türkçe cihazda:

| Bildirim | Bugün | Bu daldan sonra |
|---|---|---|
| Pozisyon kapandı | `ETHUSD pozisyonun 1646.74 fiyattan kapandı.` | `ETH pozisyonun 1.646,74 fiyattan kapandı.` |
| Pozisyon açıldı | `ETHUSD Short pozisyonun açıldı.` | `ETH Short pozisyonun açıldı.` |
| Zarar durdur çalıştı | `ETHUSD pozisyonun 1650.00 seviyesinde kapandı (dolum 1646.74).` | `ETH pozisyonun 1.650,00 seviyesinde kapandı (dolum 1.646,74).` |
| Emir doldu | `ETHUSD Short emrin 1646.74 fiyattan doldu.` | `ETH Short emrin 1.646,74 fiyattan doldu.` |
| Likidasyon | `ETHUSD ağındaki operasyon başarısız oldu…` | `ETH ağındaki operasyon başarısız oldu…` |
| Sıralama ödülü (ortak tahtalar) | `#1-1 · APS Master envanterine geçti.` | `Normal · APS Master envanterine geçti.` ⚠ |
| Sıralama ödülü (LFA) | `Primal · FireMaster envanterine geçti.` | (aynen — zaten doğruydu) |

İngilizce cihazda rakam `1,646.74` biçiminde gelir. Kısaltma hiçbir yerde yok (para tam rakam yasası).

⚠ `Normal`/`Basic` etiketi bir SKILL adlandırma kararıdır ve **Reader'ın vetosu açıktır** — iki risk ve karar yolu §8 madde 2'de
(açık kalem; inişi engellemez).

Clash sıralaması: sunucu artık her satırda oyuncunun ham **adını** (`name`, null olabilir) ve **kullanıcı adını** (`username`)
gönderiyor — `/leaderboards` ile aynı şekil (şef kararı, onarım §8 madde 5). Telefonda görünmesi için iOS'un `name ?? username`
basması gerekiyor (sonraki iOS turu, §4).

**Paraya bağı:** mağaza incelemesinde ve ilk oturumda Türkçe ekrana sızan ham kod (`ETHUSD`, `1646.74`, `#1-1`) "bitmemiş uygulama" izlenimi verir; bu dal o izlenimi sunucu tarafında kapatır. Doğrudan gelir üretmez — BAĞ ve İDDİA DOĞRULUĞU basamağıdır.

---

## 2. (a) C-notifications-2 — bildirimde ham değer

### 2.1 Fiyat — cihaz dilinde tam rakam

- **Yeni saf dosya:** `src/features/notification/bildirim-bicimi.ts`
  - `fiyatYerel(deger)` → `{ 'tr-TR': '1.646,74', 'en-US': '1,646.74' }` (yerel haritası).
  - `sayiMetni(deger, hane, dil)` · `fiyatHanesi(mutlak)` · `sembolKisa(symbol)` · `BILINMEYEN = '—'`.
- **Kural kaynağı:** iOS `Doctrine/TASARIM-YONU-1.3.1.md` §2.9 — tam rakam, kısaltma yok; ayraç = uygulamanın seçili dili (TR `.`/`,` · EN `,`/`.`); fiyat hanesi KARAR 154 (≥1 → 2 · ≥0,01 → 5 · altı 8); işaret önde ASCII `-`, sıfıra yuvarlanan işaretsiz; bilinmeyen `—` (G8).
- **Kullanıcının dili sunucuda nereden okunuyor — ölçüldü:** `DeviceToken.locale`. iOS `NotificationsDevicesViewModel` cihaz kaydında `AppLocale.pushLocale()` gönderiyor; o fonksiyon **uygulama dilinden** (`code`) `tr-TR` / `en-US` yazıyor (cihaz bölgesi değil — §2.9-3 ile birebir). Şablon varyantı da `notification.service` içinde aynı `device.locale` ile seçiliyor. Bu yüzden fiyat bir **yerel haritası** olarak gönderiliyor ve teslimde `renderString` (F25.13 deseni, `render-string.ts`) cihazın diline göre çözüyor — başlık, gövde ve rakam aynı merdivenden iner; Türkçe gövdeye İngilizce ayraç giremez. Üçüncü bir dil (ör. `de-DE`) İngilizceye düşer — şablon da öyle.
- **Yuvarlama değişmedi:** rakamlar Decimal'in kendi `toFixed`'inden (HALF_UP) gelir, float'a çevrilmez. Test: EN metninden virgüller atılınca eski `toFixed(2)` ile bit-birebir aynı (11 örnek).
- **Altı gönderici düzeltildi** (bulgu dört dosya saymıştı; ikizi `deployment.worker` ölçümde çıktı):
  1. `activeMission.service` — elle kapanış `trade_position_closed` (sembol + fiyat)
  2. `activeMission.service` — toplu kapanış `trade_position_closed` (sembol + fiyat)
  3. `activeMission.service` — TP/SL `trade_tp_hit`/`trade_sl_hit` (sembol + fiyat + seviye)
  4. `activeMission.service` — likidasyon `mission_failed` (sembol)
  5. `deployment.service` — `trade_position_opened` (sembol)
  6. `deployment.worker` — `trade_order_filled` (sembol + fiyat) ← ikiz
- **Şablon metnine dokunulmadı** → canlı DB'de şablon yazımı gerekmez, yeni oyuncu metni yok.
- **Push yükü (`dataJson`):** `price` artık `"1.646,74"` gibi yerel dize. iOS bu alanı okumuyor (ölçüldü: `AppDelegate` yalnız `deepLink` okuyor; `positionClosedDetail` ayrı bir soket olayı, etkilenmez).

### 2.2 Sembol — `ETHUSD` → `ETH`

- `sembolKisa`: yalnız **sondan** `USDT` · `USD` · `P1X` soneki sökülür; geriye bir şey kalmayacaksa (`USDT`) kod olduğu gibi döner.
- **Mevcut eşleme var mıydı — ölçüldü:** sunucuda üç parça var, hiçbiri pozisyon bildirimine doğrudan uymuyor:
  - `app/gunun-sinyali.ts › sembolAdi` — özel (dışa aktarılmıyor), yalnız `USD` sonekini söküyor ve `USDT/CASH/P1X`'i `CASH`'e eşliyor (sinyal sepeti anlamı; pozisyon için yanlış).
  - `market/binance.service.ts › SYMBOL_MAP` — özel, yalnız `…USDT` → taban.
  - `leverage/data-provider/grid-feed.service.ts › SYMBOL_MAP` — pozisyonun kabul edilen çift biçimlerinin listesi (*"Accepts multiple suffix formats: USD, USDT, P1X"*) → sonek listesi buradan.
  - Sonuç iOS `CanliPnl.coin` ile aynı (`BTCUSD` / `BTCUSDT` → `BTC`). Site koduna (gunun-sinyali) dokunulmadı.

### 2.3 Sıralama ödülü `{{tierName}}` — iki göndericide aynı anlam

- **Ölçüm:** şablon gövdesi `{{tierName}} · {{itemName}} envanterine geçti.`; şablonun kendi notu yuvanın anlamını yazıyor: *"yerine kademe (`{{tierName}}`) geçti"*. LFA worker'ı kademeyi (`Primal`…) dolduruyordu; ortak servis (`minerift · fightarena · mergefall · market`) ham sıra aralığını (`#1-1`).
- **Karar (SKILL — adlandırma; Reader'ın vetosu açık):** iki gönderici de **LFA ödül tablosunun mevcut kademe sözlüğünü** kullanır (Primal · Ancient · Paragon · Normal · Basic). Ortak servis kademeyi **verilenden** türetir (`odul-ozeti.ts › odulKademesi`):
  - seviye-0 item → `Normal` (`grantReward` item'ı seviye 0'da verir; LFA tablosunda `Normal` = level 0, consumable değil),
  - Gold / scroll → `Basic` (LFA tablosunda `Basic` = consumableOnly; `BASIC_CONSUMABLE_CODES`),
  - karışık ödülde en yüksek kademe.
  - Oyuncu metninde karşılığı zaten var: iOS `lfa.tut.rates.normal.t` *"Normal drop — Standard item"* · `lfa.tut.rates.basic.t` *"Basic drop — Gold, Scroll'lar"*. **Yeni metin yok.**
- **Reddedilen iki seçenek (gerekçeli):**
  1. *Sıradan türetmek* (1. sıra = Primal): ortak tahtada 1. sıra **seviye-0** APS Master alıyor — "Primal" yazmak oyuncuya almadığı bir kademeyi söylemek olurdu (sahicilik ihlali). Mutasyon T5 bunu kırmızıya çeviriyor.
  2. *LFA'yı da `#1-1`'e çekmek*: tek satırlık "aynı anlam" olurdu ama LFA haberindeki gerçek bilgiyi (Primal) siler ve bulgunun "ham" dediği değeri yayardı.
- **Sınıflanamayan ödül** (yalnız P1X gibi; bugünkü tohumda YOK — test 45 kademenin 45'ini sınıflıyor): kademe uydurulmaz, eski aralık basılır ve `leaderboard.reward.kademe_siniflanamadi` uyarısı düşer. ⚠ İlk sürümde bu iddia ÇİVİSİZDİ (inceleme: `return '#a-b'` → `return ''` mutasyonu 18 süit / 106 test yeşil kaldı); onarımda gerçek dağıtım testiyle çivilendi — §8 madde 1.
- **LFA worker'ına dokunulmadı** (sıralama mekaniği donuk). `BASIC_ODUL_KODLARI` worker listesinin ikizi; test worker kaynağını okuyup eşitliği çiviliyor (kayan ikiz nöbeti).
- **Hangi tahtadan geldiği hâlâ yazmıyor** — tahta adı ya yeni metin ya şablon değişikliği (canlı DB yazımı) ister → bu kolun dışında, §5.

### 2.4 `marketTrend` (`Eğilim: DOWNTREND`) — **SKIPPED · P8 #9'a bağlı**

> ⚠ **DÜZELTME (onarım S-bildirim):** bu bölüm önce *"mevcut Türkçe karşılık HİÇBİR yerde yok"* deyip üç kelimelik ayrı
> bir aday seti öneriyordu. **Yanlıştı ve geri çekildi** (kelimeler burada tekrar edilmez). Aday ZATEN var:
> iOS `Doctrine/TASARIM-YONU-1.3.1.md` §5 P8 tablosu **9. satır** — *Current Market · No Trend · BEARISH/DOWNTREND* →
> *"Güncel piyasa" · "Yön yok" · "Düşüşte" · "Aşağı trend"* (yer: Piyasa okuması · tür: çeviri · Reader onayı bekliyor).
> Bulgunun kendi atfı da buydu (*P8 #9 / C5 #44*). Kolun taraması METIN-ONAYI'na bakıp TASARIM-YONU §5'i atlamıştı
> (yokluk iddiası yanlış dosyada kanıtlandı). Reader'a İKİ aday seti gitmez: **tek kaynak P8 #9.**

Bugünkü durum — ölçüm:
- Sunucu `src/` · `scripts/` · `tools/` · `docs/`: `DOWNTREND` yalnız üretici (`uret-mission-korpusu.ts`), panel datalist'i ve kanıt JSON'larında; `content-translation.seed.ts` (ITEM_TR · GAME_TR) içinde trend eşlemesi yok.
- iOS `Localizable.strings` (tr): trend anahtarı yok; `SinyalBolumleri.swift` `marketTrend`i ham basıyor.
- iOS `Doctrine/METIN-ONAYI-1.3.1.md`: trend satırı yok — aday P8 #9'da duruyor (yukarıda).
⇒ Kurala göre **dokunulmadı** (yeni oyuncu metni Reader onayı ister). **Bu kol yeni aday ÖNERMEZ;** P8 #9 onaylanınca
sunucu bildirimi (`Eğilim: {{…}}`) aynı onaylı kelimeleri kullanır — uygulama yeri: `periyot-etiketi.ts` deseninde
bir yerel haritası, `mission.service` üç gönderici (`signal_created/updated/executed`). ⚠ P8 #9 satırı istemcinin
Piyasa okuması yüzeyi için yazıldı; sunucu bildiriminde aynı kelimelerin geçmesi o onayın kapsamına girer mi —
onay paketinde tek cümleyle sorulur, ayrı aday seti olarak değil.

---

## 3. (b) H-clash-3 — sıralamada ad

> ⚠ **DÜZELTME (onarım S-bildirim · şef kararı):** ilk sürüm `name` alanına HESAPLANMIŞ görünen adı koyuyordu (`gorunenAd`:
> kırpılmış ad, yoksa username; asla null; `username` gelmiyordu). Aynı adlı alan `/leaderboards`ta HAM ve null olabilir, yanında
> `username` gelir — iki uçta iki anlam olurdu, iOS okumaya başlayınca anlam donardı (alan eklemek güvenli, kaldırmak değil) ve
> `username` olmadan Clash satırından Witness vitrini (`GET /showcases/:username`) açılamazdı. Şef kararıyla şekil `/leaderboards`a
> eşitlendi; `gorunenAd` söküldü (çağıranı kalmadı). Ayrıntı §8 madde 5.

- `clash.service.ts › getClashLadder`: `user` ilişkisinden `name` + `username` seçilir; satıra **EK iki alan**: HAM `name` (null olabilir) + `username` — `leaderboard.service` `mapRow`daki `name: row.user.name ?? null, username: row.user.username` ile birebir. Sunucu görünen ad HESAPLAMAZ; istemci `name ?? username` basar (iOS `RankUserScore` emsali). Eski alanlar (`userId · points · wins · losses · draws · retreats`) ve sıra (puan ↓, galibiyet ↓) aynen; `user` nesnesi yanıta **sızmaz**.
- Boş/boşluk `name` `/leaderboards` gibi HAM geçer (şema `name`'i `z.string()` ile alıyor, `""` ya da boşluk geçebilir). `RankUserScore` boş adı username'e düşürür (`!name.isEmpty`), yalnız-boşluk adı düşürmez — iki uçta ORTAK, önceden var olan bir istemci ayrıntısı (§4).
- **Misafir doğrulandı:** `guest.service` misafire `name` yazmıyor, `username` = sunucunun kod adı (`generateGuestCodename`, ör. `still_blade_47`). Test GERÇEK `createGuestUser` ile misafir yaratıyor ve satırda `name: null` + kod adını ölçüyor.
- **Geriye uyumlu:** bugünkü iOS `ClashLadderRow` yalnız bildiği alanları çözer → yeni iki alanı yok sayar.
- `clash.route.ts` openapi açıklaması satır alanlarını ve şekli yazar.

---

## 4. iOS sonraki tura not (bu kolun işi DEĞİL)

- **Alanlar: `name` (null olabilir) + `username` (her satırda dolu)** — `/leaderboards` ile aynı şekil.
- `ClashService.swift › ClashLadderRow`'a `let name: String?` + `let username: String?` (eski sunucuda ikisi de yok → `nil`).
- `ClashLobbyView › siralamaBlogu`: `String(r.userId.prefix(8))` yerine `RankUserScore` kuralı — `name` boş değilse o, değilse `username`, ikisi de yoksa `"—"` (kimlik öneki asla). Yalnız-boşluk ad `RankUserScore`'da da süzülmüyor; ikisi birlikte düzeltilirse iki uç aynı kalır.
- `username` ile Clash satırından Witness vitrini (`GET /showcases/:username`) açılabilir hâle gelir; açılıp açılmayacağı iOS turunun kararı.

---

## 5. Kapsam dışı — görülen ama dokunulmayan (BACKLOG adayı)

1. **marketTrend TR karşılığı** — iOS TASARIM-YONU §5 **P8 #9** adaylarına bağlı (§2.4); bu kol ayrı aday önermez.
2. **Ödül haberinde tahta adı** — yeni metin ya da şablon değişikliği (canlı yazım) ister.
3. **Pazar yeri bildirimleri** (`marketplace_order_*`): `{{side}}` ham enum (`BUY/SELL`) Türkçe gövdede; `price` gövdede yok ama yükte ham. Ayrı kol.
4. **DB'deki eski bildirim satırları** ham kalır (render edilmiş metin saklanıyor); temizlemek canlı veri yazımıdır → Reader onayı (ya da akışla eskimesi kabul edilir).
5. **🔴 Test altyapısı — paylaşılan Redis, izole DB'yi deliyor (ölçüldü, bu kolda yakalandı):** `test-izole.sh` her koşuya ayrı Postgres verir ama Redis TEK (`localhost:6379`). `feature-flags:all` bayrak önbelleği (60 sn) bütün kutularca paylaşılıyor. Mutasyon sınavında üç başka çalışma ağacından 9 jest süreci koşarken benim misafir testim başka kutunun "misafir kapalı" setini okudu → `beforeAll` düştü (7/7 kırmızı; tek başına 1/7). Ters yönü de aynı derecede gerçek: bayrak açan bir test o anahtara 60 sn "AÇIK" yazıp başka kolun "kapalıyken 403" iddiasını (`tests/user/guest-entry.test.ts` ilk testi) bozabilir. Kendi testimi bayrak kapısını taklit ederek bu yarıştan çıkardım (6 yabancı süreç koşarken 5/5 yeşil). **Kalıcı çare kolun dışında:** `test-izole.sh` koşu başına Redis veritabanı numarası (ya da anahtar öneki) vermeli — yoksa paralel kollar birbirinin bayrak/kuyruk durumunu görmeye devam eder.

---

## 6. Testler ve kanıt

**Yeni süitler (hepsi `npm run test:izole`, kendi geçici kutusunda) — onarım sonrası hâl:**

| Süit | Test | Ne çiviler |
|---|---|---|
| `tests/notification/bildirim-bicimi.test.ts` | 27 | TR/EN örnekleri (karedeki 1646.74 · 1667.67) · KARAR 154 eşikleri · işaret · yuvarlama eşitliği · sembol · GERÇEK şablonla uçtan uca cümle · yapısal nöbet: `src/`'de bu bildirimleri gönderen dosyalar tam 3, veri bloğu tam 6, hepsinde TEK `sembolKisa(…)`/`fiyatYerel(…)` çağrısı — **değer çağrının kapanışında biter, kuyruk yok** (onarım §8-4) — hiçbirinde `.toFixed(` |
| `tests/reward/odul-kademesi.test.ts` | 14 | `odulKademesi` kuralları · kayan ikiz (worker listesi + tablo) · tohumun her kademesi sınıflanır · GERÇEK iki gönderici (kuyruk taklit): servis `Normal`/`Basic`, LFA `Primal` — aynı sözlük, ham aralık yok · **⑤ yedek dal** (onarım §8-1): yalnız-P1X kademe gerçek dağıtımda `#1-1` + uyarı TAM BİR KEZ, komşu P1X+Gold kademe `Basic` ve uyarısız |
| `tests/clash/ladder-ad.test.ts` | 5 | **`/leaderboards` şekli** (onarım §8-5, şef kararı): ad · `null` · boşluk ad olduğu gibi · `username` her satırda · GERÇEK misafir yaratılışı → `name: null` + kod adı (yalnız bayrak kapısı taklit — §5 madde 5) · anahtar kümesi 8 alan + sıra + limit · istemci adı (`name ?? username`) kimlik öneki değil. Kararlılık (ilk sürüm): 6 yabancı jest süreci koşarken 5/5 yeşil |
| `tests/notification/bildirim-kapanis-davranis.test.ts` | 2 | (onarım §8-4) elle kapanış — oyuncunun düğmesiyle AYNI çağrı (`closePrice` yok, fiyat `getQuotedPrice`): `ETHUSD` @ 1646.74 → yük `{ symbol: 'ETH', price: { tr-TR '1.646,74', en-US '1,646.74' } }` + iki dilde gerçek şablon cümlesi · toplu kapanış (`sendNotificationEventBulk`) iki sembolde aynı şekil |

**Güncellenen beklentiler (ham değeri çiviliyorlardı):** `tests/tpsl/tpsl.economy.test.ts` (`'BTCUSDT'`·`'95.00'` → `'BTC'` + yerel haritası) · `tests/leverage/likidasyon-push.test.ts` (`'BTCUSDT'` → `'BTC'`).
**Güçlendirilen (onarım §8-4):** `tests/leverage/leverage.worker-flow.test.ts` "dolum bildirimi" — yalnız "gitti" değil yükün ŞEKLİ (taban kod + yerel harita); süzgeç `userId`, çünkü worker önceki testin bekleyen emrini de aynı tick'te dolduruyor (ölçüldü: ilk deneme 2 yük gördü).

**Regresyon koşuları** (ilk ikisi kod commit'lerinde, `30b97f6` test düzeltmesinden ÖNCE; HEAD'deki son koşu aşağıda "Son doğrulama"da):
- Dokunulan yolların süitleri: **15 süit / 161 test yeşil** (tpsl.economy · likidasyon-push · leverage.worker-flow · side.bildirim-kelimesi · odul-haberi · clash/mac · leaderboard-reward-retry · lfa-leaderboard-reward · periyot-etiketi · render-yerel · notification-template-contract · oyuncu-metni-damga-yok · varyant-varsayilan · dagitim-sahiplenmesi · asili-donem-yeniden-hedef).
- Klasör taraması `tests/icerik` + `tests/i18n` + `tests/notification` + `tests/clash`: **40 süit / 1055 test yeşil**.
- `npx tsc --noEmit` (Mac, çalışma ağacı): **0 hata**.

**Mutasyon sınavı:** `tools/nobet/bildirim_ham_mutasyon.py` → karne `tools/nobet/bildirim-ham-mutasyon-karnesi.txt`.
**40/40 mutasyon kırmızı · 6/6 kontrol (yalnız yorum) yeşil · derlenmeyen yok** (onarım sonrası tam koşu; ilk tur 28/28 ·
3/3 idi — onarım 17 mutasyon + 3 kontrol ekledi, Clash'in L1–L6'sı şef kararı şekline göre yeniden yazıldı). Her kural ≥2 mutasyonla:

| Kural | Kıran mutasyonlar |
|---|---|
| R-F1 ayraç dile göre | F1 TR ayraçları EN'inki (15 kırmızı) · F2 gruplama yok (11) |
| R-F2 KARAR 154 eşikleri | F3 `gte(1)`→`gt(1)` · F4 0,01→0,001 |
| R-F3 işaret / sıfır işaretsiz | F5 `-0,00` basılır · F1 |
| R-F4 yuvarlama değişmedi | F9 HALF_UP → aşağı · F2 |
| R-F5 her gönderici `fiyatYerel` | F0 eski `activeMission` dosyası · F6 toplu kapanış · F7 emir dolumu (ikiz) · F8 TP/SL seviyesi · **F8b aynı mutasyon DAVRANIŞ süitinde** (`tpsl.economy`, gerçek stop kapanışı) |
| R-S1 sembol tabanı | S1 USDT listeden düşer · S2 önek aranır · S5 `USDT` → boş |
| R-S2 her gönderici `sembolKisa` | F0 · S3 açılış · S4 likidasyon · **S4b DAVRANIŞ süiti** (`likidasyon-push`, gerçek watcher kapanışı) |
| R-T1 kademe verilenden | T2 item → Basic · T3 karışıkta Gold ezer · **T5 sıradan "Primal"** (reddedilen seçenek kırmızı) |
| R-T2 servis kademeyi gönderir | T0 eski servis dosyası (`#1-1`) · T1 kademe dalı kapalı |
| R-T3 kayan ikiz | T4 COPY_SCROLL listeden düşer · T2 |
| R-T4 yedek dal: sınıflanamayan → `#a-b` + uyarı, yalnız o *(onarım)* | Y1 boş döner (incelemenin yeşil kalan mutasyonu) · Y2 uyarı `debug`a iner · Y3 kademe uydurulur (`Basic`) · Y4 uyarı sınıflanan kademede de düşer |
| R-F6 değer çağrının kapanışında biter *(onarım)* | R1 elle kapanış `['en-US']` (eski çapa yeşildi) · R2 toplu kapanış `['tr-TR']` · R3 dolum `['en-US']` · R4 sembole `.toLowerCase()` kuyruğu |
| R-F7 aynı yollar DAVRANIŞTA *(onarım)* | R1b elle kapanış · R2b toplu kapanış (`bildirim-kapanis-davranis`) · R3b emir dolumu (`leverage.worker-flow`, gerçek worker tick'i) |
| R-L1 `/leaderboards` şekli: HAM `name` *(onarım — şef kararı)* | L1 hesaplanmış görünen ad (ilk sürümün şekli) · L4 boşluk ad normalize edilir · L6 misafire sabit ad |
| R-L2 `username` her satırda, ham *(onarım)* | L2 username görünen ad taşır · L5 username kısaltılır |
| R-L3 geriye uyum / sızıntı yok | L3 `user` nesnesi sızar · L2 |
| R-L4 misafir: `name: null` + kod adı | L6 (yalnız misafir testi kırılır — tam hedef) · L5 |
| KONTROL (yalnız yorum, YEŞİL kalmalı) | K-F · K-T · K-L · K-S · K-A (davranış) · K-A2 (yapısal: satır sonu yorumu kuyruk sayılmaz) |

⚠ **Sınavın kendisi bir kusur yakaladı (ilk tur):** ilk tam koşuda (eski) L6 `7/7` kırmızıydı — kanıt değil, `beforeAll` çöküşüydü (tek başına `1/7`). Sebep §5 madde 5'teki paylaşılan Redis yarışı. Test düzeltildi, sınav baştan koşuldu; karnedeki sayılar ikinci koşunun.

**Son doğrulama (ilk tur, `e34981c`):** `tsc --noEmit` çıkış 0, çıktı yok · `tests/notification · reward · clash · tpsl · leverage · side · leaderboard` + `lfa-leaderboard-reward` + `notification-template-contract`: **72 süit / 801 test yeşil**. Onarım sonrası doğrulama: §8.

---

## 7. Güvenlik çiti beyanı

- Test yalnız `npm run test:izole -- <yol> --rootDir <çalışma ağacı>`; `.env*` hiçbir yere kopyalanmadı, `DATABASE_URL`/sır basılmadı.
- `tsc` yalnız Mac'te.
- Canlı veri: okuma da yazma da YOK.
- Paylaşılan durum: yeni testler paylaşılan Redis'e yalnız kendine özgü bir anahtar (`lfa:leaderboard:test-kademe`) yazar; bayrak önbelleğine ve ödül kuyruğuna dokunmaz (§5 madde 5).
- Ana depoya kaynak dosya yazılmadı. ⚠ Tek yan etki, dürüstçe: ilk test koşusunda jest'in HTML raporlayıcısı ana deponun `reports/report.html` dosyasının (gitignore'da, önceki koşulardan zaten vardı) üzerine yazdı; sonraki tüm koşular `--reporters=default` ile yapıldı. `git status` ana depoda temiz.
- LFA mekaniği, şablon metinleri, para etiği: dokunulmadı. Yeni oyuncu metni: yok (`Normal`/`Basic` mevcut kademe adları, `—` mevcut bilinmeyen işareti).

---

## 8. ONARIM S-bildirim (2026-12-03) — şüpheci incelemenin beş bulgusu

**İncelemenin hükmü:** *inebilir*; beş bulgunun beşi **düşük**. Şef notu dördünü bağladı (Clash alan şekli ZORUNLU karar ·
P8 #9 · yedek dal testi · yapısal çapa); Normal/Basic etiketine hüküm vermedi. **Taban:** `main` `989569a` ilerlememişti —
`git rebase main` *"up to date"*. Dal aynı. Push / merge / deploy / canlı okuma-yazma YOK. `DURUM.md`'ye dokunulmadı (şef notu).

**Commit'ler:** `5c5e107` fix(clash) · `a874c71` test(siralama-odulu) · `cffe9a3` test(bildirim) · `fd5dded` docs(S-bildirim)
P8 #9 · `7a46584` test(nobet) karne · bu rapor.

| # | Bulgu (dosya) | Hüküm | Kanıt |
|---|---|---|---|
| 1 | `kademeAdi` yedek dalı hiçbir testle ısırılmıyor (`leaderboard.reward.service`) | **KAPANDI** | `odul-kademesi` ⑤ · Y1–Y4 kırmızı · K-S yeşil |
| 2 | Ortak tahtada `Normal`/`Basic` etiketi — Türkçe gövdede İngilizce ad, "sıradan" okuması (`odul-ozeti`) | **AÇIK** — Reader vetosu | — (aşağıda karar yolu) |
| 3 | `marketTrend` için ayrı aday seti; P8 #9 zaten var (rapor) | **KAPANDI** | §2.4 düzeltmesi (belge; kod davranışı yok → nöbet uygulanamaz) |
| 4 | Yapısal nöbet yalnız `fiyatYerel(` başlangıcına bakıyor (`bildirim-bicimi.test`) | **KAPANDI** | çapa + davranış · R1–R4 + R1b–R3b kırmızı · K-A, K-A2 yeşil |
| 5 | Clash `name` = hesaplanmış görünen ad; `/leaderboards`'ta ham + `username` (`clash.service`) | **KAPANDI** — şef kararı | L1–L6 kırmızı · K-L yeşil |

### 1 · Yedek dal artık ısırılıyor
`tests/reward/odul-kademesi.test.ts` ⑤ — `minerift`/DAILY'de GERÇEK dağıtım (yalnız kuyruk taklit): 1. kademe yalnız P1X
(LFA sözlüğünde karşılığı yok) → `tierName: '#1-1'` (kademe UYDURULMAZ, sözlükte değil) ve
`leaderboard.reward.kademe_siniflanamadi` uyarısı **tam bir kez**, `{ leaderboardId, minRank: 1, maxRank: 1 }` yüküyle;
2. kademe P1X + Gold → `Basic`, uyarısız (yedek dal YALNIZ sınıflanamayana düşer). P1X ödülü `depositFunds` yolundan geçtiği
için iki oyuncuya çekirdek + MAIN havuzu kuruldu — ödül gerçekten yatıyor (`distributedCount: 2`).
Mutasyonlar: Y1 `return ''` (incelemenin YEŞİL kalan mutasyonu — artık kırmızı) · Y2 uyarı `debug`a iner (sessiz) ·
Y3 `return 'Basic'` (kademe uydurulur) · Y4 uyarı sınıflanan kademede de düşer. Kaynak koda dokunulmadı.

### 2 · AÇIK — `Normal`/`Basic` etiketi (SKILL adlandırma, Reader vetosu)
**Eminim (mekanizma):** etiket anlamca DOĞRU — ortak tahtada 1. sıra seviye-0 item alıyor (LFA tablosunun `Normal`
satırı), Gold/scroll `Basic`; 1. sıraya `Primal` yazmak almadığı kademeyi söylemek olurdu (T5 bunu kırmızıya çeviriyor).
Yeni kelime yazılmadı: aynı adları LFA worker'ı aynı şablon yuvasında zaten basıyor.
**İki risk (inceleme, ölçüldü):** (1) Türkçe gövdede İngilizce `Basic` daha sık görünecek (ortak tahtada 2–10. sıra);
`Primal`/`Normal`/`Basic` iOS TASARIM-YONU §2.10 mühürlü ad listesinde de `tools/i18n/kanonik_ad_guard.py` `KANONIK`
listesinde de YOK (ikincisi bu turda grep'le doğrulandı). (2) 1. sıraya `Normal` demek doğru, ama oyuncu "sıradan" diye okuyabilir.
**Neden bu kolda kapanmadı:** kapatmanın iki yolu da bu kolun yetkisinde değil — (a) adları mühürlemek (§2.10 + `KANONIK`'e
eklemek; TASARIM-YONU'nun sahibi olarak şefin SKILL kararı), (b) Türkçe karşılık yazmak (yeni oyuncu metni → P8, Reader onayı). Üçüncü yol — `#1-1`'e geri
dönmek — bulgunun kendisini (ham sunucu değeri + aynı yuvada iki anlam) geri açar; doktrin §2.10 ham değeri istemez.
**Şefe (soru değil, karar yolu):** adlandırma SKILL yetkisindedir ve Reader'a SKILL kararı SORULMAZ (sunucu YASAK 6); bugünkü
SKILL kararı yürürlükte — mevcut LFA kademe sözlüğü, yeni metin yok. Şefin iki seçeneği: (a) `Primal · Ancient · Paragon ·
Normal · Basic` adlarını §2.10 mühürlü listesine + `KANONIK`'e eklemek (TASARIM-YONU'nun sahibi olarak SKILL kararı), ya da
(b) Türkçe karşılığı daha doğru buluyorsa P8 tablosuna satır açmak (yeni oyuncu metni → Reader onayı; onaylanırsa iki
gönderici — LFA worker + ortak servis — birlikte değişir). Reader'ın vetosu her iki yolda açık kalır. İnişi engellemez.

### 3 · `marketTrend` P8 #9'a bağlandı
§2.4 düzeltildi (`fd5dded`): ayrı aday seti geri çekildi; tek kaynak iOS TASARIM-YONU §5 P8 tablosu 9. satır. Kolun
taraması METIN-ONAYI'na bakıp TASARIM-YONU §5'i atlamıştı — yokluk iddiası yanlış dosyada kanıtlanmıştı. Koda dokunulmadı
(doğruydu). Bu bir belge düzeltmesi; çivilenecek kod davranışı yok, nöbet yazılmadı (süs olurdu).

### 4 · Yapısal nöbet çağrının kapanışına çapalı + üç yol davranışta
- `bildirim-bicimi.test.ts` ⑥ `cagriKuyrugu`: değer TEK `fiyatYerel(…)` / `sembolKisa(…)` çağrısı olmalı; parantez dengesiyle
  çağrının kapandığı yerden sonra kuyruk yalnız boş ya da `,` / `}`. `fiyatYerel(x)['en-US']`, `.toLowerCase()`, `+ '…'`
  kırmızı; satır sonu yorumu (yorumlar önce ayıklanır) kırmızı DEĞİL (K-A2).
- YENİ `bildirim-kapanis-davranis.test.ts`: elle kapanış oyuncunun düğmesiyle AYNI çağrıdan (`closePositionHandler`
  `closePrice` vermez → `getQuotedPrice`) ve toplu kapanış (`sendNotificationEventBulk`) gerçek servisten; yükün tam şekli +
  iki dilde gerçek şablon cümlesi.
- `leverage.worker-flow` "dolum bildirimi": yükün şekli çivili.
Mutasyonlar: R1–R3 aynı `['en-US']`/`['tr-TR']` kuyruğu üç blokta (YAPISAL) · R4 sembole kuyruk · R1b/R2b/R3b aynı üç
mutasyon DAVRANIŞ süitlerinde.

### 5 · Clash satırı `/leaderboards` şeklinde (şef kararı)
Şef kararı birebir uygulandı (`5c5e107`): satıra HAM `name` (null olabilir) + `username`; hesaplanmış görünen ad alanı YOK;
`gorunenAd` söküldü. Şekil `leaderboard.service` `mapRow` (`name: row.user.name ?? null, username: row.user.username`) ile
aynı; iOS `name ?? username` basar (`RankUserScore` emsali) ve `username` ile Witness vitrini açılabilir. Ayrıntı §3, iOS
notu §4. Mutasyonlar: L1 hesaplanmış ad (ilk sürümün şekli) · L2 username görünen adı taşır · L3 `user` sızar · L4 boşluk ad
normalize · L5 username kısaltılır · L6 misafire sabit ad. Eski L1–L6 (görünen ad kuralının mutasyonları) çapaları artık
olmadığı için yeniden yazıldı; "username alanını sil" yerine L2 alanı yanlış değerle doldurur (silinen alan testi DERLETMEZ —
derlenmeyen mutasyon kanıt değildir).

### Doğrulama
- `tsc --noEmit` üç yapılandırma (`tsconfig.json` · `tsconfig.tests.json` · `tsconfig.scripts.json`), `7a46584` üstünde: rc=0, çıktı yok.
- Mutasyon sınavı tam koşu (karne `tools/nobet/bildirim-ham-mutasyon-karnesi.txt` yeniden yazıldı, 6 dk, her koşu kendi izole
  kutusunda): **40/40 mutasyon kırmızı · 6/6 kontrol yeşil · derlenmeyen 0**. Onarımın 17 mutasyonu (Y1–Y4 · R1–R4 · R1b–R3b ·
  L1–L6) + 3 yeni kontrol; eski 23 (F/S/T) aynen kırmızı.
- Regresyon (`7a46584`, tek izole kutu): `tests/notification · reward · clash · tpsl · leverage · side · leaderboard · icerik ·
  i18n` + `lfa/lfa-leaderboard-reward` + `seed/notification-template-contract` → **94 süit / 1633 test yeşil** (klasörlerdeki
  92 dosya + 2 tekil = 94, sayı birebir; beş yeni/dokunulan süitin beşi içinde).

### Güvenlik çiti (onarım)
Test yalnız `npm run test:izole -- --rootDir <çalışma ağacı> <yol> --forceExit --reporters=default` (ana deponun betiği);
`.env*` hiçbir yere kopyalanmadı, `DATABASE_URL`/sır basılmadı. Yeni testler paylaşılan Redis'e yazmaz
(`bildirim-kapanis-davranis` Redis'i taklit eder; ⑤'in dağıtım yolu Redis kullanmaz). Canlı veri: okuma da yazma da YOK.
LFA mekaniği, şablon metinleri, para etiği: dokunulmadı. Yeni oyuncu metni: yok.
