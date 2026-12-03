# KOL S-pozisyon — Pozisyon anında açılır (TH-4 b · sunucu yarısı)

> **Tarih:** 2026-12-03 · **Taban:** `main` @ `989569a` (canlıdaki kod) · **Dal:** `fix/pozisyon-acilis-cevabi`
> (push YOK · deploy YOK · merge YOK)
> **Worktree:** `/Users/ustareader/Documents/CryptoH1/CryptoHighwayServer/.claude/worktrees/pozisyon-cevap`
> **Kaynak:** iOS `Doctrine/YARATICILIK-ZEVK-KARNESI.md` › TH-4 (b) + Tur 1 Kol A dosya listesindeki
> "sunucu deployment.controller".
> **Ölçüt:** sunucu `CLAUDE.md` güvenlik çiti · `HUKUM-DEFTERI.md` DOKUNULMAZLAR · iOS
> `TASARIM-YONU-1.3.1.md` §2.9 (para tam rakam: sunucu HAM değeri olduğu gibi döner, biçim iOS'ta —
> bu kol hiçbir sayıyı yuvarlamaz, kısaltmaz, yeni sayı üretmez).
>
> **MONEY IN bağı:** Pro'da LONG/SHORT'a basınca yeni satırın "sunucunun ilk cevabıyla" inmesi TH-4 + GB-3'ün
> (karne puanı 21,8 + 16) ön koşulu → ticaret anının hissi → **Bağ → Tekrar** terimi. Bu sunucu yarısı tek
> başına gelir üretmez (oyuncu farkı ancak iOS yarısı inince görür); iOS'un ikinci liste çekimini beklememesi
> için gereken TEK sunucu adımıdır.

---

## 1 · Oyuncu dilinde

Bugün "LONG"a basınca sunucu "emrin doldu" diyordu ama açılan pozisyonun kartını söylemiyordu; telefon kartı
görmek için listeyi bir kez DAHA istemek zorundaydı (sunucudan ikinci paketi beklemek gibi — bir tur gecikme).
Artık sunucu, emri doldurduğu AN açılan pozisyonun kartını aynı cevabın içine koyuyor — liste ekranının
göstereceği kartın **birebir aynısı**. Telefon onu beklemeden listenin tepesine indirebilir. Emir dolmadıysa
(LIMIT, fiyat bekleniyor) kart yok; telefon bugünkü gibi davranır. Paraya, teminata, eski alanlara dokunulmadı.

---

## 2 · Ne yapıldı (commit commit)

