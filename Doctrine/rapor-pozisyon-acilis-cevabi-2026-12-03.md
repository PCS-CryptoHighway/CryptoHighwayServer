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
| (bu) docs | Bu rapor. | `Doctrine/rapor-pozisyon-acilis-cevabi-2026-12-03.md` |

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
| Yeni nöbet | `tests/leverage/acilis-cevabi-pozisyon.test.ts` — **10 test, M0 10/10 yeşil** (`npm run test:izole -- tests/leverage/acilis-cevabi-pozisyon.test.ts --rootDir <worktree>`) |
| Mutasyon | `tools/plan/kanit/mutasyon_pozisyon_acilis.py` — **10/10 mutasyon beklenen testlerde kırmızı, kontrol yeşil, SHA geri dönüş aynı**; her koşu total=10 (derlendi). Tablo aşağıda. |
| Regresyon (hedefli) | `tests/side` + `tests/leverage` + `tests/tpsl` → **25/25 süit · 347/347 test** |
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
- **P4** Pozisyon okuması düşerse (canlı PnL katmanı patlatılır) emir YİNE 201; alan yok; emir alanları aynı;
  pozisyon DB'de açık. Vakum: düşüş gerçekten açılış cevabının yolunda tetiklendi (1 çağrı).
- **P5** `acilanPozisyonSatiri` yalnız listede GÖRÜNECEK satırı döner: OPEN+kendi+MARKETPLACE ⇒ liste satırının
  aynısı; kapanmış · başkasının · sinyal satırı ⇒ yok; PENDING emirde DB'ye HİÇ gidilmez (vakum: aynı casus
  FILLED'de 1 okuma sayıyor).

**Mutasyon tablosu** (ham çıktı: `tools/plan/kanit/pozisyon-acilis-mutasyon-2026-12-03.txt`):

| # | Mutasyon | Kırmızı yanan testler |
|---|---|---|
| M1 | temizleyici atlanır (ham satır döner) | P1 Long · P1 Short · P5 görünür |
| M2 | canlı PnL katmanı atlanır | P1 Long · P1 Short · P4 |
| M3 | controller pozisyonu eklemez | P1 Long · P1 Short · P2 |
| M4 | alan yokken `null` yazılır | P3 · P4 |
| M5 | pozisyon emrin alanlarını ezer | P1 Long · P2 |
| M6 | OPEN filtresi sökülür | P5 kapanmış |
| M7 | sahiplik filtresi sökülür | P5 başkasının |
| M8 | FILLED kapısı sökülür | P5 PENDING |
| M9 | sessiz düşüş yerine fırlatır | P4 |
| M10 | sinyal (MISSION) filtresi sökülür | P5 sinyal |
| KONTROL | yalnız yorum | — (10/10 yeşil) |

---

## 5 · Dokunulmayanlar (güvenlik çiti)

- **Para/teminat yolu DEĞİŞMEDİ:** `deployment.service.ts` ve `activeMission.service.ts` bu dalda HİÇ
  değişmedi. Eklenen tek şey bir OKUMA: tek satır (`orderId` şemada `@@unique`) + bir fiyat künyesi (Redis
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
emrin alanları değişmez (P2); okuma düşerse emir başarılı kalır (P4).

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
