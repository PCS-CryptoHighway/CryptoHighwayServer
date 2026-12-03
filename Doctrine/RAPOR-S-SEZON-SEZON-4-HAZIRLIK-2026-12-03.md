# RAPOR — Kol S-sezon · Sezon 4 hazırlığı + "2X HIGHWAY PASS XP" boş vaat kapısı

> **Tarih:** 2026-12-03 · **Dal:** `fix/sezon-4-hazirlik` (taban `main` 989569a) · **Çalışma ağacı:** `.claude/worktrees/sezon-4`
> **Canlıya:** yalnız OKUMA (tek `SET TRANSACTION READ ONLY` işlemi). **Yazım YOK · push YOK · deploy YOK · merge YOK.**
> **Betikler canlıda KOŞULMADI.** Yeni oyuncu metni YAZILMADI. LFA'ya dokunulmadı.
>
> **⚠ ONARIM S-sezon (2026-12-03):** şüpheci inceleme 1 orta + 7 düşük bulgu getirdi → 7'si KAPANDI, 1'inin yarısı
> (DURUM.md imleci) şef notuyla AÇIK — ayrıntı **§11**. Bu rapordaki üç iddia o turda düzeltildi: §4 "yalnız HXP işleyen
> pencerede" ŞİMDİ rafı için abartılıydı (artık `getActiveSeason` — `tickSeasonXp`in aynı sorgusu), §2 "etiket birebir"
> (artık Gold + eşyadan türetilir), §2'deki `/health` doğrulaması boş bir kontroldü (artık betiğin `görünürlük:` satırı).

---

## 0 · Tek paragraf (oyuncu diliyle)

Sunucuda **45 gündür açık sezon yok**: Sezon 3 18 Ekim'de bitti, yerine hiçbir şey açılmadı. Oyuncu Highway Pass'e
girince "SEZON BİTTİ" görüyor, oynadığı hiçbir şey HXP'ye dönmüyor (son HXP 18 Ekim 09:55 UTC; o günden beri **0**),
premium şerit satılamıyor. Bu arada Etkinlikler ekranı her hafta sonu **"2X HIGHWAY PASS XP"** duyuruyor — son 6 hafta
sonu bu etkinlik **sezonsuz** döndü, yani "iki kat" dediği şey sıfırın iki katıydı; 7.'si **4 Aralık Cuma 21:00 TRT**'de
başlıyor. Bu dal iki şey getiriyor: (1) Sezon 4'ü **tek komutla** açacak iki betik (kuru koşu varsayılan, ikinci koşu
hiçbir şey yapmaz, yalnız ücretsiz şeritle açılabilir), (2) sezon yokken "2X"in takvimde **hiç görünmemesini** sağlayan
dar bir kapı. **MONEY IN bağı:** Highway Pass kataloğun **tek sezonluk gelir ürünü**; ücretsiz şerit `Tekrar` terimini
(ertesi gün dönmek) geri açar, premium şerit `Ödeyen% × ARPPU`'nun tek sezonluk kapısıdır — o kapı için Apple tarafında
**hpremium.s4** ürünü gerekir (READER-EL). Ücretsiz Sezon 4 tek başına gelir ÜRETMEZ; gelir yolunu yeniden canlandırır.

---

## 1 · Canlı okuma (izinli, salt-okur)

**Komut:** `ssh -i ~/.ssh/cryptohighway-server.pem ubuntu@api.cryptohighway.app "cd /home/ubuntu/CryptoHighwayServer && node -" < tools/prod-yaz/sezon-4-durum-oku.js`
**Esas:** `asc-gonderim-kapisi` 36a5466 `tools/prod-yaz/sezon-durumu.js` (vardı, esas alındı). Farkı: bütün okumalar TEK bir
`SET TRANSACTION READ ONLY` işleminde (çıktının ilk satırı `transaction_read_only: on`), + S3 kademe tablosu, etkinlik,
bayrak, katalog. Kişisel veri yok (kullanıcı tablosu okunmadı; sayılar + 8 haneli kimlik; bayrak `payload`ı basılmadı).
**Ham çıktı (değiştirilmeden):** `tools/plan/kanit/prod-sezon-4-2026-12-03.txt` · ölçüm anı **2026-12-03T04:17Z**.

### 1.1 Son 3 sezon

| id | kod | ad (başlık) | başlangıç (UTC) | bitiş (UTC) | durum | premiumPackKey | xp/kademe | FREE (Gold · itemli) | PREMIUM (Gold · itemli) | ilerleme · premium sahibi · claim |
|---|---|---|---|---|---|---|---|---|---|---|
| fe8685aa | season_3 | HIGHWAY PASS — SEASON 3 · THE LONG HOLD | 2026-09-18 21:13 | 2026-10-18 21:13 | ENDED · active | VAR (`season_3__premium_pass`) | 400 | 7.800 · 3 | 17.400 · 34 | 7 · 2 · 2 |
| 28ad0c6d | season_2 | HIGHWAY PASS — SEASON 2 | 2026-08-19 21:13 | 2026-09-18 21:13 | ENDED · active | VAR (`season_2__premium_pass`) | 1.000 | 7.800 · 3 | 17.400 · 29 | 97 · 2 · 74 |
| bd0bf8f5 | season_launch_1 | HIGHWAY PASS — SEASON 1 | 2026-07-20 21:13 | 2026-08-19 21:13 | ENDED · active | VAR (`season_launch_1__premium_pass`) | 1.000 | 7.800 · 3 | 17.400 · 6 | 71 · 0 · 31 |

- **Oyuncuya görünen sezon (dört kapı: ACTIVE + active + pencere): YOK.** Takvime göre penceresi açık sezon: yok.
  SCHEDULED sezon: yok. `season_4` satırı: **YOK**. Sezonsuz geçen süre: **45,3 gün**.
- **HXP izi:** son `SeasonXpEvent` 2026-10-18T09:55:40Z · Sezon 3 bitişinden SONRA yazılan: **0**.
- **Premium zinciri:** üç eski pass paketi pasif (devirde emekliye ayrılmış); `hpremium.s1/s2/s3` StoreProduct'ta
  ACTIVE NON_CONSUMABLE $4,99. **`season_4__premium_pass` paketi YOK · `hpremium.s4` ürünü YOK.**
- **Bayraklar:** `SEASON_ENABLED` · `EVENTS_ENABLED` · `ORDERS_ENABLED` — üçü açık, %100.

### 1.2 Canlı S3 ≠ S3 seed'i (beklenmeyen bulgu — Sezon 4'ün yapısını belirledi)

