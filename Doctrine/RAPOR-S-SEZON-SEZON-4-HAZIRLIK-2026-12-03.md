# RAPOR — Kol S-sezon · Sezon 4 hazırlığı + "2X HIGHWAY PASS XP" boş vaat kapısı

> **Tarih:** 2026-12-03 · **Dal:** `fix/sezon-4-hazirlik` (taban `main` 989569a) · **Çalışma ağacı:** `.claude/worktrees/sezon-4`
> **Canlıya:** yalnız OKUMA (tek `SET TRANSACTION READ ONLY` işlemi). **Yazım YOK · push YOK · deploy YOK · merge YOK.**
> **Betikler canlıda KOŞULMADI.** Yeni oyuncu metni YAZILMADI. LFA'ya dokunulmadı.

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
| Kademe | 50 × 2 = 100 satır, **canlı S3'ten birebir** (Gold · item · etiket); `xpPerTier` 400 / `maxTier` 50 tek kaynaktan (`season.config`) |
| Doğum | SCHEDULED + `active:false` (KARANLIK); devir işi ≤1 dk'da ACTIVE yapar; görünürlük `open-season-4.ts` |
| Premium | Anahtar **yalnız** `--premium-pack-key season_4__premium_pass` verilirse **ve** zincir (paket active + Apple ürünü ACTIVE NON_CONSUMABLE) satılabilirse yazılır. Yoksa **yalnız ücretsiz şerit**: `getSeasonHome › visibleTiers` PREMIUM'u gizler, `premiumPurchasable` false. PREMIUM satırları yine yazılır → anahtar sonradan bağlanınca şerit görünür, kazanılmış kademeler geriye dönük açılır |
| İkinci koşu | **no-op** — ikinci sezon doğmaz, pencere kaymaz, kademe/bayrak değişmez. Tek istisna: anahtarsız açık sezona satılabilir premium bağlamak (yalnız `premiumPackKey`; `sezonGuncellemeAlanlari`nın başlamış sezonda izin verdiği alan) |
| DURDU (hiçbir satır yazılmaz) | bitmemiş başka sezon var · kaynak S3 yok/eksik kademe · katalogda olmayan item kodu · zincirsiz premium · yabancı anahtar · bilinmeyen argüman |
| Yazım | sezon + 100 kademe **tek işlemde** (yarım sezon doğmaz); eşzamanlı ikinci `--uygula` `code @unique`te düşer → ZATEN_VAR |

