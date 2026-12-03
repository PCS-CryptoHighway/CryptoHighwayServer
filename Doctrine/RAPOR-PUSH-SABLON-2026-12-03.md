# KOL push-sablon — Push yükü şablon anahtarını taşır (TH-6 sunucu kolu)

> **Tarih:** 2026-12-03 · **Taban:** `main` @ `162cf52` (canlıdaki kod, bu sabahki 4. deploy) ·
> **Dal:** `fix/push-sablon-anahtari` (push YOK · deploy YOK · merge YOK · canlıya yazma YOK)
> **Worktree:** `/Users/ustareader/Documents/CryptoH1/CryptoHighwayServer/.claude/worktrees/push-sablon`
> **Kaynak (sözleşme):** iOS `Doctrine/G1-E0B-RAPOR.md` §2 + §6.1 (g1-e0b worktree'si kalkmış; `inis/gorsel-1`
> üstündeki hâli okundu) + iOS kodunun kendisi: `CryptoHighway/AppDelegate.swift` › `OnPlanBildirimSunumu`
> ve `CryptoHighway/ViewModel/MarketVM/LimitEmirGeriBildirimi.swift` (salt-okur, `inis/gorsel-1` @ `eb3ecf0a`).
> Alan adları ORADAN alındı: `templateKey` · `orderId`. Uydurma alan yok.
> **Ölçüt:** sunucu `CLAUDE.md` güvenlik çiti · `HUKUM-DEFTERI.md` YASAKLAR + DOKUNULMAZLAR (hiçbirine
> dokunulmadı; #9 `tests/store/` borcuna dokunan dosya yok).
>
> **MONEY IN bağı:** ağırlık merdiveninde **4 · BAĞ**. Oyundayken pozisyon açıp kapatan oyuncu bugün aynı anı
> iki kez yaşıyor (oyunun pop'u + üstten toast + ikinci "tık" sesi) — gürültü, "tek an tek geri bildirim"
> hissini bozuyor → **Bağ → Tekrar** terimi. Bu dal tek başına gelir üretmez; iOS'ta zaten kurulu ama UYUYAN
> süzgeci **yeni iOS build'i gerekmeden** (TH-6 kodunu taşıyan build'lerde) uyandıran TEK sunucu adımıdır.
> Bedel: üç küçük kod satırı + nöbet; para yoluna, ekonomiye, metne dokunmaz.

---

## 1 · Oyuncu dilinde

Oyundayken LONG'a bastığında ya da pozisyonu kapattığında oyun anı zaten karşılıyor (pop, ses, darbe). Ama
hemen ardından aynı olay bir de üstten "Pozisyon açıldı" diye düşüyor ve ikinci bir ses çalıyordu — aynı anın
yankısı. iOS bunu susturacak süzgeci kurdu; süzgeç her bildirimin üstündeki **etiketi** (hangi şablondan
geldiği) okuyup karar veriyor. Sunucu bu etiketi bildirime **hiç koymuyordu** → süzgeç uyuyordu.

Bu dal etiketi her bildirime koyuyor. Limit emri dolumuna ayrıca **emrin kimliğini** ekliyor: iOS limit
dolumunu yalnız oyunun kendisinin kutladığı (ya da canlı bağlantıda kutlayacağı) emirde susturuyor; dün
verdiğin ya da uygulamayı kapatıp açtıktan sonra dolan emrin "Emir doldu" haberi **yine gelir** (oyun o anı
görmedi — haberi yutmak sessiz kayıp olurdu).

Değişmeyenler: bildirim metinleri, Bildirimler kutusundaki kayıtlar, rozet, eski alanlar, kampanya
bildirimleri, uygulama kapalıyken gelen sistem bildirimleri.

---

## 2 · Ne yapıldı (commit commit)

| Commit | Ne | Dosyalar |
|---|---|---|
| `5da53a5` feat | **(1)** `sendNotification` teslim kaydının `dataJson`una `templateKey` yazar — **iki dalda** (cihazlı · cihazsız). Anahtar **en sonda**: şablonun `data` sütunu da çağıranın değişkenleri de onu ezemez. Teslim kaydı push'un TEK taşıyıcısı (`push.service.ts` FCM `data`sını `dataJson`dan kurar), anahtar başka yere konamazdı. | `src/features/notification/notification.service.ts` |
| `2c2a756` feat | **(2)** `trade_order_filled` verisine `orderId: ord.id` (emrin kimliği, uuid metni = pozisyonun `orderId`si = iOS defterinin anahtarı). Şablon metni bu değişkeni kullanmaz. | `src/workers/deployment.worker.ts` |
| `8b2a24a` test | **(4)** Nöbet: 10 test (aşağıda §5). | `tests/notification/push-sablon-anahtari.test.ts` (yeni) |
| `e62562c` test | Mutasyon koşucusu + ham karne (+ ilk koşunun KÖR karnesi — kanıt imha edilmez, §5.2). | `tools/plan/kanit/mutasyon_push_sablon.py` · `tools/plan/kanit/push-sablon-mutasyon-2026-12-03.txt` · `tools/plan/kanit/push-sablon-mutasyon-2026-12-03.ilk-kosu-KOR.txt` |
| (bu commit) docs | Bu rapor. | `Doctrine/RAPOR-PUSH-SABLON-2026-12-03.md` |

**(3) için kod commit'i YOK — bilerek:** iOS süzgeci altı şablonluk ailede `templateKey`ten başka alan
okumuyor (§3.1) ve her birinin gönderim yolu (1)'in yazıldığı yerden geçiyor (§3.3). Eksik alan çıkmadı;
"eksik ne varsa" sorusunun ölçülmüş cevabı **hiçbiri**. Cevap nöbete bağlandı (④ yedi şablon gerçek veri
şekliyle, ⑦ kapsam kapalı).

---

## 3 · iOS süzgeci neyi okuyor — sunucu ne gönderiyor

### 3.1 Okunan alanlar (iOS kodu, salt-okur)

`AppDelegate.userNotificationCenter(_:willPresent:)` → `OnPlanBildirimSunumu.karar(userInfo:canliAbone:limitDurumu:)`:

| Alan | iOS okuması | Yoksa / bozuksa |
|---|---|---|
| **`templateKey`** | `userInfo["templateKey"] as? String` | toast (bugünkü davranış birebir) |
| **`orderId`** | yalnız `templateKey == "trade_order_filled"` iken: `userInfo["orderId"] as? String`, **boş değil** → `BekleyenLimitler.kutlamaDurumu(emirId:)` | toast |

Başka alan okunmuyor. Karar tablosu (iOS'un kendi kuralı, sunucu yalnız alanları taşır):

| Şablon | Uygulama önde + canlı abonelik kanıtlı | Kanıt yok (kopuk / arka plandan yeni dönüş) |
|---|---|---|
| `trade_position_opened` · `trade_position_closed` · `trade_tp_hit` · `trade_sl_hit` · `mission_failed` (likidasyon) · `signal_executed` | **yalnız kutu** (toast + ses yok, rozet tazelenir) | toast |
| `trade_order_filled` | defter `kutlandi` → kutu · `bekliyor` → kutu · `yok` → **toast** | `kutlandi` → kutu · diğer → toast |
| diğer bütün şablonlar (yeni sinyal, pazar, arkadaş, ödül, abonelik, `CUSTOM` …) | toast | toast |

### 3.2 Şablon şablon push yükü (FCM `data` → APNs `userInfo`)

| Şablon | Gönderici (kod) | Eski alanlar (aynen) | YENİ |
|---|---|---|---|
| `trade_position_opened` | `deployment.service.ts` › `createOrder` (MARKET) | `symbol` · `side` · `powerMultiplier` · `deepLink=/pro` | `templateKey` |
| `trade_position_closed` | `activeMission.service.ts` › elle kapanış + `processBulkClose` | `symbol` · `price` · `deepLink=/pro` | `templateKey` |
| `trade_tp_hit` / `trade_sl_hit` | `activeMission.service.ts` › TP/SL kapanışı | `symbol` · `price` · `level` · `deepLink=/terminal` | `templateKey` |
| `mission_failed` | `activeMission.service.ts` › likidasyon | `symbol` · `path` · `deepLink=/terminal` | `templateKey` |
| `signal_executed` | `mission.service.ts` › `sinyalCalistiBildir` | `marketTrend` · `deepLink=/signals` | `templateKey` |
| `trade_order_filled` | `deployment.worker.ts` › `fillOrderAndOpenPosition` | `symbol` · `side` · `price` · `path` · `deepLink=/terminal` | `templateKey` + **`orderId`** |
| tohumdaki diğer 31 şablon (gönderildiklerinde) | çeşitli (`sendNotificationEvent` · `sendNotification`) | aynen | `templateKey` |

Değerlerin hepsi metin (FCM `data` yalnız metin taşır; nöbet ② "metin-dışı değer yok" diye çivili). İki ad da
FCM'in ayrılmış adlarından değil (`from` · `notification` · `message_type` · `google.*` · `gcm.*`). Yük
büyümesi ~60 bayt (4 KB tavanın çok altında).

### 3.3 Görev (3) — "eksik ne var": ölçüldü, yok

Altı aile şablonunun HER göndericisi kuyruktan geçer: `sendNotificationEvent` / `sendNotificationEventBulk`
→ `notification-event-queue` → `NotificationEventWorker` → `sendNotification(job.data)` → teslim kaydı
(`templateKey` burada yazılır) → `processPushBatch` → `sendPushNotificationBatch` → FCM `sendEach`.
Doğrudan push yolu YOK: teslim kaydını yaratan tam iki çağrı yeri var (`sendNotification` · kampanya), FCM'e
giden tam bir yol var — nöbet ⑦ bu kümeyi adıyla sayar; yeni bir teslim yolu doğarsa kırmızı yanar.

### 3.4 Örnek yük (nöbetten, harfiyen)

```text
trade_position_closed · tr-TR cihaz
  notification: { title: "Pozisyon kapandı", body: "ETH pozisyonun 1.646,74 fiyattan kapandı." }
  data:         { symbol: "ETH", price: "1.646,74", templateKey: "trade_position_closed", deepLink: "/pro" }

trade_order_filled · en-US cihaz (gerçek worker dolumu)
  notification: { title: "Order filled", body: "Your T0601 Long order filled at 105.00." }
  data:         { symbol: "T0601", side: "Long", price: "105.00", path: "market",
                  orderId: "<emrin uuid'si>", templateKey: "trade_order_filled", deepLink: "/terminal" }
```

---

## 4 · Kutu kaydı ve geriye uyum

- **DB satırı (`NotificationDelivery`):** cihaz başına bir satır — sayı aynı. `userId · deviceTokenId · topic ·
  locale · timezone · title · body · deepLink · imageUrl · sound · status · campaign* · dedupeKey · ttlSeconds ·
  provider/hata/zaman sütunları` eski kodun yazacağı değerde (nöbet ⑤ eski kodun satırını kurup karşılaştırır).
  `dataJson`daki TEK fark `templateKey` anahtarı (dolumda `orderId` veri değişkeni olarak gelir). Yeni sütun /
  göç YOK — canlı şemaya dokunulmadı.
- **Oyuncunun kutusu:** kutu ucu (`GET /users/:id/notifications` → `getNotificationsDeliveryList`) oyuncuya
  `dataJson` **döndürmez** (`id · title · body · deepLink · imageUrl · sentAt · openedAt · topic`) → kutu
  birebir aynı. Nöbet ⑤ gerçek ucu oyuncu bağlamında çağırır.
- **Yönetici listesi** (ADMIN) ham satırı döndürür → `dataJson`da fazladan anahtar görür (zararsız).
- **Eski iOS build'leri / Android (RN):** fazladan anahtarı yok sayar (süzgeç kodu yok).
- **Okunmamış sayısı:** sunucu sayımı `status: SENT` ister; değişmedi.
- **WS** `notificationReceived {topic, templateKey}` karesi aynen (iOS o konuya abone değil, §2 G1-E0b).

---

## 5 · Kanıt

### 5.1 Nöbet — `tests/notification/push-sablon-anahtari.test.ts` (izole kutu, 10/10 yeşil)

Gerçek yol koşar: tohumun GERÇEK yazıcısı (`seedNotificationTemplates`) · `sendNotification` ·
`processPushBatch` · `sendPushNotificationBatch`'in **üretim dalı** (ortam yalnız o çağrının süresince
`production`, `finally` geri koyar); yalnız Firebase'in `sendEach`i yakalanır.

| # | Çivi |
|---|---|
| ① cihazlı | tohumdaki **38 şablonun** her biri, iki cihaz → 76 satır; her satırda `templateKey` = şablon (`iz` değişkeniyle eşlenir) |
| ① cihazsız | 38 şablon → 38 satır (cihazsız dal), aynı çivi |
| ② teslim yolu | 76 FCM mesajı; her `data.templateKey` metin ve doğru; hiçbir değer metin-dışı değil; kayıtlar `SENT` |
| ③ ezilemez | şablonun `data` sütunu ve çağıranın verisi `templateKey` taşısa bile gerçek anahtar kazanır; şablonun kendi alanı (`kaynak`) korunur |
| ④ eski alanlar ×2 | aile yedi şablon, göndericilerin gerçek veri şekliyle: `dataJson − templateKey` = eski formül; FCM `data` = o + `templateKey` + `deepLink`; başlık/gövde aynı · iki harfiyen çapa (kapanış TR, dolum EN) |
| ⑤ kutu kaydı | üç satırın (iki cihaz + cihazsız) her sütunu eski değerinde; kutu ucu 8 alan döndürür, `templateKey` yok |
| ⑥ dolum uçtan uca | gerçek `DeploymentWorker` dolumu → kuyruk yükünde `orderId` = emir = pozisyonun `orderId`si (metin) → gerçek `NotificationEventWorker` işleyicisi → kayıt → FCM `data` harfiyen |
| ⑦ kapsam kapalı | teslim kaydını tam iki yer yaratır; tabloya doğrudan yazım yalnız teslim servisinde; FCM'e tek yol |
| ⑧ çakışma yok | hiçbir şablon metninde `{{templateKey}}` / `{{orderId}}` yuvası yok |

### 5.2 Mutasyon — `tools/plan/kanit/mutasyon_push_sablon.py`

**SONUÇ: 13/13 mutasyon beklenen yerde kırmızı · hepsi derlendi · KONTROL yeşil · SHA geri dönüş AYNI.**
M0 (temiz) 10/10 yeşil. Kod: `8b2a24a` (kaynak `2c2a756` ile aynı; sonraki commit'ler yalnız araç + belge).

| Mutasyon | Ne bozar | Kırmızı testler |
|---|---|---|
| M1 | cihazlı dal anahtarsız | ① cihazlı · ② · ③ · ④ ×2 · ⑤ · ⑥ (7/10) |
| M2 | cihazsız dal anahtarsız | ① cihazsız · ③ · ⑤ (3/10) |
| M3 | anahtar başta — çağıranın verisi ezer | ③ (1/10) |
| M4 | dolum kimliksiz (`orderId` satırı silinir) | ⑥ (1/10) |
| M5 | dolum yanlış kimlik (`ord.userId`) | ⑥ (1/10) |
| M6 | teslim yolu kaydın `dataJson`unu FCM'e koymaz | ② · ③ · ④ ×2 · ⑥ (5/10) |
| M7 | FCM mesajı `data`yı boş gönderir | ② · ③ · ④ ×2 · ⑥ (5/10) |
| M8 | eski alanlar düşer (yalnız anahtar) | ① cihazlı · ② · ③ · ④ ×2 · ⑤ · ⑥ (7/10) |
| M9 | yanlış anahtar değeri (`template.id`) | ① cihazlı · ② · ③ · ④ ×2 · ⑤ · ⑥ (7/10) |
| M10 | kampanya teslim tablosuna doğrudan yazar | ⑦ (1/10) |
| M11 | şablon metnine `{{orderId}}` yuvası | ⑧ (1/10) |
| M12 | anahtar metin değil (dizi) | ① cihazlı · ② · ③ · ④ ×2 · ⑤ · ⑥ (7/10) |
| M13 | kutu ucu oyuncuya ham satırı (dataJson dahil) döndürür | ⑤ (1/10) |
| KONTROL | yalnız yorum değişir | yeşil 10/10 |

Her mutasyon önce `tsc --noEmit` ile derlendi (nöbetin yüklemediği dosyalar dahil — M10); derlenmeyen mutasyon
KÖR sayılır. Ham karne: `tools/plan/kanit/push-sablon-mutasyon-2026-12-03.txt`.

⚠ **İlk koşu KÖRDÜ (kanıt imha edilmedi):** koşucu yedekleri dosya ADIYLA tutuyordu; iki ayrı
`push.service.ts` (bildirim/push · core/firebase) aynı yedek adına düştü, M1'den sonraki geri yükleme
bildirim/push'a Firebase dosyasını yazdı → M2–M5 `tsc` HATA (KÖR), M6 çıpa bulunamadı. M1 geçerliydi (geri
yüklemeden önce koştu). Düzeltme: yedek adı göreli YOL + ad çakışması iddiası + **her turdan sonra SHA
ölçümü** (yanlış geri yükleme koşuyu anında durdurur). Bozulan dosya git'ten geri alındı; yedi hedef dosyanın
blob'u HEAD ile birebir doğrulandı. Ham çıktı: `tools/plan/kanit/push-sablon-mutasyon-2026-12-03.ilk-kosu-KOR.txt`.

### 5.3 Mevcut süitler + tip kontrolü

- **Bu yolların bütün mevcut süitleri, son kodla (izole kutu, `--runInBand`): 50 süit / 575 test YEŞİL, rc 0.**
  `tests/notification` (14, yenisi dahil) · `tests/workers` (3) · `tests/side` (9) · `tests/leverage` (11:
  worker-flow · limit-dolum-atomik · likidasyon-push · toplu kapanış …) · `tests/tpsl` (5) · şablon sözleşmesi ·
  `mission/sinyal-bildirim-gercek-eylem` · `faz2/quest-tick-query-budget` · `marketplace/matching` ×2 ·
  `chat/dm-bildirimi` · `reward/odul-haberi` · `subscription/billing-grace-period`.
- Adım koşuları: (1)'den sonra yapısal nöbetler 43/43 · (2)'den sonra worker akışı + yapısal nöbetler 56/56.
  Yapısal nöbetler (`render-yerel` ⑤ · `bildirim-bicimi` ⑥ · şablon sözleşmesi · `side.bildirim-kelimesi`) bu
  dalın satırlarını da okur ve yeşil — anahtar iki dalda eski çağrı biçimini (`veriyiDuzlestir(data, …)`)
  bozmadan eklendi.
- **`tsc --noEmit` (Mac, worktree, `node_modules` ana depoya symlink):** taban rc 0 · her kod commit'inden sonra
  rc 0 · son hâl rc 0. Sunucuda tsc koşulmadı.
- **ESLint** (değişen iki kaynak dosya): ana depodakiyle AYNI önceden var olan 13 bulgu (`any` · boş blok —
  bu dalın satırları değil; iki satır numarası eklenen 8 satır kadar kaydı), **yeni bulgu 0**. Test dosyası
  deponun eslint yok-sayma listesinde.
- `tests/store/` (DOKUNULMAZ #9, belgeli 11 kırmızı) koşulmadı: bu dal mağaza koduna dokunmuyor.

---

## 6 · Deploy sonrası telefonda neye bakılır (iniş sonrası kare — şef)

**Ön koşul:** canlıya deploy Reader onayıyla (sunucu kuralı; bu dal deploy ETMEDİ). Telefondaki build TH-6
kodunu (G1-E0b) taşımalı — taşımıyorsa fark YOK (eski build fazladan alanı yok sayar), bu beklenen.

1. **Uygulama açık, Pro:** pozisyon aç → yalnız oyunun anı (dolum sesi + darbe). Üstten toast **YOK**, ikinci
   ses **YOK**. Bildirimler kutusunda "Pozisyon açıldı" kaydı **VAR**, rozet +1.
2. **Pozisyonu kapat** (tek ve "hepsini kapat") → yalnız pop; toast yok; kutuda "Pozisyon kapandı".
3. **TP / SL / likidasyon** uygulama açıkken çalışırsa → yalnız kapanış pop'u; toast yok; kutuda kayıt.
4. **UYGULA (sinyal)** → "Sinyal çalıştı" toast'ı yok, kutuda var.
5. **Haber push'ları** ("Yeni sinyal", pazar, arkadaş, ödül) → toast **GELMEYE DEVAM EDER** (aile dışı, beklenen).
6. **Limit emri, bu oturumda verildi** → dolunca yalnız oyunun dolum sesi + darbesi; toast yok.
   **Uygulamayı kapatıp aç, eski emir dolsun** → "Emir doldu" toast'ı **GELİR** (oyun o dolumu görmedi;
   beklenen — sessiz kayıp yok).
7. **Uygulama arka planda / kapalı** → bütün push'lar sistem bildirimi olarak eskisi gibi gelir (değişmedi).
8. **Arka plandan dönüp hemen işlem** → ilk push'lar toast olabilir (yeni abonelik onayı gelene dek; iOS
   G1-E0b §2 sınır 1, beklenen).