`seed-season-3.ts`in fonksiyonları PREMIUM şeride **6** itemli kademe yazar. Canlı S3'te **34** var (28 kademeye
`ITM_001…ITM_015` jenerik eşyaları eklenmiş — `enrich-season-tier-items.ts` ailesi). Canlı tablo 2026-11-27 yedeğiyle
(`asc-gonderim-kapisi` · `tools/prod-yaz/yedek/sezon-oncesi-20261127.json`) **100/100 birebir**. ⇒ "S3 ile aynı yapı"
seed fonksiyonunu kopyalayarak DEĞİL, **canlı S3 satırlarını kopyalayarak** sağlanır (§2). Canlı S3'ün 15 item kodunun
**15'i de katalogda ACTIVE** (ITM_001 Chaos Blade … ITM_015 Circuit Bender, REFINEMENT_BOOST/COPY_SCROLL).

### 1.3 "2X HIGHWAY PASS XP" — tanım, kaynak, zaman, sezonsuz davranış

- **Kaynak:** `LiveEvent` TABLOSU satırı (`type = DOUBLE_YIELD`, `title = '2X HIGHWAY PASS XP'`, `scoreMetric` yok,
  `rewardConfigJson []`). İlk tanım `scripts/seed-events.ts` (`double_yield_weekend`); her hafta yeni kopyayı
  **kod doğurur**: `src/jobs/event-rotation.job.ts` (her saat :50, bitmiş tanımı Cuma 18:00Z → Pazar 22:00Z penceresine
  yeni satır olarak kopyalar; canlıda açık — kanıt: her Pazar 22:50Z yeni satır). Tabloda 13 satır.
- **Sıradaki:** `double_yield_weekend--2026-12-04` · SCHEDULED · active · **2026-12-04T18:00Z → 2026-12-06T22:00Z**
  (**4 Aralık Cuma 21:00 TRT → 7 Aralık Pazartesi 01:00 TRT**) · doğum 2026-11-29T22:50Z.
  Aynı pencerede LFA GRAND PRIX ve TRADING CUP de SCHEDULED.
- **Son 8 tur:** yalnız 16–18 Ekim turu bir sezonla (season_3) kesişti; **23 Eki · 30 Eki · 6 Kas · 13 Kas · 20 Kas ·
  27 Kas — 6 tur sezonsuz döndü.** Katılım satırı 1, etiketli kervan satırı 0.
- **Sezon yokken ne yapıyordu (kod okundu):**
  1. `events.service › getEventCalendar` yalnız `active` + `status`e bakıyordu → takvimde "STARTING SOON"/"LIVE NOW".
  2. Tek etkisi `season.service › isDoubleYieldActive` → `tickSeasonXp` içinde `grantedXp = xp × 2`. Ama `tickSeasonXp`
     aktif sezon yoksa (`getActiveSeason` null) o satıra **hiç ulaşmadan döner** → **etkisi sıfır.**
  3. Highway Pass'teki 2× rozeti (`doubleYield`) zaten yalnız aktif sezonda gönderiliyor — orada sorun yok.
  ⇒ **Duyurulan ama ödeme yolunda karşılığı olmayan vaat** (merdiven 1–2: sessiz kayıp + iddia doğruluğu).

---

## 2 · Sezon 4 betikleri (canlıda KOŞULMADI)

### `scripts/seed-season-4.ts`
`npx tsx scripts/seed-season-4.ts [--uygula] [--ad "<oyuncunun göreceği ad>"] [--premium-pack-key season_4__premium_pass]`