| Commit | Ne | Dosyalar |
|---|---|---|
| `e0a62e6` refactor | `/active-intel` satırının tel şekli (`sanitizeMission` + `sanitizeMissions`) controller'ın içinden kendi modülüne **harfiyen** taşındı — gövde birebir (diff ile doğrulandı, tek fark `export`). Sebep: üçüncü bir çıkış (açılış cevabı) AYNI satırı basacak; kopya şekillendirici yerine tek kaynak (emsal `sanitize-side.ts`). | `activeMission/activeMission.sanitize.ts` (yeni) · `activeMission/activeMission.controller.ts` · `mission/mission.controller.ts` (yalnız bir yorumdaki dosya adı) |
| `0a8cb7a` feat | `POST /processing-queue` cevabına **`data.position`** ek alanı. Satır listenin KENDİ hattından geçer: DB (`getPositions`'ın varsayılan görünürlüğü: kendi · OPEN · sinyal değil) → `getActiveMissionsWithPnl` (listenin canlı PnL katmanı) → `sanitizeMission`. Pozisyon yoksa alan HİÇ yazılmaz; okuma düşerse emir yine 201. | `deployment/acilan-pozisyon.ts` (yeni) · `deployment/deployment.controller.ts` |
| `71adb3d` test | Nöbet (10 test) + mutasyon sınavı 10/10 kırmızı, kontrol yeşil. | `tests/leverage/acilis-cevabi-pozisyon.test.ts` (yeni) |
| `06e60ec` test | Mutasyon koşucusu + ham çıktı depoya (kanıt imha olmasın); nöbet başlığına kanıt yolu (yalnız yorum). | `tools/plan/kanit/mutasyon_pozisyon_acilis.py` · `tools/plan/kanit/pozisyon-acilis-mutasyon-2026-12-03.txt` |
| `4d1fa45` docs | Bu rapor (ilk hâli). | `Doctrine/rapor-pozisyon-acilis-cevabi-2026-12-03.md` |
| `bb312a9` · `ff5d374` · `b3d8155` · `3ba2ca3` · rapor | **ONARIM S-pozisyon** — şüpheci incelemenin üç bulgusu (P6 · P4b · yanlış fiyat iddiası + P7) ve karne 16/16. Ayrıntı: dipteki **ONARIM** bölümü. | test · koşucu · `acilan-pozisyon.ts` (yalnız yorum) · bu rapor |

**Bulunan yollar (kod okunarak):** iOS LongShortSheet → `OrderViewModel.createOrder` →
`OrderService.createOrder` → `POST /processing-queue` → sunucu `app.ts` › `deploymentRouter` →
`leverage/deployment/deployment.controller.ts › createOrderHandler` → `deployment.service.ts › createOrder`
(MARKET: dolum fiyatı `getQuotedPrice`, emir `FILLED`, pozisyon AYNI transaction'da `createPosition`;
LIMIT: emir `PENDING`, pozisyon worker'da sonra). Liste: iOS `PositionsService.getPositions` →
`GET /active-intel` → `activeMission.controller.ts › getPositionsHandler` → `getPositions` (+ canlı PnL) →
`sanitizeMissions`. (`marketplace/deployment` eşya pazarıdır — dokunulmadı.)

---

## 3 · iOS SÖZLEŞMESİ

### 3.1 Uç · alan · şekil

- **Uç:** `POST /processing-queue` (iOS `OrderService.createOrder`). Cevap: `201 { "data": { …emrin alanları…, "position"?: { … } } }`.
- **Alan adı:** **`data.position`** — `data`nın İÇİNDE, emrin alanlarının yanında (ayrı zarf değil; emrin
  alanları `data.*`'da aynen kalır). 1.3.1 adayının `CreateOrderResponse.Govde` çözücüsü bu yeri zaten
  okuyor (`pozisyonVar = data.position var ve null değil`).
- **Şekil:** `GET /active-intel` cevabındaki `data[]` öğesinin **AYNISI** — aynı fonksiyon (`sanitizeMission`)
  ve aynı canlı PnL katmanı. iOS mevcut **`Position`** struct'ıyla çözer; yeni model gerekmez (zorunlu
  alanların hepsi — `id · userId · symbol · side · fee · entryPrice · sizeUsd · marginUsd · pnlUsd · status ·
  openedAt · mode · source · actioned` — örnekte dolu).

### 3.2 Ne zaman gelir

| Durum | `data.status` | `data.position` |
|---|---|---|
| **MARKET emri** (normal yol) | `FILLED` | **VAR** |
| LIMIT emri | `PENDING` | **YOK** — anahtar hiç yok (`null` değil). Dolum worker'da sonra; mevcut `BekleyenLimitler` yolu aynen çalışır. Sunucu DB'ye hiç gitmez. |
| MARKET, ama pozisyon cevap anında artık açık değil (arada likidasyon / toplu kapanış) | `FILLED` | **YOK** |
| MARKET, ama pozisyon satırının **veritabanı** okuması düştü (ya da sonrasında beklenmedik bir hata) | `FILLED` | **YOK** — emir yine 201 başarılı; sunucu `createOrder.position_echo_failed` loglar |
| MARKET, ama canlı **fiyat** cevap anında okunamadı (hata ya da `FALLBACK` yer tutucusu) | `FILLED` | **VAR** — `pnlUsd` veritabanındaki son değer (açılışta `"0"`); aynı anda çekilen liste de aynı satırı basar |
| Bu dal canlıya çıkmadan önceki sunucu | — | **YOK** |

> ⚠ **DÜZELTME (onarım S-pozisyon, 2026-12-03):** bu tablonun ilk hâli "pozisyon okuması düştü (DB / fiyat
> künyesi) → YOK" diyordu. **Fiyat kısmı YANLIŞTI.** `measuredPriceMap` fiyat hatasını ve `FALLBACK` yer
> tutucusunu kendi içinde yutar (sembol haritaya girmez), `getActiveMissionsWithPnl` satırı olduğu gibi döndürür:
> alan GELİR, `pnlUsd` veritabanındaki değerdir. Şüpheci inceleme ölçtü; nöbet **P7** iki yolu da (fırlatma +
> yer tutucu) çiviler. Alanı düşüren tek gerçek okuma satırın veritabanı okumasıdır (nöbet **P4b**).

### 3.3 iOS ne yapmalı (öneri — iOS kolunun kararı)

1. `data.position` varsa `Position` olarak çöz; **çözüm hatası yutulmalı** (alan yokmuş gibi davran —
   başarılı bir emri çözüm hatasıyla "başarısız" göstermek yalan olurdu; `OrderService.swift`'in kendi kuralı).
2. Listeye **`id` ile upsert** et, tepeye (liste zaten `openedAt` azalan sıralı). Hemen ardından gelen
   `positionsDirty` → yeniden çekim AYNI satırı getirecek: **çift satır olmamalı**.
3. `side` DONUK tel kelimesidir (ATTACK → "LONG"); yön **`direction`**dan okunur — listedeki satırlarla aynı
   kural (`SideFormatter`).
4. `pnlUsd` cevap anındaki ödenecek PnL'dir (dolumdan milisaniyeler sonra ≈ 0); canlı sayım iOS'un tik
   hattında zaten var. Fiyat o an okunamadıysa veritabanındaki son değerdir (açılışta `"0"`) — listedeki
   satırla aynı kural.
5. Alan yoksa: bugünkü yol (`repository.invalidateOnMutation()` + `positionsDirty` → liste) aynen.

Not: 1.3.1 adayında MARKET emri `status: "FILLED"` yüzünden ZATEN `.doldu` sayılıyor; alan gelince
`pozisyonVar` da true olur → **o build'in davranışı değişmez**. Yeni davranış iOS yarısı satırı çözüp
eklediğinde başlar. 1.3 (mağazadaki) `data`yı `AnyCodable` okur — ek alandan etkilenmez.

### 3.4 Şekil örneği (GERÇEK çıktı — `test:izole`, aynı controller'lar, tel = JSON gidiş-dönüş)

⚠ Örnekte fiyat dolumdan SONRA test tarafından 100 → 110 oynatıldı (canlı PnL katmanının gerçekten
koştuğunu kanıtlamak için) — bu yüzden `pnlUsd` / `craftedP1x` "100". Canlıda açılış anında ≈ 0 olur.
Kimlikler test fikstürüdür.

**MARKET (Long = `REINFORCE`, klavye +9 ⇒ 10x, teminat 100):**

```json
{
  "data": {
    "id": "bc1a2f8c-7519-48fe-a7cb-6ffeb96048d9",
    "userId": "acp001ornek",
    "symbol": "BTCUSD",
    "side": "SHORT",
    "type": "MARKET",
    "status": "FILLED",
    "baseEnergy": "100",
    "energyP1x": "1000",
    "fee": 0,
    "createdAt": "2026-12-03T04:30:52.901Z",
    "triggeredAt": "2026-12-03T04:30:52.900Z",
    "canceledAt": null,
    "mode": "MARKET",
    "source": "MARKETPLACE",
    "direction": "LONG",
    "position": {
      "id": "29c1cb6d-a5ee-4456-9877-a655749f4000",
      "orderId": "bc1a2f8c-7519-48fe-a7cb-6ffeb96048d9",
      "missionSessionId": null,
      "userId": "acp001ornek",
      "symbol": "BTCUSD",
      "side": "SHORT",
      "keyboardLevel": 9,
      "fee": 0,
      "energyP1x": "1000",
      "baseEnergy": "100",
      "craftedP1x": "100",
      "status": "OPEN",
      "settledP1x": "0",
      "closePrice": null,
      "closeReason": null,
      "openedAt": "2026-12-03T04:30:52.910Z",
      "closedAt": null,
      "mode": "MARKET",
      "source": "MARKETPLACE",
      "missionLocked": false,
      "actioned": false,
      "direction": "LONG",
      "entryPrice": "100",
      "marginUsd": "100",
      "sizeUsd": "1000",
      "pnlUsd": "100",
      "leverage": 10,
      "signalLocked": false,
      "takeProfitPrice": null,
      "stopLossPrice": null,
      "tpSlBand": {
        "direction": "LONG",
        "entryPrice": "100.000000",
        "liquidationPrice": "90.000000",
        "stopLossMin": "90.000001",
        "stopLossMax": "99.999999",
        "stopLossAvailable": true,
        "stopLossRoomPct": 10,
        "takeProfitMin": "100.000001",
        "takeProfitMax": null,
        "fillIsTickPrice": true
      },
      "liquidationPrice": "90.000000"
    }
  }
}
```

**LIMIT (bekliyor) — cevap bugünküyle birebir, `position` anahtarı yok:**

```json
{
  "data": {
    "id": "a80fc505-a0eb-4ee1-855d-22a78401e1fc",
    "userId": "acp001ornek",
    "symbol": "BTCUSD",
    "side": "LONG",
    "type": "LIMIT",
    "status": "PENDING",
    "baseEnergy": "100",
    "energyP1x": "1000",
    "fee": 0,
    "createdAt": "2026-12-03T04:30:52.927Z",
    "triggeredAt": null,
    "canceledAt": null,
    "mode": "MARKET",
    "source": "MARKETPLACE",
    "direction": "SHORT"
  }
}
```

---

## 4 · Kanıt

| Kapı | Sonuç |
|---|---|
| Tip | `npx tsc --noEmit` (tsconfig.json) **rc=0** · `tsc -p tsconfig.tests.json` **0 hata** · eslint dokunulan 4 kaynakta temiz |
| Yeni nöbet | `tests/leverage/acilis-cevabi-pozisyon.test.ts` — **14 test, M0 14/14 yeşil** (onarımla 10 → 14: P4b · P6 · P7 ×2) (`npm run test:izole -- tests/leverage/acilis-cevabi-pozisyon.test.ts --rootDir <worktree>`) |
| Mutasyon | `tools/plan/kanit/mutasyon_pozisyon_acilis.py` — **16/16 mutasyon beklenen testlerde kırmızı, kontrol yeşil, SHA geri dönüş aynı**; her koşu total=14 (derlendi). Tablo aşağıda. (İlk karne 10/10 — git'te `06e60ec`.) |
| Regresyon (hedefli) | `tests/side` + `tests/leverage` + `tests/tpsl` → ilk hâl **25/25 süit · 347/347 test**; onarım sonrası **25/25 süit · 351/351 test** (iki koşu). Üçüncü bir koşuda `side/side.dictionary` süit düzeyinde BİR kez düştü (0 test kırmızısı, 322/322 geçen; ayrıntı yakalanmadı) — tek başına 29/29 yeşil, iki tekrar koşuda yeşil. Saf birim süiti, DB kancası yok, import ettiği hiçbir dosya bu dalda değişmedi ⇒ bu dala atfedilmez; dağılım: 1/3. |
| Regresyon (tam süit) | **497 süit, bu dala atfedilen kırmızı: 0.** İki parti (tek süreç 389. süitte 4 GB yığın sınırına çarptı — OOM, ortam; kalan 108 ayrı koştu). **491** ilk koşuda yeşil · **2** tek başına tekrarda yeşil (`tme/tme.route`: yük altında TRUNCATE kilit bütçesi; `refund/iade-yaris-ve-retry`: eşzamanlı `prisma generate` anında `.prisma/client` ENOENT) · **4** ortam kırmızısı — AYNI 4'ü bu dalın hiçbir değişikliğini taşımayan taban dışa aktarımında (`git archive 989569a`, aynı çağrı) da kırmızı: `store-provider/apple-iki-ortam` · `store-provider/apple-jws-butunlugu` · `app/apple-hazirlik` (worktree'de `secrets/` yok — gitignore'da, KOPYALANMAZ; `apple.jws-verifier` kök sertifikayı oradan okur) ve `tme/mock-kapsami` (`process.cwd()` = ana depo ≠ `--rootDir` ⇒ nöbet kendi ana-depo kopyasını fabrika sanıyor). Ana depoda (cwd = rootDir) bu 4'ü yeşil. |

⚠ **Kapsam itirafı:** `process.cwd()` ile kök bulan 18 kaynak-tarama nöbeti bu çağrı biçiminde (cwd = ana
depo, `--rootDir` = worktree) ANA ağacı tarar — dalın yeni dosyalarını görmez. Dalın dosyalarına değebilecek
olanlar ayrıca statik doğrulandı: tme mock kapsamı (yeni süitin `tme.service` fabrikası üretimin 4
çalışma-zamanı sembolünün hepsini taşıyor; eksik yalnız `RollBatchResult` = tip), kaynak kodlaması (yeni
dosyalar UTF-8, yeni `HttpError` mesajı yok). Ötekiler (purchase · reward · jobs · hunt · user · lfa ·
inventory · ops · scripts · health) bu dalın dokunmadığı alanlara bakıyor. Birleşik ağaçta kesin hüküm
şefin iniş hattındadır.

**Nöbetin iddiaları:**
- **P1** MARKET dolunca `data.position` ≡ o an `/active-intel`'in döndürdüğü satır (Long + Short). Fiyat
  dolumdan SONRA 100→110 oynatılır (yayın anında, senkron — zamanlamaya bırakılmaz): canlı PnL katmanı
  atlanırsa `pnlUsd` "0" kalır ve kırmızı yanar. Vakum: kimlik, `orderId`, `entryPrice`, `leverage`,
  `direction`, `pnlUsd`, bant dolu; iç kolonlar telde yok.
- **P2** Emrin alanları DEĞİŞMEZ: `data` − `position` ≡ `/processing-queue` listesindeki aynı emir
  (`sanitizeDeployment`); tek yeni anahtar `position`; emrin kimliği pozisyonunkiyle ezilmedi.
- **P3** LIMIT (PENDING): `position` anahtarı HİÇ yok (null da değil); cevap eskisiyle birebir; pozisyon açılmadı.
- **P4** Okumadan SONRAKİ katman beklenmedik biçimde fırlatırsa (canlı PnL katmanı patlatılır) emir YİNE 201;
  alan yok; emir alanları aynı; pozisyon DB'de açık. Vakum: düşüş gerçekten açılış cevabının yolunda tetiklendi
  (1 çağrı). ⚠ İlk hâli bunu "fiyat künyesi okunamadı" diye taklit ediyordu — fiyat hataları bu katmandan
  ÇIKMAZ (P7); mesaj onarımda dürüstleşti.
- **P4b** (onarım) Satırın VERİTABANI okuması (`findFirst`) reddedilirse emir YİNE 201; alan yok; emir alanları
  liste satırıyla aynı; pozisyon açık. try/catch'in üretimde fiilen koruduğu okuma budur. Vakum: reddedilen okuma
  tam olarak BU emrin okuması (`where.orderId` = `data.id`, 1 çağrı).
- **P5** `acilanPozisyonSatiri` yalnız listede GÖRÜNECEK satırı döner: OPEN+kendi+MARKETPLACE ⇒ liste satırının
  aynısı; kapanmış · başkasının · sinyal satırı ⇒ yok; PENDING emirde DB'ye HİÇ gidilmez (vakum: aynı casus
  FILLED'de 1 okuma sayıyor).
- **P6** (onarım) Aynı oyuncu iki MARKET emri açar (kademeli giriş meşru): ikinci cevapta `position.orderId` =
  `data.id`, `position.id` ilkinden farklı, liste satırıyla birebir. **Sıradan bağımsız sonda:** iki emir
  `acilanPozisyonSatiri`'na ayrı ayrı sorulur — süzgeçsiz sorgu ikisine AYNI satırı verir, biri mutlaka yanlış.
- **P7** (onarım) Fiyat cevap anında okunamazsa — fırlatır ya da `FALLBACK` yer tutucu (BTC 50.000) — alan YİNE
  gelir: `pnlUsd` veritabanındaki değer (`"0"`), `entryPrice` dolum fiyatı, bant dolu, liste satırıyla birebir.
  Vakum: dolum ölçülmüş fiyattan oldu VE cevabın PnL katmanı fiyatı karanlıkta gerçekten okumaya çalıştı.

**Mutasyon tablosu** (ham çıktı: `tools/plan/kanit/pozisyon-acilis-mutasyon-2026-12-03.txt`):

| # | Mutasyon | Kırmızı yanan testler (karnedeki ✕ satırları) |
|---|---|---|
| M1 | temizleyici atlanır (ham satır döner) | P1 Long · P1 Short · P5 görünür · P6 · P7 ×2 |
| M2 | canlı PnL katmanı atlanır | P1 Long · P1 Short · P4 · P7 ×2 (vakum) |
| M3 | controller pozisyonu eklemez | P1 Long · P1 Short · P2 · P6 · P7 ×2 |
| M4 | alan yokken `null` yazılır | P3 · P4 · P4b |
| M5 | pozisyon emrin alanlarını ezer | P1 Long · P2 · P6 · P7 ×2 |
| M6 | OPEN filtresi sökülür | P5 kapanmış |
| M7 | sahiplik filtresi sökülür | P5 başkasının |
| M8 | FILLED kapısı sökülür | P5 PENDING |
| M9 | sessiz düşüş yerine fırlatır | P4 · P4b |
| M10 | sinyal (MISSION) filtresi sökülür | P5 sinyal |
| M11 | (onarım) `orderId` süzgeci sökülür | P6 · P4b (vakumu `where.orderId`'yi denetler) |
| M12 | (onarım) `orderId` yerine "en yeni açık pozisyon" | P6 — **yalnız sıradan bağımsız sonda** (ikinci cevap doğru görünür; ölçüldü: düşen iddia ilk emrin sondası `satirIlk?.id`) · P4b |
| M13 | (onarım) satır okuması try'ın dışına | **yalnız P4b** (P4 görmez) |
| M14 | (onarım) PnL katmanı fiyat hatasını yutmaz | P7 fırlatır |
| M15 | (onarım) fiyat yoksa alan atlanır — eski YANLIŞ iddianın kodu | P7 fırlatır · P7 FALLBACK |
| M16 | (onarım) `FALLBACK` yer tutucusu fiyat sayılır | P7 FALLBACK (pnlUsd sahte kâr) |
| KONTROL | yalnız yorum | — (14/14 yeşil) |

---

## 5 · Dokunulmayanlar (güvenlik çiti)

- **Para/teminat yolu DEĞİŞMEDİ:** `deployment.service.ts` ve `activeMission.service.ts` bu dalda HİÇ
  değişmedi (onarımda koşucu `activeMission.service.ts`'i M14/M16 için yalnız GEÇİCİ bozar ve geri yazar —
  SHA karşılaştırılır, dosya dalda aynı kalır). Eklenen tek şey bir OKUMA: tek satır (`orderId` şemada `@@unique`) + bir fiyat künyesi (Redis
  GET — dolum yolu aynı anahtarı milisaniyeler önce zaten okuyor).
- **Eski alanlar aynı** (P2 kanıtı). Ek alan yalnız `data.position`.
- **Yeni oyuncu metni YOK** (yalnız log anahtarı `createOrder.position_echo_failed`).
- LFA mekaniği, para etiği, mühürler, DOKUNULMAZLAR: dokunulmadı.
- **Canlı veri:** okunmadı, yazılmadı (kol salt-okur izin vermedi, gerek de yoktu). Push / deploy / merge yok.
  `.env*` kopyalanmadı, `DATABASE_URL` basılmadı; testler yalnız `npm run test:izole` ile koştu.
- Ana depoya dosya yazılmadı (yalnız sanctioned `test:izole` komutunun kendi `reports/` çıktısı — gitignore'da).

---

## 6 · Emin olduklarım / emin olmadıklarım

**Eminim (mekanizma, test + kod okuması):** açılış cevabındaki satır `/active-intel`'in aynı fonksiyonlarından
geçer ve aynı anda çekilen liste satırına JSON düzeyinde eşittir (P1, P5); dolmamış emirde alan yoktur (P3);
emrin alanları değişmez (P2); okuma düşerse emir başarılı kalır (P4, P4b); satır BU emrin satırıdır, oyuncunun
başka açık pozisyonu olsa da (P6); fiyat okunamazsa alan yine gelir, `pnlUsd` veritabanı değeridir (P7).

**Emin değilim (yönetimiyle):**
1. **Gecikme maliyeti** — cevap yoluna bir indeksli satır okuması + bir Redis GET eklendi. Canlıda ölçmedim.
   Yönetim: deploy sonrası `POST /processing-queue` süre logu; artış anlamlıysa canlı PnL katmanı kaldırılabilir
   ama o zaman `pnlUsd` listeden ayrışır (M2 bunu yakalar — bilinçli karar gerekir).
2. **2.0 referansı** — 2.0 SK terminalinde açılış cevabı doğrudan pozisyonun kendisi
   (`POST /sk/terminal/positions → 201 PositionDTO`, istemci `upsertPosition`); 2.0 sunucusunun
   `/processing-queue` cevabı ise bugünkü gibi YALNIZ emri taşıyor (ölçüldü: 2.0 `createOrderHandler` →
   `sanitizeDeployment(result)`). Bu tasarım SK davranışını `/processing-queue` sözleşmesini kırmadan taşır
   (ek alan); "2.0 böyle" cümlesi SK terminali için doğru, `/processing-queue` için değil.
3. **Sinyal UYGULA yolu** (`POST /intel` executeSignal) — karne "sinyal uygulanınca yeni/çevrilen satırlar da
   aynı inişle gelir" diyor. O uç bu kolun kapsamında değil, dokunulmadı → BACKLOG önerisi (sinyal
   pozisyonları ayrı listede, `ÇIKIŞ SINIRI 3/7` temizleyicisiyle).

---

## 7 · Yapılmayanlar (sebep)

- **iOS yarısı** (TH-4 a + `data.position`ı çözüp upsert): iOS kolunun işi (Kol A); iOS deposu bu kol için
  salt-okur.
- **Canlı salt-okur ölçüm:** kol izin vermedi, gerekmedi.
- **`DURUM.md` imleci:** paralel kollar aynı dosyada çakışmasın diye şefin inişine bırakıldı (12-03 kollarının
  emsali: kollar yalnız `docs(<kol>): rapor` yazıyor).

---

## 8 · Şef için iniş notu

- **Bağımsız deploy edilebilir:** ek alan, migration yok, bayrak yok, env yok. Eski iOS etkilenmez.
- **Çakışma:** paralel `fix/bildirim-ham-deger-clash-ad` worktree'si (commit'lenmemiş) `activeMission.service.ts`
  · `deployment.service.ts` · `deployment.worker.ts` · leaderboard dosyalarını değiştiriyor. Bu dal bunların
  HİÇBİRİNE dokunmuyor → dosya kesişimi YOK. Bu dalın dosyaları: `activeMission.controller.ts` ·
  `activeMission.sanitize.ts` (yeni) · `deployment.controller.ts` · `acilan-pozisyon.ts` (yeni) ·
  `mission.controller.ts` (1 yorum satırı) · test (yeni) · kanıt koşucusu (yeni) · bu rapor (yeni).
- **Doğrulama:** `cd /Users/ustareader/Documents/CryptoH1/CryptoHighwayServer && npm run test:izole --
  tests/leverage/acilis-cevabi-pozisyon.test.ts --rootDir <worktree>` · mutasyon: `python3
  tools/plan/kanit/mutasyon_pozisyon_acilis.py` (worktree'den; ana deponun `test-izole.sh`'ını kendisi bulur).
- **Reader'dan beklenen:** bu kol için hiçbir şey (yeni metin yok, hesap işi yok). Canlıya çıkış şefin onaylı
  deploy yolunda.

---

## ONARIM S-pozisyon (2026-12-03) — şüpheci incelemenin üç bulgusu

**Taban:** `main` @ `989569a` — `git rebase main` "up to date" (taban ilerlememiş, çakışma yok). Dal aynı:
`fix/pozisyon-acilis-cevabi`. Push / merge / deploy / canlı veri YOK. `DURUM.md`'ye dokunulmadı (şef notu).
Testler yalnız `npm run test:izole` (ana deponun betiği + `--rootDir <worktree>`); `.env*` kopyalanmadı,
`DATABASE_URL` basılmadı.

**Commit'ler:** `bb312a9` (P6) · `ff5d374` (P4b) · `b3d8155` (yanlış iddia + P7) · `3ba2ca3` (karne 16/16) · bu rapor.

**Üretim kodunun davranışı DEĞİŞMEDİ.** Üç bulgunun üçü de nöbet ya da iddia eksiğiydi; kaynakta tek değişiklik
`acilan-pozisyon.ts`'in başlık yorumu (NE ZAMAN DÖNMEZ düzeltildi · FİYAT OKUNAMAZSA ALAN YİNE GELİR · try/catch'in
neyi koruduğu · HANGİ SATIR).

### 1 · Ana kuralı hiçbir test ısırmıyordu — inceleme "orta" (şef notu: ZORUNLU)

**Kusur:** kural "`data.position` = BU emrin açtığı satır" (`findFirst` where `orderId: order.id`). Her fikstür
oyuncusunun tek pozisyonu vardı; P1'in `position.orderId === data.id` satırı her durumda geçiyordu. İnceleme
`orderId` satırını sildi: süit **10/10 YEŞİL** kaldı. Elle ticarette aynı anda birden çok açık pozisyon meşru
(kademeli giriş — `tests/mission/tek-acik-pozisyon.test.ts`). Süzgeç bir gün giderse ikinci emrin cevabı ESKİ
satırı taşır; iOS onu `id` ile listeye işlerken yeni satır görünmez — sessiz başarı taklidi (KOF).

**Yapılan (`bb312a9`):**
- **P6:** aynı oyuncu iki MARKET emri açar; vakum: oyuncunun gerçekten 2 açık pozisyonu var. İkinci cevapta
  `position.orderId` = `data.id`, `position.id` ilkinden farklı, o anki listenin aynı kimlikli satırıyla birebir.
- **Sıradan bağımsız sonda** (P6'nın içinde): inceleme mutasyonu "eski satırın orderId'si geldi" diye yakaladı —
  ama bu, veritabanının süzgeçsiz sorguya satırları HANGİ sırayla verdiğine bağlı. Yeni satırı önce verseydi
  mutasyon yeşil kalırdı ([[feedback_koruma_zamanlamaya_birakilmaz]] — koruma sıraya da bırakılmaz). Sonda her iki
  emri `acilanPozisyonSatiri`'na ayrı ayrı sorar: süzgeçsiz sorgu ikisine AYNI satırı verir ⇒ biri mutlaka yanlış.
- Koşucu: çoklu düzenlemeli mutasyon + `--yalniz`; **M11** (`orderId` süzgeci sökülür) · **M12** (`orderId` yerine
  "en yeni açık pozisyon" — `orderBy: openedAt desc`; makul görünen ama yanlış uygulama).

**Ölçüm:** M11 → P6 kırmızı. M12 → P6 kırmızı; elle tekrar koşuda düşen iddia **ilk emrin sondası**
(`expect(satirIlk?.id)…`) — uçtan uca kısım YEŞİL kaldı. Yani sonda olmasa M12 geçerdi; ikinci mutasyon sondanın neden
gerektiğinin kanıtı.

### 2 · Raporda ve yorumda yanlış iddia — inceleme "düşük" (ağırlık 2: İDDİA DOĞRULUĞU)

**Kusur:** §3.2 tablosu ve `acilan-pozisyon.ts` başlık yorumu "pozisyon okuması düştü (DB / fiyat künyesi) →
`data.position` YOK" diyordu. Fiyat kısmı yanlış: `measuredPriceMap` fiyat hatasını ve `FALLBACK`'i kendi içinde
yutar (sembol haritaya girmez), `getActiveMissionsWithPnl` satırı olduğu gibi döndürür ⇒ alan GELİR, `pnlUsd`
veritabanındaki değerdir (`"0"`). Davranış listeyle tutarlı (oyuncuya zararı yok); yanlış olan iOS sözleşmesinin
satırı ve yorumdu. P4'ün taklit ettiği "fiyat künyesi okunamadı" reddi de üretimde o katmandan gelemez.

**Neden kapattım (ucuz ve sözleşme):** iOS kolu §3.2'ye bakarak karar verecek; yanlış bir satır sözleşmede kalamaz.

**Yapılan (`b3d8155`):**
- Yorum: NE ZAMAN DÖNMEZ → "satırın VERİTABANI okuması düştü (ya da sonrasında beklenmedik bir hata)"; yeni bölüm
  "FİYAT OKUNAMAZSA ALAN YİNE GELİR"; ilk hâlin yanlış olduğu yazılı.
- Rapor §3.2: satır ikiye ayrıldı (veritabanı okuması → YOK · fiyat → VAR, `pnlUsd` veritabanı değeri) + DÜZELTME
  notu; §3.3 madde 4'e aynı kural.
- P4: mesaj "PnL katmanında beklenmedik hata", yorum fiyat hatalarının oradan çıkmadığını söylüyor.
- **P7** (iki yol, `it.each`): fiyat dolumdan SONRA — yayın anında, senkron — kararır: (a) fiyat okuması fırlatır,
  (b) `FALLBACK` yer tutucu (BTC 50.000). İkisinde de 201, `position` VAR, `pnlUsd` `"0"`, `entryPrice` `"100"`,
  bant dolu, liste satırıyla birebir. Vakum: dolum ölçülmüş fiyattan oldu VE cevabın PnL katmanı fiyatı karanlıkta
  gerçekten okumaya çalıştı.
- Koşucu: `activeMission.service.ts` kapsama girdi (yalnız geçici bozar + geri yazar, SHA denetlenir);
  **M14** fiyat hatası yutulmaz · **M15** fiyat yoksa alan atlanır (eski yanlış iddianın KODU) · **M16** `FALLBACK`
  fiyat sayılır (yanıtta sahte kâr). M2'nin beklenenine P7 ×2 eklendi (vakum, ölçüldü).

### 3 · Asıl düşüş yolu çivili değildi — inceleme "düşük"

**Kusur:** üretimde try/catch'in fiilen koruduğu tek şey satır okuması (`prisma.activeMission.findFirst`); fiyat
hataları zaten içeride yutuluyor. P4 yalnız `getActiveMissionsWithPnl`'i patlatıyordu. `findFirst` try'ın dışına
taşınsa para hareketi commit edilmişken cevap 500 olur ve süit yeşil kalırdı.

**Yapılan (`ff5d374`):** **P4b** — `jest.spyOn(prisma.activeMission, 'findFirst').mockRejectedValueOnce(…)` ⇒ 201,
`position` anahtarı yok, emir alanları liste satırıyla aynı, pozisyon DB'de AÇIK. Vakum: reddedilen okuma tam olarak
BU emrin okuması (`where.orderId` = `data.id`, 1 çağrı). Koşucu: **M13** (okuma try'ın dışına); M4 ve M9'un
beklenenine P4b eklendi.

**Ölçüm:** M13 → YALNIZ P4b kırmızı, P4 yeşil kaldı ⇒ P4b olmadan bu yol çıplaktı. (Yan bulgu: M11/M12 de P4b'yi
kırıyor — vakumu `where.orderId`'yi denetlediği için.)

### Doğrulama (son kod)

| Kapı | Sonuç |
|---|---|
| Nöbet M0 | **14/14 yeşil** (`test:izole`) |
| Mutasyon karnesi | **16/16 beklenen yerde kırmızı · KONTROL yeşil · SHA geri dönüş aynı**, her koşu total=14 — `tools/plan/kanit/pozisyon-acilis-mutasyon-2026-12-03.txt` |
| Tip | `npx tsc --noEmit -p tsconfig.json` rc=0 · `tsc --noEmit -p tsconfig.tests.json` 0 hata |
| Lint | `acilan-pozisyon.ts` eslint temiz (test dosyaları eslint yapılandırmasında yok sayılıyor) |
| Hedefli regresyon | `tests/side` + `tests/leverage` + `tests/tpsl` → **25/25 · 351/351** (iki koşu); bir koşuda `side/side.dictionary` süit düzeyinde düştü (yukarıda §4) |
| Tam süit | yeniden koşulmadı — onarım üretim kodunda yalnız YORUM değiştirdi; §4'teki tam süit hükmü kaynak davranışı için geçerli, yeni testler hedefli partide koştu |

### Yaratıcılık × Zevk · MONEY IN bağı

P6'nın koruduğu an, ticaret heyecanının tam kalbi: kademeli giren oyuncu ikinci kez LONG'a basar ve kartın anında
düşmesini bekler. Yanlış satır gelseydi kart görünmezdi — "bastım, bir şey olmadı" — Zevk ekseninin (her hamleye
geri bildirim) tam tersi ve sessiz. Bu onarım tek başına gelir üretmez (sunucu yarısı; oyuncu farkı iOS yarısı inince
görür): **koruma harcamasıdır** — TH-4'ün Bağ → Tekrar terimine giden yolda sessiz bir kopmayı önceden kapatır.

### Emin olduklarım / olmadıklarım

**Eminim (ölçüm):** M12'yi yalnız sonda yakalıyor (elle koşu, düşen iddia `satirIlk?.id`); satır okuması yolunu yalnız P4b koruyor
(M13); fiyat okunamayınca alan geliyor ve `pnlUsd` veritabanı değeri (P7 iki yol; M14/M15/M16 üç ayrı bozulmayı
yakalıyor).

**Emin değilim (yönetimiyle):** `side/side.dictionary`'nin bir koşuda süit düzeyinde düşmesinin SEBEBİ — o koşunun
ayrıntısı yakalanmadı. Saf birim süiti, import ettiği dosyaların hiçbiri bu dalda değişmedi, tek başına ve iki tekrar
koşuda yeşil ⇒ bu dala atfetmiyorum. Dağılım kayıtlı (1/3); tekrar ederse koşu çıktısı TAM saklanmalı
(`> log 2>&1`, grep'siz).

### Açık kalan

Üç bulgu da kapandı. Yan not (inceleme bulgusu değil, dokunulmadı): test dosyasında P1'in
`for (const ic of […])` satırı ilk commit'ten beri prettier biçimine uymuyor; onarımın eklediği satırlar
prettier-temiz.