**Sunucu tarafı salt-okur doğrulama** (canlıya YAZMA yok; canlı okuma Reader onayıyla):

```sql
SELECT "dataJson"->>'templateKey' AS anahtar, "dataJson"->>'orderId' AS emir, "createdAt"
FROM "NotificationDelivery"
WHERE "createdAt" > now() - interval '1 hour'
ORDER BY "createdAt" DESC LIMIT 20;
```

Deploy'dan sonra doğan her satırda `anahtar` dolu; `trade_order_filled` satırlarında `emir` dolu olmalı.
Deploy'dan ÖNCEKİ satırlarda ikisi de boş (geriye dönük yazım yok — beklenen).

---

## 7 · Atlananlar (bilinçli)

- **Kampanya push'ları** (`campaign.service.ts`, MARKETING yayını) `templateKey` taşımaz. Görev kapsamı
  `notification.service.ts` + teslim yolu; kampanyada `templateId` boş olabilir (anahtar olmayabilir); iOS
  süzgecinde fark yaratmaz (aile dışı ⇒ toast, bugünkü gibi). Nöbet ⑦ bu yolu adıyla sayar. İstenirse ayrı kalem.
- **Canlı DB'deki şablonların `data` sütunu ölçülmedi** (iOS raporu da aynı notu düşüyor; canlı okuma Reader
  onayı ister). Artık önemsiz: anahtar en sonda, şablonun `data`sı onu ezemez (nöbet ③).
