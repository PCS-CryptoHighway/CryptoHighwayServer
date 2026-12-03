# KOL push-jeton — Cihaz jetonu yalnız kesin ölümde silinir (sessiz kayıp kapısı)

> **Tarih:** 2026-12-03 · **Taban:** `main` @ `3a9e348` ·
> **Dal:** `fix/push-jeton-sessiz-kayip` (push YOK · deploy YOK · merge YOK · canlıya yazma YOK · canlı okuma YOK)
> **Worktree:** `/Users/ustareader/Documents/CryptoH1/CryptoHighwayServer/.claude/worktrees/push-jeton`
> **Kaynak (bulgu):** `Doctrine/RAPOR-PUSH-SABLON-2026-12-03.md` §8 (yan bulgu, orada dokunulmamıştı).
> **Ölçüt:** sunucu `CLAUDE.md` güvenlik çiti · `HUKUM-DEFTERI.md` YASAKLAR + DOKUNULMAZLAR (hiçbirine
> dokunulmadı; #9 `tests/store/` borcuna dokunan dosya yok; LFA / para etiği / mağaza koduna dokunulmadı).
>
> **MONEY IN bağı:** ağırlık merdiveninde **1 · SESSİZ KAYIP**. Push, oyunu kapatmış oyuncuya ulaşan kanal:
> günlük ödül hatırlatması · emir doldu · TP/SL · sinyal · DM — ve **abonelik ödeme sorunu**
> (`subscription_billing_grace`: Apple kartı çekemedi, düzelmezse abonelik biter) → formülde **Tekrar** ve
> **Ödeyen%** terimleri. Bozuk bir yük oyuncunun jetonunu sildirdiğinde o oyuncuya bir daha push gitmiyordu —
> ve bunu ne oyuncu ne biz görüyorduk. Bu dal tek başına gelir üretmez; bu iki terimden sessiz bir sızıntıyı
> kapatır. Canlıda kaç oyuncuyu etkilediği **ölçülmedi** (canlı okuma bu kola izinli değildi — reçete §9).

---

## 1 · Oyuncu dilinde

Oyun sana bildirim gönderirken telefonunun **adresini** (cihaz jetonu) kullanır. Bildirimi taşıyan servis
(Firebase) bazen "bu mektup bozuk" diye geri çevirir. Sorun şu ki bu cevap iki ayrı şeyi anlatabiliyor:
**adres bozuk** ya da **mektubun kendisi bozuk** (yasak bir etiket, fazla uzun bir gövde …). Sunucu iki
durumda da adresini **çöpe atıyordu**. Mektup bozuksa adresin sağlamdı ama yine de silindi → oyun
telefonunu yeniden kaydedene dek sana **hiçbir bildirim gitmedi**, kimse de sana söylemedi.

Artık: adresi yalnız Firebase'in **"bu adres artık yok"** dediği iki durumda siliyoruz. "Mektup bozuk"
cevabında adres yerinde kalıyor, bildirim kutunda duruyor, olay sunucu günlüğüne **sayılıyor** (hangi bildirim,
hangi kod — senin adın, adresin değil). Bir sonraki bildirim yine telefonuna gidiyor.

---

## 2 · Ne yapıldı (commit commit)

| Commit | Ne | Dosyalar |
|---|---|---|
| `afe6521` fix | **(1)** `isDeadToken` bir **izin listesi** oldu (`KESIN_OLU_JETON_KODLARI`: `messaging/registration-token-not-registered` · `messaging/invalid-registration-token`). `messaging/invalid-argument` jetonu SİLMEZ; teslim kaydı `errorCode` + `errorMessage` ile işaretlenir (durum `SENT` kalır — kutu görünürlüğü kasıtlı, §4); olay `logger.warn('push.invalid_argument', { templateKey, kod })` ile sayılır. Bilinmeyen her kod jetona dokunmaz (davranış aynıydı, artık yapısal). Şablon anahtarı `dataJson`dan tip daraltılarak okunur (`sablonAnahtari`; kampanya satırında `null`). | `src/features/notification/push/push.service.ts` (+56 / −7) |
| `320570a` test | **(2)** Nöbet: 9 test (§5.1). | `tests/notification/push-jeton-sessiz-kayip.test.ts` (yeni) |
| `3ccaf40` test | Mutasyon koşucusu + ham karne (§5.2). | `tools/plan/kanit/mutasyon_push_jeton.py` · `tools/plan/kanit/push-jeton-mutasyon-2026-12-03.txt` |
| (bu commit) docs | Bu rapor. | `Doctrine/RAPOR-PUSH-JETON-2026-12-03.md` |

---

## 3 · Kod adları — `node_modules`tan DOĞRULANDI (firebase-admin **13.6.0**)

`package.json` aralığı `^13.4.0`; kurulu sürüm `node_modules/firebase-admin/package.json` → `13.6.0`.
Yol: `sendEach` → (HTTP/2 ya da HTTP/1) `messaging-api-request-internal.js` › `buildSendResponse` /
`buildSendResponseFromError` → `messaging-errors-internal.js` › `createFirebaseError` → `getErrorCode` (FCM v1
gövdesindeki `details[]` içinden `google.firebase.fcm.v1.FcmError.errorCode`; yoksa `error.status`) →
`utils/error.js` › `FirebaseMessagingError.fromServerError` (`MESSAGING_SERVER_TO_CLIENT_CODE` →
`MessagingClientErrorCode`) → `PrefixedFirebaseError` kodun önüne `messaging/` koyar.

| FCM sunucu kodu | SDK istemci kodu | Bu dalın kararı |
|---|---|---|
| v1 `UNREGISTERED` · v1 kanonik `NOT_FOUND` · eski `NotRegistered` | `messaging/registration-token-not-registered` | **SİL** (jeton artık kayıtlı değil) |
| eski `InvalidRegistration` | `messaging/invalid-registration-token` | **SİL** (jetonun biçimi bozuk — FCM v1 hata kodu listesinde yok, v1'de beklenmez (belgeden); listede durması zararsız) |
| v1 `INVALID_ARGUMENT` · eski `InvalidParameters` · JSON-dışı HTTP 400 | `messaging/invalid-argument` | **KORU + SAY** (yük mü jeton mu — ayırt edilemez) |
| v1 `THIRD_PARTY_AUTH_ERROR` · `UNAUTHENTICATED` · eski `InvalidApnsCredential` | `messaging/third-party-auth-error` | koru (APNs sertifikası: HER iOS jetonu aynı anda düşer — silseydi bütün iOS oyuncuları giderdi) |
| v1 `SENDER_ID_MISMATCH` · `PERMISSION_DENIED` | `messaging/mismatched-credential` | koru (yetki/proje sorunu da olabilir) |
| v1 `QUOTA_EXCEEDED` · `RESOURCE_EXHAUSTED` | `messaging/message-rate-exceeded` | koru |
| v1 `UNAVAILABLE` / `INTERNAL` | `messaging/server-unavailable` / `messaging/internal-error` | koru |
| v1 `UNSPECIFIED_ERROR` · tanınmayan kod | `messaging/unknown-error` | koru |
| istemci doğrulaması (`validateMessage`) | `messaging/invalid-payload` | koru |
| sarmalayıcının kendi kodları (`core/firebase/push.service.ts`) | `batch-network-error` · `unknown-error` | koru |

**"SDK'da kesin bir alan var mı?" — YOK (ölçüldü):**
- `createFirebaseError` ham sunucu gövdesinden yalnız **kodu** (`getErrorCode`) ve **mesajı** (`getErrorMessage`)
  çıkarır; `fromServerError` hatayı `MessagingClientErrorCode` girdisinden kurar. Ham gövde (`details[]`, ör.
  `google.rpc.BadRequest.fieldViolations[].field = "message.token"`) **atılır** — yalnız `UNKNOWN_ERROR`
  dalında mesaja metin olarak eklenir. Hata nesnesinin öz alanları: `codePrefix` · `errorInfo{code, message}`
  (+ Error'un `message` · `stack`). Ölçüm: aynı `INVALID_ARGUMENT` kodlu iki FCM v1 gövdesi (biri
  `field: message.data`, biri `field: message.token`) SDK'nın kendi çevirmeninden geçirildi → **aynı kod, aynı
  alanlar, tek fark serbest metin mesaj**. Nöbet ⓪ bunu çiviler.
- Üstelik bizim sarmalayıcımız (`sendPushNotificationBatch`) hatayı zaten `{ code, message }`a indiriyor.
- Mesaj metni (ör. *"…not a valid FCM registration token"*) bir **alan değildir** (Google'ın serbest metni;
  sözleşmesi yok) → karar ona bağlanmadı (nöbet ① "jeton biçimi bozuk dese de" + mutasyon M9).
- Yan ölçüm: `messaging-internal.js` › `validateMessage` yalnız `data` DEĞERLERİNİN metin olduğunu denetler;
  `BLACKLISTED_DATA_PAYLOAD_KEYS = ['from']` tanımlı ama kütüphanede **hiçbir yerde kullanılmıyor**; boyut
  sınırı da istemcide denetlenmez. Yani ayrılmış veri anahtarı ya da çok büyük yük FCM sunucusuna gider ve
  `INVALID_ARGUMENT` olarak döner — §8 bulgusunun mekanizması kütüphane kodundan doğrulandı.
- Not: SDK'nın konu-aboneliği tablosu (`TOPIC_MGT_SERVER_TO_CLIENT_CODE`) `INVALID_ARGUMENT`'i
  `invalid-registration-token`a çevirir — ama yalnız konu API'lerinde; `sendEach` yolu bu tabloyu kullanmaz.

---

## 4 · Davranış: önce / sonra

| FCM cevabı | Önce | Sonra |
|---|---|---|
| `registration-token-not-registered` | jeton silinir · kayıt SENT + kod | **aynı** |
| `invalid-registration-token` | jeton silinir · kayıt SENT + kod | **aynı** |
| `invalid-argument` | **jeton silinir** · kayıt SENT + kod · sayım yok | jeton **YERİNDE** · kayıt SENT + kod + mesaj · `push.invalid_argument` uyarısı `{ templateKey, kod }` |
| öbür / bilinmeyen kodlar | jeton yerinde · kayıt SENT + kod | **aynı** (artık izin listesi: SDK yeni kod doğursa da silmez) |

**Neden `FAILED` değil `SENT` + `errorCode`:** `NotificationDelivery` çift amaçlı (push + uygulama içi kutu) ve
oyuncunun kutu ucu (`getNotificationsDeliveryList`) ile okunmamış sayacı yalnız `status: SENT` satırları okur.
Kaydı `FAILED` yapmak push'u düşen bildirimi oyuncunun **kutusundan da** silerdi — ikinci bir sessiz kayıp.
"Hata olarak işaretlenir" = `errorCode` / `errorMessage` sütunları (mevcut kasıtlı tasarım; mutasyon M8 bunu
kırar ve nöbet yakalar).

**Sayaç satırı neden bu iki alan:** `templateKey` (TH-6'dan beri her `sendNotification` kaydında; hangi
bildirimin yükü bozuk → düzeltilecek yer) + `kod`. Oyuncu kimliği, teslim kimliği, jeton ya da parmak izi
**yok**. İki alan adı da logger'ın sır kalıbına (`token|secret|…|receipt`) uymuyor → redaksiyon sayacı
silmez (nöbet ① bunu `redactSensitive` ile ölçer).

---

## 5 · Kanıt

### 5.1 Nöbet — `tests/notification/push-jeton-sessiz-kayip.test.ts` (izole kutu, 9/9 yeşil)

Gerçek yol koşar: tohumun GERÇEK yazıcısı (`seedNotificationTemplates`) · `sendNotification`
(`trade_order_filled`) · `processPushBatch` · `sendPushNotificationBatch`'in **üretim dalı** (ortam yalnız o
çağrının süresince `production`, `finally` geri koyar); yalnız Firebase'in `sendEach`i yakalanır. Hatalar
**elle yazılmaz**: SDK'nın kendi `createFirebaseError`'ı (FCM v1 gövdesinden) ve kendi `validateMessage`ı
üretir. Sunucu mesaj metinleri TEMSİLÎ (FCM'den harfiyen alınmadı); kararı kod verir.

| # | Çivi |
|---|---|
| ⓪ SDK gerçeği | yük hatası ve jeton hatası aynı kod (`messaging/invalid-argument`), aynı öz alanlar, `errorInfo` yalnız code+message; izin listesindeki iki ad SDK'nın ÜRETTİĞİ adlar (UNREGISTERED · yalın NOT_FOUND · InvalidRegistration). SDK ayrım alanı eklerse kırmızı → karar yeniden açılır |
| ① yük hatası | jeton yerinde · ölüm satırı yok · kayıt SENT + kod + mesaj, `providerMsgId` boş · **gerçek kutu ucu** kaydı gösterir · sayaç TAM bir kez `{ templateKey: 'trade_order_filled', kod }`, jeton ve oyuncu kimliği metinde yok, redaksiyon silmiyor · **sonraki bildirim aynı jetona push olarak gider** |
| ① jeton biçimi | mesaj "jeton bozuk" dese de jeton korunur; kayıt + sayaç aynı |
| ① kampanya satırı | `dataJson` hiç olmayan satır partiyi düşürmez (SENT + kod), sayaç `templateKey: null`, jeton yerinde |
| ② kayıtsız | UNREGISTERED ve yalın NOT_FOUND → iki jeton silinir; ölüm satırı jetonun parmak izini (`maskSecret`) taşır, kendisini değil; sonraki bildirim push'suz (cihazsız) doğar, kutuya düşer |
| ③ eski biçim | `InvalidRegistration` → jeton silinir |
| ④ bilinmeyen | dokuz kod tek partide (third-party-auth · mismatched-credential · rate · unavailable · internal · unknown · invalid-payload · gelecekte doğacak bir kod · kodsuz hata) → dokuz jeton yerinde, her kayıt kendi kodunu taşır, sayaç ve ölüm satırı yok |
| ④ parti istisnası | `sendEach` istisna atar → `batch-network-error`, jetonlar yerinde |
| ⑤ karışık parti | başarılı + yük hatası + kayıtsız + bilinmeyen TEK partide → yalnız kayıtsız jeton gider; her kayıt kendi cevabının kodunu taşır; sayaç bir kez |

### 5.2 Mutasyon — `tools/plan/kanit/mutasyon_push_jeton.py`

**SONUÇ: 11/11 mutasyon beklenen yerde kırmızı · hepsi derlendi · beklenmeyen ek kırmızı 0 · KONTROL yeşil ·
SHA geri dönüş AYNI.** M0 (temiz) 9/9 yeşil. Kod: `320570a`. Ham karne:
`tools/plan/kanit/push-jeton-mutasyon-2026-12-03.txt`.

| Mutasyon | Ne bozar | Kırmızı testler |
|---|---|---|
| M1 | `invalid-argument` listeye **geri eklenir** | ① yük · ① jeton biçimi · ① kampanya · ⑤ (4/9) |
| M2 | ölü kod listeden çıkar: `registration-token-not-registered` | ② · ⑤ (2/9) |
| M3 | ölü kod listeden çıkar: `invalid-registration-token` | ③ (1/9) |
| M4 | izin listesi yerine yasak listesi (`invalid-argument` dışındaki her hata siler) | ④ bilinmeyen · ④ parti istisnası · ⑤ (3/9) |
| M5 | sayaç sökülür | ① ×3 · ⑤ (4/9) |
| M6 | sayaç jetonu basar (`jeton: delivery.token` — redaksiyonun göremeyeceği ad) | ① ×3 · ⑤ (4/9) |
| M7 | sayaç yanlış şablon anahtarı (`delivery.title`) | ① ×3 · ⑤ (4/9) |
| M8 | belirsiz kayıt kutudan düşer (`FAILED`) | ① ×3 · ⑤ (4/9) |
| M9 | mesaj metni ayrıştırılır (`/registration token/i`) | ① jeton biçimi (1/9) |
| M10 | şablon anahtarı güvensiz okunur (`(dataJson as any).templateKey`) — null satır partiyi düşürür | ① kampanya (1/9) |
| ESKİ | dosya taban commit'teki hâline döner (`3a9e348` — **bulgunun kendisi**) | ① ×3 · ⑤ (4/9) |
| KONTROL | yalnız yorum değişir | yeşil 9/9 |

Görevin istediği iki mutasyon: **M1** (listeye geri ekleme → kırmızı) ve **M2/M3** (ölü kod çıkınca → kırmızı).
Her mutasyon önce `tsc --noEmit` ile derlendi (Mac, worktree); derlenmeyen mutasyon KÖR sayılırdı — 0 KÖR.
Koşu ana deponun `npm run test:izole -- <nöbet> --rootDir <worktree>` komutuyla (her tur kendi geçici
kutusu, `.env*` kopyalanmadı). Yedek göreli YOL adıyla; her turdan sonra SHA ölçüldü.

### 5.3 Mevcut süitler + tip kontrolü + lint

- **Son kodla (izole kutu, `--runInBand`): 19 süit / 174 test YEŞİL.** `tests/notification` (15, yenisi dahil:
  `push-sablon-anahtari` · `device-revoke` · `push-master-toggle` · pazarlama rızası ×3 · `render-yerel` …) ·
  `tests/workers` (3) · `tests/core/logger-redaction` (KAPI B kaynak taraması yeni `logger.warn`i de okur — sırlı
  interpolasyon yok).
- `processPushBatch`i içe aktaran test yalnız iki tane (`push-sablon-anahtari` · bu nöbet); `src` tarafında
  `workers/push.worker.ts` + `workers/run-worker.ts` çağırır, imza değişmedi.
- **`tsc --noEmit` (Mac, worktree):** taban rc 0 · düzeltmeden sonra rc 0 · `tsconfig.tests.json` (src + tests
  ağacı) **0 hata**. Sunucuda tsc koşulmadı.
- **ESLint** (`push.service.ts`): ana depodakiyle AYNI önceden var olan 1 bulgu (`promises: any[]`; satırı eklenen
  bloklar kadar kaydı), **yeni bulgu 0**.
- `tests/store/` (DOKUNULMAZ #9) koşulmadı: bu dal mağaza koduna dokunmuyor.

---

## 6 · Bedel ve sınır (dürüst hesap)

- **Biçimi gerçekten bozuk bir jeton artık silinmiyor.** FCM v1'de bozuk jeton da `INVALID_ARGUMENT` döner
  (FCM belgesi; ölçülmedi). O jetona giden her push yeniden düşer: boşa bir FCM çağrısı + bir uyarı satırı.
  Oyuncu bir şey kaybetmez — o jeton zaten hiçbir push taşımıyordu; kutu kaydı her durumda yazılıyor. Oyuncu
  yeni jeton kaydettiğinde `createOrRefreshDeviceToken` eskisini zaten kapatıyor (`enabled: false`), yani bozuk
  jeton süresiz push almaz.
- **Ters yönün bedeli daha büyüktü:** sağlam jeton silinince oyuncu push'tan kopar. iOS kodu (salt-okur,
  `inis/gorsel-1`): `AppDelegate.messaging(_:didReceiveRegistrationToken:)` → `NotificationsDevicesViewModel.
  fcmTokenGeldi` → süreç içinde henüz yazılmamışsa `registerCurrentDevice` — Firebase belgesine göre bu geri
  çağrı her açılışta gelir (belgeden, ölçülmedi). Yani silinen jeton büyük olasılıkla oyuncunun **bir sonraki
  açılışında** geri gelir. Ama push'un asıl işi **oyunu açmayan** oyuncuyu geri çağırmak — kayıp tam da o
  oyuncuda kalıcıydı.

---

## 7 · Atlananlar (bilinçli)

- **Canlı ölçüm yok** — görev gereği (canlı okuma bu kola izinli değil). Kaç oyuncunun bu yoldan koptuğu
  bilinmiyor; ölçüm reçetesi §9'da.
- **Bozuk jetonu kesin ayırmak için "deneme gönderimi"** (aynı jetona en küçük yükle `validate_only` isteği:
  o da `INVALID_ARGUMENT` dönerse jeton bozuktur, dönmezse yük) — FCM'in kendisinden gelen bir ayrım olur
  (belgeye dayalı akıl yürütme; denenmedi) ama görev kapsamı "SDK'da alan varsa onu kullan, yoksa koru" idi;
  ek ağ çağrısı + yeni davranış. Aday kalem.
- **Hangi canlı yükün `INVALID_ARGUMENT` üretebileceği denetlenmedi** (gönderim yerlerinin veri anahtarları
  `from` / `message_type` / `google.` / `gcm.` ile çakışıyor mu, en uzun gövde 4 KB sınırına yaklaşıyor mu).
  `src/features` + `src/workers` üzerinde `from:` / `google…:` / `gcm…:` anahtar taraması bildirim verisinde
  eşleşme vermedi (eşleşenler e-posta göndericisi, Prisma ilişkileri, mağaza ürün kimlikleri) — ama bu bir
  yokluk KANITI değil, yalnız kaba bir tarama. Aday kalem.
- **`DURUM.md` / `CEVAPLAR.md`** bu dalda yazılmadı — paralel dallarla çakışmasın diye (kardeş dalların
  emsali, `RAPOR-PUSH-SABLON` §7); iniş turunda şef imleci günceller (DOKUNULMAZ #10 iniş commit'inde).
- Kampanya push'ları `templateKey` taşımadığı için sayaçta `templateKey: null` görünür (push-sablon §7 ile
  aynı kapsam kararı).

---

## 8 · Yan bulgu (dokunulmadı)

- `messaging/unknown-error` dalında SDK ham sunucu gövdesini mesaja ekliyor ve bu metin `errorMessage`
  sütununa yazılıyor (günlüğe değil). FCM hata gövdeleri normalde jeton/yük yankılamaz — ölçülmedi; risk
  düşük, not olarak düşüldü.

---

## 9 · İniş sonrası neye bakılır (şef — salt-okur, canlı okuma Reader onayıyla)

Deploy Reader onayıyla (bu dal deploy ETMEDİ). Telefon görevi YOK — bakılacak her şey sunucuda.

1. **Sayaç:** sunucu günlüğünde `push.invalid_argument` satırları; `templateKey` başına sayı. ⚠ Sıfır değilse
   bu TEK BAŞINA "o şablonun yükü bozuk" demez (şef düzeltmesi 11:30, inceleme bulgusu): bozuk biçimli bir JETON da
   INVALID_ARGUMENT döndürür ve artık silinmediği için o oyuncuya giden HER şablonda satır yazar — günlük satırı
   yalnız {templateKey, kod} taşıdığından "1 jeton × N şablon" ile "1 şablon × N oyuncu" günlükten ayrılamaz.
   Ayrım aşağıdaki SQL'in `count(DISTINCT "userId")` ve `errorMessage` sütunlarıyla yapılır. Jeton artık kaybolmuyor.
2. **Kayıt dağılımı** (salt-okur SQL — canlıya YAZMA yok):

```sql
SELECT "errorCode", count(*) AS adet,
       count(DISTINCT "userId") AS oyuncu,
       count(*) FILTER (WHERE "deviceTokenId" IS NULL) AS jetonu_artik_yok,
       min("createdAt") AS ilk, max("createdAt") AS son
FROM "NotificationDelivery"
WHERE "errorCode" IS NOT NULL AND "createdAt" > now() - interval '30 days'
GROUP BY 1 ORDER BY 2 DESC;
```

   `messaging/invalid-argument` satırlarının `errorMessage` metni kabaca hangisi olduğunu söyler (jeton mu yük
   mü) — karar mekanizması değil, teşhis içindir. Deploy'dan ÖNCE bu kodla düşen bir teslimin jetonu
   silindiği için satırın `deviceTokenId`si artık `NULL`dır (ilişki `onDelete: SetNull`) →
   `errorCode = 'messaging/invalid-argument' AND "deviceTokenId" IS NULL` satırlarındaki farklı `userId` sayısı
   **geçmişte bu yoldan kopmuş oyuncu sayısının kaba tahminidir**. İki yönde de sapar: jeton sonradan başka
   sebeple de gitmiş olabilir (fazla sayar); oyuncunun "hepsini sil" ile sildiği kayıtlar görünmez (eksik sayar).
   Deploy'dan SONRA bu kodlu satırların `deviceTokenId`si dolu kalmalı (jeton sonradan kesin ölü bir kodla
   silinmedikçe).

---

## 10 · Eminim / emin değilim

- **Eminim (kod + nöbet + mutasyon):** `messaging/invalid-argument` artık jetonu silmiyor; kayıt hata kodunu
  taşıyor ve oyuncunun kutusunda kalıyor; olay şablon anahtarı + kodla bir kez sayılıyor, jeton ve kişi verisi
  basılmıyor; kesin ölü iki kod hâlâ siliyor; bilinmeyen her kod jetona dokunmuyor; karar mesaj başına.
- **Eminim (`node_modules` okundu + ölçüldü):** kod adları firebase-admin 13.6.0'ın ürettiği adlar; SDK
  `invalid-argument` için yük/jeton ayrımı taşıyan bir alan vermiyor; istemci doğrulaması ayrılmış anahtar ve
  boyutu denetlemiyor.
- **Emin değilim — yönetimi:** FCM sunucusunun hangi yük hatalarını `INVALID_ARGUMENT` döndürdüğünün tam listesi
  ve bozuk jetonun da bu kodla döndüğü (FCM belgesinden, ölçülmedi); canlıda bu dalın kaç kez tetiklendiği
  (canlı okunmadı) → yönetimi §9 (sayaç + SQL). iOS'un jetonu her açılışta yeniden kaydettiği (iOS kodu okundu;
  geri çağrının her açılışta geldiği Firebase belgesinden) → bu dal bu varsayıma dayanmıyor, yalnız §6'daki
  bedel hesabı dayanıyor.