### `scripts/open-season-4.ts`
`npx tsx scripts/open-season-4.ts [--uygula]` — `open-season-3.ts` kalıbı, iki bilinçli fark:
1. **premium ön koşulu yalnız anahtar VARSA** (S3'te her zaman şarttı → Free-only S4 hiç açılamazdı; mutasyon A1 bunu ölçer).
2. **"zincir boşluğu ≤ 60 sn" yerine "çakışma yok":** penceresi kesişen başka açık sezon varsa açılmaz; boşluk bilgi satırı.

### Kuru koşu çıktısı (örnek — izole yerel DB, canlı S3 fikstürüyle; tarihler koşu anına göre değişir)
```
$ npx tsx scripts/seed-season-4.ts
== KURU KOŞU — hiçbir şey yazılmaz (yazmak için --uygula) ==
kaynak        : season_3 (ENDED) · bitti 2026-10-18T21:13:02.132Z · sezonsuz geçen 45.3 gün
sezon         : season_4 · SCHEDULED · active=false (KARANLIK — açılış open-season-4.ts)
başlık        : HIGHWAY PASS — SEASON 4   (oyuncu görür: "SEASON 4")
pencere       : 2026-12-03T04:30:50.280Z → 2027-01-02T04:30:50.280Z (30 gün; başlangıç = bu koşu)
xpPerTier     : 400 (kaynak 400) · maxTier 50
FREE şerit    : 50 kademe · 7800 Gold · 3 itemli kademe
PREMIUM şerit : 50 kademe · 17400 Gold · 34 itemli kademe — GİZLİ (premiumPackKey yok)
premium       : YOK → yalnız ücretsiz şerit; premiumPurchasable=false
item kodları  : 15 kod katalogda doğrulandı (ITM_001 · … · ITM_015 · REFINEMENT_BOOST_SCROLL · REFINEMENT_COPY_SCROLL)
KURU KOŞU bitti — hiçbir şey yazılmadı. Yazmak için aynı komuta --uygula eklenir.
SONUÇ: PLAN

$ npx tsx scripts/open-season-4.ts --uygula        (seed --uygula'dan hemen sonra)
  OK    ödül şeridi          FREE 50/50 (7800 Gold) · PREMIUM 50/50 (17400 Gold)
  OK    premium              premiumPackKey YOK → yalnız ücretsiz şerit; PREMIUM gizli, premiumPurchasable=false (ölü buton yok)
  OK    çakışma yok          penceresi kesişen başka açık sezon yok
  EKSİK açılış bayrağı       status=SCHEDULED active=false · pencere …
  bilgi: season_3 bitişinden Sezon 4 başlangıcına 45.3 gün (bilinçli; zincir kuralı uygulanmaz)
== AÇILDI: season_4.active = true ==
SONUÇ: ACILDI

$ npx tsx scripts/seed-season-4.ts --uygula        (İKİNCİ koşu)
season_4 ZATEN VAR — status=ACTIVE active=true · … · premiumPackKey=YOK
İkinci koşu: hiçbir şey yazılmadı (no-op). Pencere, kademeler ve bayrak olduğu gibi.
SONUÇ: ZATEN_VAR
```

---

## 3 · Testler (yalnız `npm run test:izole`)

**`tests/season/sezon-4-hazirlik.test.ts` — 20/20** (kaynak = canlı S3 fikstürü `tests/season/fixtures/sezon-3-kademeler-canli-2026-12-03.json`):
seed → `getSeasonHome` **available:true**, `season.code=season_4`, **50 kademe (yalnız FREE)**, `hasPremium` ve
**`premiumPurchasable` false (anahtar yokken)**, günlük kota var · **`tickSeasonXp` aktif sezona yazıyor** (LOGIN → 100 HXP,
olay sezon 4'te) · **ikinci koşu no-op** (sezon/kademe sayısı, pencere, `updatedAt` aynı; ikinci açılış ZATEN_ACIK) ·
pencere = koşu anı, S3 bitişine zincirlenmez · 100 kademe canlı S3 ile birebir · DURDU kapıları D1–D4 · premium P1–P3 ·
açılış çakışması O1 · argümanlar.

**`tests/faz4/hxp-bos-vaat-kapisi.test.ts` — 10/10:** Y1 sezon yok → "2X" yok, turnuva + kupa durur · Y2 açık sezon →
görünür · Y2b SCHEDULED ama açılmış sezon sayılır · Y3 karanlık (active:false) sezon sayılmaz · Y4/Y4b pencere
kesişmiyorsa gizli · Y5 `SEASON_ENABLED` kapalı oyuncuya gizli · Y6 RECENT'te yalnız gerçekten sezonla kesişen geçmiş tur.

**Mutasyon:** `tools/nobet/sezon-4-mutasyon.sh` → `tools/nobet/sezon-4-mutasyon-karnesi.txt` — **TUTTU 22 · KAÇIRDI 0 ·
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
  artık onu okur) · `hxpPenceresiyleKesisir()` (saf) · `acikSezonPencereleri()` (`active:true` sezonlar).
- `events.service.ts › getEventCalendar`: HXP çarpan etkinliği yalnız **açılmış bir sezonun penceresiyle kesişiyorsa**
  ve oyuncu için **`SEASON_ENABLED` açıksa** listelenir. Diğer tipler dokunulmadan geçer; sezon sorgusu yalnız listede
  HXP etkinliği varsa atılır. **Yeni metin yok** — boş raf iOS'un mevcut boş-raf satırıyla çizilir.
- Dokunulmayan: `getEventDetail` / `enrollEvent` / ödeme / devir işi. Detaya giden iki iOS yolu (takvim kartı ve
  `PulseLedger.liveEventJoin`) aynı takvim verisinden beslendiği için kapı ikisini birden kapatır.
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
- **`/health` season bloğu:** "ŞU AN AKTİF SEZON YOK" biter; ama premiumsuz açılışta ilk ağır bulgu
  **"season_4: premiumPackKey YOK — premium şerit satılamaz"** olur → `season: issues` (üst durum `degraded`). Bu DOĞRU
  sinyaldir (sezonluk gelir kapısı hâlâ kapalı); `ok` için premium zinciri gerekir. Kalkan (storefront) premiumsuz sezonu
  ihlal saymaz (C1.8 kendi yazılı kararı).
- **Sonraki boşluk:** Sezon 4 ~30 gün sonra biter. Sezon zinciri nöbeti bitişe 7 gün kala "ARDIL SEZON YOK"u ağırlaştırır;
  kapı da o boşlukta "2X"i otomatik gizler.

---

## 8 · Eminim / emin değilim

**Eminim (mekanizma):** canlıda görünen sezon yok, `season_4` yok, S3 sonrası HXP 0 (salt-okur ölçüm) · sezonsuz "2X"in
etkisi sıfır (`tickSeasonXp` erken dönüşü) · betikler kuru koşuda yazamaz (READ ONLY + PLAN dönüşü; S1a/S1b/S1c) ·
ikinci koşu no-op (S6 + S4 mutasyonu) · premiumsuz açılışta PREMIUM gizli ve satın alınamaz (S4/S5 + S3 mutasyonu) ·
kapı yalnız HXP tipini süzer (Y1 + kontroller).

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
| (bu) | `docs(S-sezon): rapor` |