- **`DURUM.md` / `CEVAPLAR.md`** bu dalda yazılmadı — paralel dallarla çakışmasın diye (kardeş dalların
  emsali); iniş turunda şef imleci günceller (DOKUNULMAZ #10 iniş commit'inde).
- **iOS tarafı** (iniş listesi, telefon karesi) iOS deposunun işi; bu kol oraya yazmadı.

---

## 8 · Yan bulgu (dokunulmadı — ayrı kalem adayı)

`push/push.service.ts` › `updateDeliveryResults`: `isDeadToken` listesinde `messaging/invalid-argument` var →
o kodla dönen her teslimde oyuncunun **cihaz token'ı silinir**. FCM v1 belgesine göre `INVALID_ARGUMENT`
yalnız bozuk token için değil **bozuk yük** için de döner (geçersiz `data` anahtarı, çok büyük mesaj …). Yani
bozuk bir yük oyuncuyu push'tan sessizce koparabilir (sessiz kayıp sınıfı).
**Eminim (mekanizma, kod okundu):** liste bu kodu içeriyor ve silme koşulsuz. Yerel firebase-admin (13.6.0)
`sendEach` doğrulaması mesaj başınadır (`Promise.allSettled`) — metin-dışı bir değer yalnız o mesajı
`messaging/invalid-payload` ile düşürür (listede yok, token silinmez); partinin tamamı düşmez.
**Emin değilim:** FCM'in sunucu tarafında hangi yük hatalarını `INVALID_ARGUMENT` olarak döndürdüğünün tam
listesi (belgeden, ölçülmedi) ve canlıda bu dalın hiç tetiklenip tetiklenmediği (canlı log okunmadı).
**Bu dal riski artırmaz:** eklenen iki değer metin, ayrılmış ad değil, ~60 bayt.

---

## 9 · Eminim / emin değilim

- **Eminim (kod + nöbet):** her `sendNotification` teslimi `templateKey`i iki dalda taşır ve FCM `data`sına
  metin olarak ulaşır; limit dolumu `orderId` taşır ve değer iOS defterinin anahtarıyla (pozisyonun
  `orderId`si) aynı; eski alanlar, metinler ve oyuncunun kutusu değişmedi.
- **Eminim (iOS kodu okundu):** süzgeç bu iki alanı bu adlarla, metin olarak okur; başka alan okumaz.
- **Emin değilim — yönetimi:** telefondaki davranışın kendisi (FCM → APNs → `willPresent` zinciri canlıda
  ölçülmedi). Yönetimi §6 karesi; sunucu tarafı salt-okur SQL ile anahtarın gerçekten yazıldığı görülür.