| Konu | Davranış |
|---|---|
| Varsayılan | **KURU KOŞU** — okumalar Postgres `READ ONLY` işleminde (yazım kodda değil veritabanında da düşer) |
| Kod / başlık | `season_4` · `HIGHWAY PASS — SEASON 4` (S1/S2 kalıbı; `--ad` ile değişir, varsayılan "SEASON 4") |
| Pencere | **başlangıç = `--uygula` anı**, 30 gün. S3'ün `startsAt = önceki.endsAt` kuralı **KOPYALANMADI** (S4 2026-11-17'de biterdi) |
| Kademe | 50 × 2 = 100 satır; Gold · item **canlı S3'ten birebir**, etiket Gold + eşyadan **türetilir** (S3 kalıbı; S3'ün bayat 28 etiketi taşınmaz — §11 #6); `xpPerTier` 400 / `maxTier` 50 tek kaynaktan (`season.config`) |
| Doğum | SCHEDULED + `active:false` (KARANLIK); devir işi ≤1 dk'da ACTIVE yapar; görünürlük `open-season-4.ts` |
| Premium | Anahtar **yalnız** `--premium-pack-key season_4__premium_pass` verilirse **ve** zincir (paket active + Apple ürünü ACTIVE NON_CONSUMABLE) satılabilirse yazılır. Yoksa **yalnız ücretsiz şerit**: `getSeasonHome › visibleTiers` PREMIUM'u gizler, `premiumPurchasable` false. PREMIUM satırları yine yazılır → anahtar sonradan bağlanınca şerit görünür, kazanılmış kademeler geriye dönük açılır |
| İkinci koşu | **no-op** — ikinci sezon doğmaz, pencere kaymaz, kademe/bayrak değişmez. Tek istisna: anahtarsız AÇIK sezona (ENDED değil ve bitişi gelmemiş — §11 #4) satılabilir premium bağlamak (yalnız `premiumPackKey`; `sezonGuncellemeAlanlari`nın başlamış sezonda izin verdiği alan) |
| DURDU (hiçbir satır yazılmaz) | bitmemiş başka sezon var · kaynak S3 yok/eksik kademe · katalogda olmayan item kodu · zincirsiz premium · yabancı anahtar · bilinmeyen argüman |
| Yazım | sezon + 100 kademe **tek işlemde** (yarım sezon doğmaz); eşzamanlı ikinci `--uygula` `code @unique`te düşer → ZATEN_VAR |

### `scripts/open-season-4.ts`
`npx tsx scripts/open-season-4.ts [--uygula]` — `open-season-3.ts` kalıbı, iki bilinçli fark:
1. **premium ön koşulu yalnız anahtar VARSA** (S3'te her zaman şarttı → Free-only S4 hiç açılamazdı; mutasyon A1 bunu ölçer).
2. **"zincir boşluğu ≤ 60 sn" yerine "çakışma yok":** penceresi kesişen başka açık sezon varsa açılmaz; boşluk bilgi satırı.

### Örnek çıktı (onarımdan sonra GERÇEK koddan üretildi — izole yerel DB, canlı S3 fikstürü; tarihler koşu anına göre değişir)
```
$ npx tsx scripts/seed-season-4.ts
== KURU KOŞU — hiçbir şey yazılmaz (yazmak için --uygula) ==
kaynak        : season_3 (ENDED) · bitti 2026-10-18T21:13:02.132Z · sezonsuz geçen 45.4 gün
sezon         : season_4 · SCHEDULED · active=false (KARANLIK — açılış open-season-4.ts)
başlık        : HIGHWAY PASS — SEASON 4   (oyuncu görür: "SEASON 4")
pencere       : 2026-12-03T06:04:48.810Z → 2027-01-02T06:04:48.810Z (30 gün; başlangıç = bu koşu)
xpPerTier     : 400 (kaynak 400) · maxTier 50
FREE şerit    : 50 kademe · 7800 Gold · 3 itemli kademe
PREMIUM şerit : 50 kademe · 17400 Gold · 34 itemli kademe — GİZLİ (premiumPackKey yok)
premium       : YOK → yalnız ücretsiz şerit; premiumPurchasable=false
item kodları  : 15 kod katalogda doğrulandı (ITM_001 · ITM_002 · ITM_003 · ITM_004 · ITM_005 · ITM_006 · ITM_007 · ITM_008 · ITM_009 · ITM_010 · ITM_011 · ITM_013 · ITM_015 · REFINEMENT_BOOST_SCROLL · REFINEMENT_COPY_SCROLL)
etiket        : 100 kademe Gold + eşyadan türetilir · kaynaktan farklı 28 (kaynakta bayat)
KURU KOŞU bitti — hiçbir şey yazılmadı. Yazmak için aynı komuta --uygula eklenir.
SONUÇ: PLAN

$ npx tsx scripts/seed-season-4.ts --uygula
== YAZIM (--uygula) ==
kaynak        : season_3 (ENDED) · bitti 2026-10-18T21:13:02.132Z · sezonsuz geçen 45.4 gün
sezon         : season_4 · SCHEDULED · active=false (KARANLIK — açılış open-season-4.ts)
başlık        : HIGHWAY PASS — SEASON 4   (oyuncu görür: "SEASON 4")
pencere       : 2026-12-03T06:04:48.810Z → 2027-01-02T06:04:48.810Z (30 gün; başlangıç = bu koşu)
xpPerTier     : 400 (kaynak 400) · maxTier 50
FREE şerit    : 50 kademe · 7800 Gold · 3 itemli kademe
PREMIUM şerit : 50 kademe · 17400 Gold · 34 itemli kademe — GİZLİ (premiumPackKey yok)
premium       : YOK → yalnız ücretsiz şerit; premiumPurchasable=false
item kodları  : 15 kod katalogda doğrulandı (ITM_001 · ITM_002 · ITM_003 · ITM_004 · ITM_005 · ITM_006 · ITM_007 · ITM_008 · ITM_009 · ITM_010 · ITM_011 · ITM_013 · ITM_015 · REFINEMENT_BOOST_SCROLL · REFINEMENT_COPY_SCROLL)
etiket        : 100 kademe Gold + eşyadan türetilir · kaynaktan farklı 28 (kaynakta bayat)
✓ YAZILDI: season_4 (SCHEDULED, active=false) + 100 kademe.
  Devir işi (her dakika) pencere açık olduğu için ACTIVE yapar; görünürlük için open-season-4.ts --uygula.
SONUÇ: YAZILDI

$ npx tsx scripts/open-season-4.ts --uygula        (aynı komutta, seed'den saniyeler sonra)
== GERÇEK KOŞUM (--uygula) ==
== hedef sezon: season_4
  OK    ödül şeridi          FREE 50/50 (7800 Gold) · PREMIUM 50/50 (17400 Gold)
  OK    premium              premiumPackKey YOK → yalnız ücretsiz şerit; PREMIUM gizli, premiumPurchasable=false (ölü buton yok)
  OK    çakışma yok          penceresi kesişen başka açık sezon yok
  EKSİK açılış bayrağı       status=SCHEDULED active=false · pencere 2026-12-03T06:04:48.810Z → 2027-01-02T06:04:48.810Z
  bilgi: season_3 bitişinden Sezon 4 başlangıcına 45.4 gün (bilinçli; zincir kuralı uygulanmaz)
== AÇILDI: season_4.active = true ==
  görünürlük: HENÜZ GÖRÜNMEZ — status=SCHEDULED → devir işi (her dakika) ACTIVE yapınca görünür
  Doğrulama: ≤1 dk sonra aynı komut --uygula'sız → "görünürlük: OYUNCUYA GÖRÜNÜR" yazmalı.
SONUÇ: ACILDI

$ npx tsx scripts/open-season-4.ts        (DOĞRULAMA — ≤1 dk sonra, --uygula yok)
== ÖN KONTROL — hiçbir şey yazılmaz (yazmak için --uygula) ==
== hedef sezon: season_4
  OK    ödül şeridi          FREE 50/50 (7800 Gold) · PREMIUM 50/50 (17400 Gold)
  OK    premium              premiumPackKey YOK → yalnız ücretsiz şerit; PREMIUM gizli, premiumPurchasable=false (ölü buton yok)
  OK    çakışma yok          penceresi kesişen başka açık sezon yok
  OK    açılış bayrağı       status=ACTIVE active=true · pencere 2026-12-03T06:04:48.810Z → 2027-01-02T06:04:48.810Z
  bilgi: season_3 bitişinden Sezon 4 başlangıcına 45.4 gün (bilinçli; zincir kuralı uygulanmaz)
== SEZON ZATEN AÇIK — yapılacak bir şey yok. ==
  görünürlük: OYUNCUYA GÖRÜNÜR — getActiveSeason → season_4
SONUÇ: ZATEN_ACIK

$ npx tsx scripts/seed-season-4.ts --uygula        (İKİNCİ koşu)
== YAZIM (--uygula) ==
season_4 ZATEN VAR — status=ACTIVE active=true · 2026-12-03T06:04:48.810Z → 2027-01-02T06:04:48.810Z · premiumPackKey=YOK
İkinci koşu: hiçbir şey yazılmadı (no-op). Pencere, kademeler ve bayrak olduğu gibi.
SONUÇ: ZATEN_VAR
```

---

## 3 · Testler (yalnız `npm run test:izole`)

**`tests/season/sezon-4-hazirlik.test.ts` — 20/20** (onarımdan sonra **31/31**, §11) (kaynak = canlı S3 fikstürü `tests/season/fixtures/sezon-3-kademeler-canli-2026-12-03.json`):
seed → `getSeasonHome` **available:true**, `season.code=season_4`, **50 kademe (yalnız FREE)**, `hasPremium` ve
**`premiumPurchasable` false (anahtar yokken)**, günlük kota var · **`tickSeasonXp` aktif sezona yazıyor** (LOGIN → 100 HXP,
olay sezon 4'te) · **ikinci koşu no-op** (sezon/kademe sayısı, pencere, `updatedAt` aynı; ikinci açılış ZATEN_ACIK) ·
pencere = koşu anı, S3 bitişine zincirlenmez · 100 kademe Gold/item canlı S3 ile birebir (etiket onarımda türetildi) · DURDU kapıları D1–D4 · premium P1–P3 ·
açılış çakışması O1 · argümanlar.

**`tests/faz4/hxp-bos-vaat-kapisi.test.ts` — 10/10** (onarımdan sonra **18/18**, §11)**:** Y1 sezon yok → "2X" yok, turnuva + kupa durur · Y2 açık sezon →
görünür · Y2b SCHEDULED ama açılmış sezon sayılır · Y3 karanlık (active:false) sezon sayılmaz · Y4/Y4b pencere
kesişmiyorsa gizli · Y5 `SEASON_ENABLED` kapalı oyuncuya gizli · Y6 RECENT'te yalnız gerçekten sezonla kesişen geçmiş tur.

**Mutasyon (ilk tur; onarımdan sonraki karne §11.6):** `tools/nobet/sezon-4-mutasyon.sh` → `tools/nobet/sezon-4-mutasyon-karnesi.txt` — **TUTTU 22 · KAÇIRDI 0 ·
EŞLEŞMEDİ 0 · DERLENMEDİ 0** (19 kural mutasyonu kırmızı; taban M0 + 2 kontrol yeşil; her koşu `Tests: 30 total` — derlenmeyen yok;
sonda `git diff` boş). Kapı K1–K4 · seed S1a/S1b/S2–S10 · açılış A1–A4 · kontroller C1, S1c (kuru koşu İKİ katmanlı:
yalnız READ ONLY sökülünce PLAN dönüşü hâlâ korur — bilinçli savunma derinliği).
⚠ **Kanıtsız bırakılan tek dal:** eşzamanlı iki `--uygula`daki P2002 yakalaması. İkinci sezonu imkânsız kılan şey
veritabanının `code @unique`i; yakalama yalnız mesajı dostlaştırır ve testi zamanlamaya bağlı olurdu
([[feedback_koruma_zamanlamaya_birakilmaz]]) — bilerek mutasyon iddiası YOK.

**Yeşil koşular:** `tsc --noEmit` (src) 0 · `tsc -p tsconfig.scripts.json` 0 · ilgili 20 süit **337/337**
(faz3 · faz4 · season · gun-defteri-nobet · storefront-guard · season-orphan-incident · sezon-aktivasyon-kapsami) ·
geniş koşu 48 süit 433/434 (tek kırmızı aşağıda, önceden var).

**Önceden var olan bulgu (dokunulmadı):** `tests/store-product/catalog-prices-coverage.test.ts` "CANLI DB" iddiaları
**sıra bağımlı** — `tests/purchase/*` ardından koşunca bıraktıkları StoreProduct/Pack satırlarını görüp düşüyor.
`main`de de aynı: soğuk jest önbelleğiyle (`--cacheDirectory` boş) `tests/purchase tests/store-product` → 1 kırmızı;
sıcak önbellekte (farklı sıra) yeşil. Bu dalın değişikliğiyle ilgisi yok; ayrı kalem.

---

## 4 · Boş vaat kapısı (KOD — canlı yazım değil)

- `season.service.ts`: `HXP_CARPAN_ETKINLIK_TIPI = 'DOUBLE_YIELD'` (ödeme + duyuru TEK kaynak; `isDoubleYieldActive`
  artık onu okur) · `hxpEtkinligiDuyurulur()` (saf, raf başına kural) · `hxpVaatBaglami()` (tek sorgu noktası:
  `getActiveSeason` + `active:true` sezon pencereleri) · `hxpPenceresiyleKesisir()` (saf, yarı-açık pencere).
- **Raf başına kural (onarım §11 #1):** ŞİMDİ rafı = ŞU AN 2× ödeniyor mu (`getActiveSeason(now)` + etkinliğin kendi
  penceresi şimdiyi kapsıyor) · YAKINDA rafı = KALAN pencere `[max(başlangıç, şimdi), bitiş)` açılmış bir sezonla kesişiyor
  mu · GEÇMİŞ rafı = penceresi açılmış bir sezonla kesişti mi. Oyuncu için **`SEASON_ENABLED`** kapalıysa hiçbiri. Diğer
  tipler dokunulmadan geçer; sezon sorgusu yalnız listede HXP etkinliği varsa atılır. **Yeni metin yok** — boş raf iOS'un
  mevcut boş-raf satırıyla çizilir.
- Detay ve katılım da AYNI karardan geçer (onarım §11 #7): takvimde gizli "2X" kodla basılsa 404. iOS'un iki yolu (takvim
  kartı ve `PulseLedger.liveEventJoin`) takvimin aynı verisinden beslenir — PulseLedger'ın CANLI noktası ŞİMDİ rafından
  hesaplandığı için aynı tek kaynaktan düzelir. Dokunulmayan: ödeme / devir işi.
- **Bugünkü canlıya uygulansaydı:** `double_yield_weekend--2026-12-04` → GİZLİ (kesişen açık sezon yok). Sezon 4 açılınca
  → GÖRÜNÜR ve 2× gerçekten işler.

---

## 5 · Reader'a giden (yalnız gerçekten onun elinde olan)

**Ön koşul (şef):** `fix/sezon-4-hazirlik` → `main` + onaylı deploy. Sunucu `git pull` ile betikleri, Mac build + rsync
ile kapıyı alır. Deploy olmadan aşağıdaki komut sunucuda `scripts/seed-season-4.ts`i bulamaz.

**Tek "evet" ile koşacak komut** (S3 açılışıyla aynı yol — `READER_RUNBOOK.md` S3 satırı):
```
ssh -i ~/.ssh/cryptohighway-server.pem ubuntu@api.cryptohighway.app 'cd /home/ubuntu/CryptoHighwayServer && set -a && . ./.env && set +a && npx tsx scripts/seed-season-4.ts --uygula && npx tsx scripts/open-season-4.ts --uygula'
```
- Önce görmek istenirse aynı komut `--uygula`suz yalnız seed kısmıyla: hiçbir şey yazmaz (çıktı örneği §2).
- İki adım `&&` ile zincirli: seed durursa açılış koşmaz; seed ile açılış arasında saniyeler kalır.
- **Doğrulama (onarım §11 #5)** — ≤1 dk sonra, salt-okur (`--uygula` YOK):
  ```
  ssh -i ~/.ssh/cryptohighway-server.pem ubuntu@api.cryptohighway.app 'cd /home/ubuntu/CryptoHighwayServer && set -a && . ./.env && set +a && npx tsx scripts/open-season-4.ts'
  ```
  beklenen satır: `görünürlük: OYUNCUYA GÖRÜNÜR — getActiveSeason → season_4`. (`/health` doğrulama DEĞİLDİR: sezon bloğu
  yalnız `status`e bakar, açılışı ayırt etmez.) Not: S3 betikleri `ALLOW_WRITE=1` ile yazar, S4 betikleri `--uygula` ile —
  `ALLOW_WRITE=1` burada KURU koşar ve betik bunu söyler (§11 #8).
- Geri dönüş kolu (gerekirse, yine onaylı yazım): `season_4.active = false` sezonu oyuncudan gizler; kazanılmış ödül
  silinmez (pencere bitince arşivden toplanır); kalkan bu hâli "ACTIVE ama active=false" diye işaretler — kol bilinçli kullanılır.

**ASC'de `hpremium.s4` gerekli mi?**
- **Ücretsiz Sezon 4 için GEREKMEZ.** Komut premiumsuz açar; ölü buton doğmaz.
- **Premium şerit (sezonluk gelir) için GEREKİR — READER-EL:** App Store Connect'te
  `com.cryptohighway.pack.hpremium.s4`, **Non-Consumable** (S1–S3 gibi $4,99; Consumable OLMAZ: pass iki kez satılır).
  Sonra takip kalemi (bu dalda YOK, ayrı iş): `packdefinition.seed.json` + `storeproduct.seed.json` + `activate-t0-packs`
  `TARGET_KEYS` + fiyat aynası → paket aktif → `npx tsx scripts/seed-season-4.ts --premium-pack-key season_4__premium_pass --uygula`
  (açık sezona yalnız anahtarı bağlar; zincir satılabilir değilse DURUR).
- Dürüst sınır: S1–S3'te premium sahibi 0 · 2 · 2. Fiyatı değiştirecek veri yok.

**Son tarih:** **4 Aralık 2026 Cuma 21:00 TRT (18:00 UTC)** — "2X HIGHWAY PASS XP" o an başlıyor, 7 Aralık 01:00 TRT'de
bitiyor. Bu ana kadar ya Sezon 4 açılmış olmalı (2× gerçek olur) ya da kapı canlıda olmalı (2× gizlenir). İkisi de
olmazsa 7. boş vaat turu oynanır. Not: etkinlik bugün zaten "SOON" rafında duyuruluyor.

---

## 6 · P8 önerisi — sezon adı

**Yeni metin GEREKMİYOR:** varsayılan **"SEASON 4"** (başlık `HIGHWAY PASS — SEASON 4`) S1/S2'nin birebir kalıbıdır;
iOS önekleri atıp "SEASON 4" basar. Başlık sunucuda **tek dilli tek dizedir** (yerelleştirilmez; TR ve EN ekranda aynı).
İsteğe bağlı tema (S3'teki "THE LONG HOLD" gibi) **yeni oyuncu metnidir → Reader onayı olmadan yazılmaz.** Öneriler
(TME öğretilerinden; onaylanan `--ad` ile verilir):
1. `SEASON 4 · THE NIGHT WATCH` — "Zorluk = Gece Bekçisi" (zorluk satılmaz, kazanılanı korur).
2. `SEASON 4 · ONE WINDOW` — "Pencere Bir Kez Açılır" (günün ilk eylemi temposunu kurar).
Komut örneği: `… seed-season-4.ts --uygula --ad "SEASON 4 · THE NIGHT WATCH" && … open-season-4.ts --uygula`.

---

## 7 · Telefonda ne değişir (deploy + komut sonrası)

- **Highway Pass:** "SEZON BİTTİ" kalkar → "SEASON 4"; HXP KAZAN kartı (günlük kota) ve "Bitişe …" satırı geri gelir;
  50 ücretsiz kademe; premium şerit ve satın alma düğmesi GÖRÜNMEZ (anahtar yok). Sezon 3'te toplanmamış ödülü olan
  oyuncuya "geçmiş sezonlarda seni bekleyen var" girişi (mevcut N-21 akışı).
- **Etkinlikler (kapı deploy edildikten sonra):** sezon açılmadan "2X HIGHWAY PASS XP" STARTING SOON'da görünmez (LFA
  GRAND PRIX, TRADING CUP durur); sezon açılınca görünür ve hafta sonu boyunca HXP gerçekten iki kat yazılır.
- **`/health` season bloğu:** "ŞU AN AKTİF SEZON YOK" biter (⚠ açılış koşmasa da biter — blok yalnız `status`e bakar;
  açılışın doğrulaması betiğin `görünürlük:` satırıdır, §11 #5); ama premiumsuz açılışta ilk ağır bulgu
  **"season_4: premiumPackKey YOK — premium şerit satılamaz"** olur → `season: issues` (üst durum `degraded`). Bu DOĞRU
  sinyaldir (sezonluk gelir kapısı hâlâ kapalı); `ok` için premium zinciri gerekir. Kalkan (storefront) premiumsuz sezonu
  ihlal saymaz (C1.8 kendi yazılı kararı).
- **Sonraki boşluk:** Sezon 4 ~30 gün sonra biter. Sezon zinciri nöbeti bitişe 7 gün kala "ARDIL SEZON YOK"u ağırlaştırır;
  kapı da o boşlukta "2X"i otomatik gizler. Sezon bir "2X" hafta sonunun ORTASINDA biterse (S4 için 2-3 Ocak 2027 tam
  böyle) "2X" sezonun bittiği an ŞİMDİ rafından ve PulseLedger noktasından düşer (§11 #1).

---

## 8 · Eminim / emin değilim

**Eminim (mekanizma):** canlıda görünen sezon yok, `season_4` yok, S3 sonrası HXP 0 (salt-okur ölçüm) · sezonsuz "2X"in
etkisi sıfır (`tickSeasonXp` erken dönüşü) · betikler kuru koşuda yazamaz (READ ONLY + PLAN dönüşü; S1a/S1b/S1c) ·
ikinci koşu no-op (S6 + S4 mutasyonu) · premiumsuz açılışta PREMIUM gizli ve satın alınamaz (S4/S5 + S3 mutasyonu) ·
kapı yalnız HXP tipini süzer (Y1 + kontroller) · ŞİMDİ rafı ⇔ ödeme (Y7/Y8/Y10: rafta iken 2× yazılır; sezon bitince,
sezon henüz başlamamışken ya da etkinliğin süresi dolmuşken raf/nokta yok ve 2× yok).

**Emin değilim (yönetimi):**
1. *Sunucuda `npx tsx` S4 betiklerini bugün de koşturur mu* — S3 açılışı aynı yolla koştu (`READER_RUNBOOK`); deploy sonrası
   önce `--uygula`suz kuru koşu bunu zararsızca ölçer.
2. *`--ad` teması* — P8'e bağlı (§6); varsayılan yeni metin değil.
3. *Premium takip kalemi* — paket/ürün tohumu bu dalda yok (kapsam dışı, READER-EL'e bağlı); seed'in `--premium-pack-key`
   kolu zincir hazır olmadan bağlamayı REDDEDER.
4. *Deploy zamanı* — 4 Aralık 21:00 TRT'ye yetişip yetişmeyeceği şefin/Reader'ın elinde.

---

## 9 · Güvenlik çiti uyumu

Canlı veriye yazım YOK (tek salt-okur işlem) · `.env*` kopyalanmadı, `DATABASE_URL`/sır basılmadı · testler yalnız
`npm run test:izole … --rootDir <ağaç>` · `tsc` yalnız Mac'te · push/deploy/merge YOK · ana depoya dosya yazılmadı
(jest'in gitignore'lu `reports/` çıktısı dışında) · yeni oyuncu metni YOK · LFA DONUK · para etiği: P1X yok, gacha yok,
premium içerik S3'ten kopya (yeni ödül icadı yok) · silme yok.

## 10 · Commit'ler

| commit | iş |
|---|---|
| a0f2008 | `olcum(sezon)` — salt-okur sonda + ham çıktı |
| bbf021b | `fix(etkinlik)` — boş vaat kapısı + 10 test |
| cd339a8 | `feat(sezon)` — seed-season-4 + open-season-4 + 20 test + canlı S3 fikstürü |
| 46783d6 | `test(nobet)` — mutasyon sınavı 22/22 |
| fb1c903 | `docs(S-sezon): rapor` |
| 395e559 · ef89019 | onarım #1 — ŞİMDİ rafı = ŞU AN 2× ödeme (orta) |
| cddadd7 | onarım #2 — sınır çivisi Y4c |
| 316a386 | onarım #7 — detay/katılım gizli "2X"i vermez |
| 5cbddf8 | onarım #3 — SCHEDULED sezon varken seed DURDU testi |
| 1a03b7b | onarım #4 — premium yalnız açık sezona |
| 0fc107a | onarım #6 — etiket türetilir |
| b990557 · 1303905 | onarım #5 — açılış doğrulaması getActiveSeason'dan + geciken açılış ⚠ |
| 7a04e38 | onarım #8 (yarısı) — ALLOW_WRITE uyarısı |
| 05ccc6a | `fix(nobet)` — mutasyon koşucusu YARIM derlemeyi de DERLENMEDİ sayar (D0 kontrolü) · V4 derlenir hâle getirildi |
| 5d3d540 | `fix(nobet)` — karne sayacı yalnız sonuç satırlarını sayar (kural metnindeki hüküm kelimesi sayacı şişirmez) |
| 97223ea | `test(nobet)` — onarım mutasyon karnesi (TUTTU 50 · KAÇIRDI 0 · DERLENMEDİ 0) |
| (bu) | `docs(onarim-S-sezon): rapor` |

---

## 11 · ONARIM S-sezon (2026-12-03) — şüpheci incelemenin 8 bulgusu

> İnceleme hükmü "inebilir"di; 1 **orta** + 7 **düşük** bulgu getirdi. Orta olan şef notuyla ZORUNLU'ydu.
> Her onarım ayrı commit; her kapatılan bulgu **≥2 mutasyonla** kanıtlı (karne aşağıda).
> Canlıya yazım YOK · push/deploy YOK · yeni oyuncu metni YOK · LFA'ya dokunulmadı · DURUM.md'ye dokunulmadı (şef notu).
>
> **MONEY IN bağı:** #1/#7 duyurulan ama ödenmeyen "2X"i kapatır — sahte vaat churn'dür (merdiven 2: iddia doğruluğu; oyuncu
> Highway Pass'e güvenmezse premium şeridi almaz). #4/#6 premium şeridin vitrin doğruluğu (`Ödeyen%`'in ilk teması). #5 açılışın
> GERÇEKTEN olduğunu ölçer — `Tekrar` terimini geri açan şey oyuncunun gördüğü sezonun kendisidir. Bu tur gelir ÜRETMEZ; gelir
> yolundaki sessiz kayıp ve yanlış iddiaları kapatır.

| # | Ağırlık | Bulgu (kısa) | Durum | Commit | Test · mutasyon |
|---|---|---|---|---|---|
| 1 | **orta** | Sezon "2X"in ORTASINDA biterse "2X" sezon bittikten sonra da LIVE NOW kalıyor, PulseLedger CANLI noktası yanıyor, `tickSeasonXp` 0 yazıyor | **KAPANDI** | `395e559` · `ef89019` | Y7 · Y8 · Y9 · Y10 (düzeltmeden ÖNCE dördü de kırmızıydı) · N1–N3, N5–N7 (+N4 kontrol) |
| 2 | düşük | `s.endsAt > etkinlik.startsAt` → `>=` mutasyonu yakalanmıyor | **KAPANDI** | `cddadd7` | Y4c · B1 (Y4c'yi) + B2 (Y4b'yi) |
| 3 | düşük | "bitmemiş sezon varsa DURDU" yalnız ACTIVE sezonla deneniyor; SCHEDULED ardıl testsiz | **KAPANDI** | `5cbddf8` | D2b · S6b, S6c |
| 4 | düşük | `mevcutSezonaBak` ENDED season_4'e de premium bağlıyor → arşivde kilitli PREMIUM şerit | **KAPANDI** | `1a03b7b` | P2c (devir gecikmiş + ENDED) · P2d (elle erken bitirilmiş) · S11, S12 |
| 5 | düşük | open-season-4 "Doğrulama" boş kontrol; açılış gecikirse sezon karanlıkta gün yer | **KAPANDI** (doğrulama gerçek + gecikme görünür) · pencere **bilerek** kaydırılmaz | `b990557` · `1303905` | O2 · O3 · O4 · O4b · O5 · V1–V4, W1, W2 |
| 6 | düşük | S3'ün bayat etiketleri S4'e kopyalanıyor | **KAPANDI** (Gold + eşyadan türetilir) | `0fc107a` | S3 · S3b · L1, L2 |
| 7 | düşük | `getEventDetail` / `enrollEvent` gizli "2X"i kodla hâlâ veriyor | **KAPANDI** | `316a386` | E1 · E2 · E3 · mutasyon E1, E2, E3 |
| 8 | düşük | (a) DURUM.md imleci aynı turda güncellenmedi · (b) S3 `ALLOW_WRITE=1` ↔ S4 `--uygula` farkı | **(b) KAPANDI** · **(a) AÇIK** — şef notu: *"DURUM.md'ye dokunma"* | `7a04e38` | A8 · Y1, Y2, Y3 |

### 11.1 · #1 — ŞİMDİ rafı kesişimle değil "ŞU AN HXP işliyor mu" ile (orta, ZORUNLU)

**Kusur (incelemenin kanıtı, dalda birebir test edildi — Y7):** S4 `2027-01-02T12:00Z`'de biter; "2X" `01-01 18:00Z → 01-03 22:00Z`.
`01-03 06:00Z` anında ilk kapı "2X"i ŞİMDİ rafında ACTIVE taşıyordu (pencere bir yerde kesişiyordu), iOS PulseLedger onu
katılınabilir sayıp CANLI ETKİNLİK noktasını yakıyordu, `tickSeasonXp` ise **0** HXP yazıyordu. S4 "`--uygula` anı + 30 gün"
olduğu için tam 2-3 Ocak'ta biter ve 1-3 Ocak bir "2X" hafta sonudur — bu bir köşe durumu değil, takvimin kendisiydi.

**Kural artık raf başına** (`season.service › hxpEtkinligiDuyurulur`, tek sorgu noktası `hxpVaatBaglami`):

| Raf | Soru | Kaynak |
|---|---|---|
| ŞİMDİ (ACTIVE) | ŞU AN 2× ödeniyor mu? | `getActiveSeason(now)` — `tickSeasonXp`in **aynı** sorgusu (ikinci kopya yok) — VE etkinliğin kendi penceresi şimdiyi kapsıyor (`isDoubleYieldActive`in `startsAt <= now < endsAt` koşulu) |
| YAKINDA (SCHEDULED) | Etkinliğin KALAN penceresi `[max(başlangıç, şimdi), bitiş)` açılmış bir sezonla kesişiyor mu? | `active:true` sezon pencereleri |
| GEÇMİŞ (SETTLING/ENDED) | Penceresi açılmış bir sezonla kesişti mi (gerçekten bir an 2× ödedi mi)? | aynı |

- **PulseLedger noktası aynı tek kaynaktan:** iOS `PulseLedger.swift` (`.liveEventJoin`) noktayı YALNIZ takvimin ŞİMDİ rafından
  hesaplar (`cal.now.filter { status == "ACTIVE" && !enrolled && !seen }`). Raf doğruysa nokta doğrudur → **iOS değişikliği gerekmedi.**
  Test bu süzgecin aynısını (`pulseKatilinabilir`) sunucu cevabına uygular. İstemci takvimi en çok 30 sn'de bir tazeler
  (`LiveEventsViewModel.fetchIfStale`) → sezon bittiğinde nokta en geç bir sonraki tazelemede söner.
- **Y7 duyuru ⇔ ödeme:** sezon içindeyken rafta VE `tickSeasonXp` 2× (200 HXP) yazar → devir sezonu bitirince raf/nokta YOK VE 0 HXP →
  etkinlik bitince RECENT'te (penceresinin bir kısmında gerçekten ödedi). **Y8:** sezon "2X"in ortasında BAŞLARSA başlayana kadar
  yok (0 HXP), başlayınca var (2×). **Y9:** devri gecikmiş (hâlâ SCHEDULED) "2X"te geçmişte kalan pencere vaat sayılmaz.
  **Y10:** etkinlik uzlaştırıcısı 5 dakikada bir koşar — "2X"in bitişinden sonraki dakikalarda satır hâlâ ACTIVE görünür ama
  2× ödenmez; ŞİMDİ rafı onu artık taşımaz (tam bitiş anı ve 2 dk sonrası: raf/nokta yok, ödeme 1×). Bu ek, #1'in kendi
  "duyuru ⇔ ödeme" iddiasını harfiyen doğru kılmak için yapıldı (`ef89019`).
- Devir tiki gecikmesi (≤1 dk, sezon başlangıcında `status` henüz SCHEDULED): ŞİMDİ rafı o dakika "2X"i taşımaz — doğru, çünkü o dakika
  `tickSeasonXp` de yazmaz (`season.xp.lost_in_rollover_gap` zaten bunu ölçüyor).
- Kayıt: ilk commit başlığındaki "yalnız HXP işleyen pencerede" iddiası ŞİMDİ rafı için abartılıydı (inceleme haklı); bu onarımla doğru oldu.

### 11.2 · #5 — doğrulama gerçek, gecikme görünür; pencere neden kaydırılmadı

- Eski satır: *"Doğrulama: curl /health → season bloğu 'ŞU AN AKTİF SEZON YOK' demez"*. `season-chain.service` şimdiki sezonu yalnız
  `status`ten seçer; seed'den sonraki ilk devir tiki açılış HİÇ koşmasa da o satırı kaldırır → doğrulama açılışı ayırt etmiyordu (O2 bunu
  kurar: devir tikledi, açılış yok — eski doğrulama burada GEÇERDİ, yenisi "HENÜZ GÖRÜNMEZ — active=false (açılış koşmadı)" der).
- Yeni: betik her koşuda işlem kapandıktan sonra `görünürlük:` satırı basar; kaynak `season.service › gorunenSezonKodu`
  (= `getActiveSeason`). Görünmüyorsa eksik kapıyı adıyla yazar; doğrulama = ≤1 dk sonra aynı komutun `--uygula`suz hâli →
  `görünürlük: OYUNCUYA GÖRÜNÜR — getActiveSeason → season_4`.
- Sebep sırası karar (active) → takvim (pencere bitti / henüz açılmadı) → devir (status=SCHEDULED); "≤1 dk sonra görünür"
  sözü YALNIZ eksik kapı devir tikiyken basılır — bitmiş sezona tutulamayacak söz verilmez (O5, `1303905`).
- Gecikme: karanlıkta geçen süre 5 dk'yı (devir işinin 5 tiki) aşarsa `⚠ KARANLIKTA GEÇEN: <sa>` basılır.
- **Pencere bilerek KAYDIRILMADI:** açılışta `startsAt`ı "şimdi"ye çekmek günü geri verirdi ama başlamış sezonun penceresi canlı bir
  sözleşmedir — `season.config › sezonGuncellemeAlanlari` başlamış sezonda yalnız başlık + paket anahtarını geçirir. Mühürlü mekanizmayı
  delmek yerine kayıp görünür kılındı; asıl önlem tek komut zinciridir (`seed … --uygula && open … --uygula`, saniyeler).
  **Kalan risk (yönetilen — §11.7 madde 2):** betik zincirsiz ve geç koşulursa sezon gün kaybeder — artık bunu ekrana basar.

### 11.3 · #6 — etiket türetilir, kopyalanmaz (yeni oyuncu metni değil)

`kademeEtiketi` = `seed-season-3.ts › etiket` ve `enrich-season-2-items.ts › etiket` kalıbının kendisi
(`Premium · +600 Gold · 2× REFINEMENT_BOOST_SCROLL`). S3b canlı S3 fikstüründe ölçer: **72** etiket kalıpla harfi harfine aynı,
**28**'i bayat ve hepsi aynı şekilde (eşya eklenmiş, etiket eşyasız kalmış; ör. tier 2 PREMIUM "Premium · +250 Gold" der,
ITM_001 verir → artık "Premium · +250 Gold · 1× ITM_001"). Bugün oyuncuya görünmez (iOS etiketi yalnız Gold'u ≤ 0 kademede basar;
100 kademenin hepsi > 0). Kuru koşu `etiket … kaynaktan farklı 28 (kaynakta bayat)` satırını basar. Gold ve eşya birebir kaldı.

### 11.4 · #7 — detay ve katılım aynı karardan

`gizliHxpEtkinliginiReddet` → takvimde gizli "2X" detayda ve katılımda "yokmuş gibi" **404** (etkin olmayan etkinliğin mevcut cevabı).
iOS bu yolu zaten taşıyor: detay yüklemesi sessizce durur, katılımda mevcut `event.err` toast'ı → yeni metin yok. Diğer tipler kapıdan
geçmez (E3 + mutasyon E3).

### 11.5 · #8 — ALLOW_WRITE uyarısı; DURUM.md açık

`allowWriteUyarisi` (tek kaynak, seed'de) iki betiğin `main()`inde sonucun hemen üstünde: `⚠ ALLOW_WRITE=1 bu betikte YAZDIRMAZ
(S3 kalıbıdır) — bu koşu KURU; yazmak için --uygula.` Runbook okuyucusu farkı artık betikten öğrenir. **DURUM.md imleci (DOKUNULMAZ #10)
bu dalda AÇIK:** şef notu açıkça "DURUM.md'ye dokunma" diyor; imleç iniş hattında güncellenir.

### 11.6 · Nöbet ve test kanıtı

- **Mutasyon:** `tools/nobet/sezon-4-mutasyon.sh` → `tools/nobet/sezon-4-mutasyon-karnesi.txt` — **TUTTU 50 · KAÇIRDI 0 · EŞLEŞMEDİ 0 · DERLENMEDİ 0 ·
  SONUÇ SATIRI 50** (`97223ea`; son kodla baştan koşum, sonda hedeflerde `git diff` boş). M0 taban 49/49 yeşil; **45 kural
  mutasyonu kırmızı**, her biri 49 testin tamamıyla koştu (yarım derleme yok); **3 eşdeğer kontrol** (C1 · N4 · S1c) yeşil;
  **D0** dedektör kontrolü yarım derlemeyi gördü (18/49 — tasarımı gereği). Onarım mutasyonları: #1 N1–N3·N5–N7 · #2 B1–B2 ·
  #3 S6b–S6c · #4 S11–S12 · #5 V1–V4·W1–W2 · #6 L1–L2 · #7 E1–E3 · #8 Y1–Y3 — her biri kendi testini kırıyor (karnedeki
  `kirilan` satırı); ilk turun K1–K4 · S1a–S10 · A1–A4'ü yeni koda taşındı ve tutuyor.
- **İzole testler** (yalnız `npm run test:izole -- … --rootDir <ağaç>`, ana deponun betiği; `.env*` kopyalanmadı, URL basılmadı):
  `tests/faz4/hxp-bos-vaat-kapisi.test.ts` **18/18** · `tests/season/sezon-4-hazirlik.test.ts` **31/31** ·
  `tests/faz4/events.test.ts` **7/7**. Geniş koşu (faz3 · faz4 · season · gun-defteri-nobet · sezon-aktivasyon-kapsami ·
  season-orphan-incident · storefront-guard · olu-buton-yuzeyleri): **21 süit · 363/363**.
  `tests/tme` de katılınca **34 süit · 524/526** — 2 kırmızı `tests/tme/mock-kapsami.test.ts`, bir ÇALIŞMA AĞACI ARTEFAKTI:
  test kökü `process.cwd()` (= ana depo) alıyor ama kendini-atlama `__filename` ağaçtaki kopyayı gösteriyor → ana deponun
  kopyasını mock fabrikası sanıp "0 anahtar" vakumuna düşüyor (ve zaten ağacın değil ana deponun `src`ini tarıyor). Aynı küme
  ana depoda **32 süit · 477/477** yeşil; bu dalın değişikliğiyle ilgisi yok.
  ⚠ Kararsızlık kaydı: `tests/tme`li üç birleşik koşunun birinde `storefront-guard` süiti testlerine BAŞLAMADAN düştü (42
  testi sayılmadı; makine yük ortalaması ~12, paralel oturumlar). Diğer iki tme'li koşuda, tme'siz birleşik koşuda ve iki
  tek başına koşuda 42/42 yeşil; süit `resetDatabase` ile başladığı için önceki süitlerin satırları ona sızamaz. Sebep
  ölçülemedi (o koşunun ham çıktısı saklanmamıştı) — not edildi, gizlenmedi.
- **Tip denetimi (Mac):** `tsc --noEmit -p tsconfig.json` rc=0 · `-p tsconfig.scripts.json` rc=0 · `-p tsconfig.tests.json` rc=0 ·
  eslint (değişen 4 kaynak dosya): 0 hata, 2 uyarı — ikisi de `main`de var (`tickEventScore › now`, `tickSeasonXp › amount`);
  `main`deki üçüncü uyarı (`enrollEvent › now` kullanılmıyordu) bu dalda kapandı (artık kapı onu kullanıyor).

### 11.6b · Nöbetin kendi kusuru — onarım turunda yakalandı

İkinci karne koşusunda V4 "TUTTU" görünüyordu ama satırı `Tests: 18 passed, 18 total` · `kirilan: Test suite failed to run`
diyordu: mutasyon açılış betiğini DERLENMEZ kılmıştı (`: false ? …` dalında TypeScript daralmayı kaybetti — TS18047), sezon-4
süiti hiç koşmadı, boş vaat süiti koştu, çıkış kodu kırmızı → koşucu "TUTTU" yazdı. İlk sürümün dedektörü yalnız
`Tests: 0 total`a bakıyordu; iki süitten birinin düşmesi onun kör noktasıydı (*"derlenmeyen mutasyon kanıt DEĞİLDİR"* —
bir seviye derinde). `05ccc6a`: dedektör artık toplam 0 · "Test suite failed to run" · toplam < M0 tabanı şartlarının
herhangi birinde DERLENMEDİ der; kendisi **D0** kontrolüyle ölçülür (yalnız açılış betiğine tip hatası → "dedektör gördü"
beklenir). V4 derlenen eşdeğeriyle (`sezon.endsAt <= simdi && sezon.status === 'ACTIVE'`) değişti. Eski karneler tarandı:
ilk tur (30 test) ve onarım koşu-1 (47 test) satırlarının hepsi tam toplamla koşmuş — yarım derleme yalnız V4'teydi.
İkinci küçük kusur (`5d3d540`): özet `grep -c 'TUTTU'` bütün dosyayı sayıyordu; D0'ın kural metni o kelimeyi taşıyınca sayaç bir
fazla yazacaktı. Sayaç artık yalnız `bekle=` taşıyan sonuç satırlarını sayar ve `SONUÇ SATIRI` toplamını da basar (o koşu
yarıda durduruldu; karne baştan koşuldu).

### 11.7 · Açık kalan

1. **DURUM.md imleci** (#8a) — şef notu gereği dokunulmadı; iniş hattının işi.
2. **Zincirsiz ve geç koşulan seed** (#5'in yapısal yarısı) — pencere mühür gereği kaydırılmaz; betik kaybı ⚠ ile basar, runbook
   tek komut zincirini verir. Bu bir hata değil, bilinçli sınır.
3. **Canlı S3'ün 28 bayat etiketi** (önceden vardı, veri borcu) — oyuncuya görünmez (100 kademenin hepsinde Gold > 0; iOS etiketi
   yalnız Gold ≤ 0'da basar), yani oyuncunun gördüğü bir sayı yanlış DEĞİL. Düzeltmesi canlı yazım ister (açık onay · T20 PARK);
   bu dalda yalnız S4'e TAŞINMASI kesildi.
4. **Ortam (bu dalın kodu değil):** `tests/tme/mock-kapsami` çalışma ağacından `--rootDir` ile koşunca kendini tarar (kök =
   `process.cwd()` = ana depo) — nöbet ağaç-dostu değil, ayrı kalem. `storefront-guard` 1/3 birleşik koşuda süit düzeyinde düştü
   (yük ~12). Yerelde 11 yetim `chw-test-izole-*` veritabanı var (koşturan süreçleri yok; biri durdurulan karne koşu-3'ün
   olabilir) — kime ait olduğu ayırt edilemediği için SİLİNMEDİ.
