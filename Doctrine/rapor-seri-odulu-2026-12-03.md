# RAPOR — KOL S-seri · günlük seri ödülü günün ilk zincirine (2026-12-03)

Dal `fix/seri-odulu-ilk-yurutme` · worktree `.claude/worktrees/seri-odulu` · taban `main` = `989569a`
(canlıdaki kod). Push yok, deploy yok, canlıya yazım yok, yeni oyuncu metni yok.

## 0 · Oyuncu diliyle

Seri sayfası her gün "Yarınki zincir: +NK P1X" diye söz veriyor. Kodda bir tuzak vardı:
o gün önce **sinyali UYGULA**'ya basıp sonra LFA'da zincir kapatan oyuncu, o günün seri
ödülünü **hiç almıyordu** ve kimse ona bir şey söylemiyordu. Activity'nin kendi sırası
(önce sinyal, sonra LFA) bu tuzağa her gün düşürüyordu. Artık sıra fark etmiyor: günün
**ilk LFA zinciri** ödülü öder, önce ne yapılmış olursa olsun. Günde bir kez, fazlası yok.

Canlıda ölçtüm (yalnız okuma): 2 Aralık'tan beri **1 oyuncu-gün** bu yüzden ödenmedi,
yaklaşık **1.000 P1X**. Telafi betiği hazır ama çalıştırmadım: canlıya para yazmak Reader'ın
"evet"ini ister.

**MONEY IN bağı:** doğrudan gelir değil; merdivenin 1. basamağı (sessiz kayıp) ve 4. basamağı
(bağ). Günlük sinyal kampanyasının vaadi "her gün uygula, seriye sayılsın" — ilk gününde sözünü
tutmayan bir ödül, geri dönüşü (gelir formülündeki Tekrar terimi) kemirir.

## 1 · Niyet kanıtı (uygulamadan önce)

- `docs/SISTEM-KARTI-GUNLUK-SINYAL-STREAK.md` §3: LFA zinciri → "günün ilk zincirinde günlük P1X";
  "Sinyal uygulamak → 'REACTION' — zincir sayacına ve günlük P1X'e **dokunmaz**". Eski kod dokunuyordu
  (ödülü öldürerek).
- REACTION çağrı yerlerinin yorumları: elle kapatma (`activeMission.service.ts`) ve Daily Challenge
  (`daily-challenge.service.ts`) "seri günü işlenir ama ZİNCİR ödülü işlenmez … Zincir bonusu LFA'nın";
  sinyal (`mission.service.ts#sinyaliSeriyeSay`) "günde +1 seri, zincir sayacına ve günlük P1X'e
  dokunmaz". Amaç REACTION'a ödeme yaptırmamaktı, LFA'nınkini silmek değil.
- Ekranın vaadi: iOS `StreakHubView.tomorrowRewardPreview` → "Yarınki zincir: +NK P1X" (N = seri+1).
- Reader 2026-12-02: "merge et sayılsın" (sinyal seriye sayılır) — ödülün sinyale bağlanması değil.
- İçerik çapaları `kayit-salonu.icerik.ts`: "`isFirstChainOfDay` ilk EXECUTE'ta true olur";
  `av-defteri.icerik.ts`: hak "günde bir kez" `isFirstChainOfDay`tan doğar.

Kart başka bir niyet söylemiyor; uygulanan niyet kartınkidir.

## 2 · Kök ve çözüm

**Kök (`mission.progress.service.ts#recordActivity`):** "günün ilk zinciri" bayrağı seri dalından
türüyordu — "dün aktif" ve "boşluk" dallarında `type === 'EXECUTE'`, "bugün zaten aktif" dalında
**hiç** true olmuyordu. REACTION'lar `lastActiveDate`i bugüne çektiği için REACTION'la açılan günün
ilk EXECUTE'u "aynı gün" dalına düşüyor, `if (isFirstChainOfDay && rewardEligible)` hiç açılmıyordu.

**Çözüm:**
```ts
const bugunZincirVardi = ayniGun && progress.dailyChainCount > 0;
const isFirstChainOfDay = type === 'EXECUTE' && !bugunZincirVardi;
```
`dailyChainCount`/`dailyChainDate` zaten "bugünün zinciri"ni tutuyordu (REACTION yeni günde 0'a
kurar, aynı gün dokunmaz; EXECUTE artırır). Seri dalları aynen; tutar aynı (REACTION seriyi zaten
bugüne taşıdığı için `newStreak` iki sırada da aynı sayı → vaat `(seri+1)K` ile birebir).

**Çifte ödeme (doğrulandı):** `idempotencyKey: streak-daily:<user>:<gün>` fasadda
`createMany skipDuplicates` ile sahipleniliyor; aynı gün ikinci ödeme replay olur, para oynamaz
(test S6). **Bulunan ek kusur:** replay olan çağrının cevabı yine "+N" diyordu (istemci "daily streak
bonus +N P1X" hapını o alandan çiziyor). Artık replay'de `dailyP1xReward = '0'` +
`logger.warn('streak.dailyReward.replayed')`. Olağan akışta bu dala girilmez (aynı işlem sayacı 1'e
çeker); savunma katmanı.

**Yan etkiler (ölçülü):** `isFirstChainOfDay` artık REACTION'la açılan günlerde de doğru (true)
geliyor. iOS'ta bu alanı KOD olarak okuyan tek yer `LFAOmegatsuResultHost` (günlük bonus hapı,
mevcut metin "daily streak bonus"); Av Defteri ve Kayıt Salonu onu yalnız yorumda anıyor, okumuyor
(grep, `CryptoHighway/` altı). Sunucuda başka okuyucu yok (`lfa.socket.ts` yalnız iletir). LFA
mekaniğine (combo/drop/tier/skor) temas yok. Para etiği: ödül oynanarak kazanılır, satılmaz.

**Nöbet sıkılaştırma:** `tests/mission/streak-reward-facade.test.ts` "MemoryCore yoksa sıfırla"
iddiası blok genelinde `dailyP1xReward = '0'` arıyordu; replay dalı ikinci bir eşleşme doğurduğu için
iddia o daldaki sıfırlama silinse de yeşil kalacaktı. Artık sıfırlama eksik-çekirdek dalının
kendisinde aranıyor.

## 3 · Testler ve mutasyon

| Süit | Ne çiviler | Sonuç |
|---|---|---|
| `tests/mission/seri-odulu-ilk-yurutme.test.ts` (yeni, 9) | S1 REACTION→EXECUTE = 1 · S1b üç REACTION sonra EXECUTE = 1 · S2 EXECUTE→REACTION→EXECUTE = 1 · S3 EXECUTE→EXECUTE = 1 · S4 ertesi gün yeniden 1 (EXECUTE ile de REACTION ile de açılan gün) · S5 misafir 0, seri ilerler · S6 anahtar çifte ödemeyi keser, replay "0" · S7 seri sayacı aynı | 9/9 yeşil |
| `tests/scripts/telafi-seri-odulu.test.ts` (yeni, 3) | kuru koşu tek satır yazmaz + 7 atlama sebebi · `--uygula` aday başına bir ödeme · ikinci koşu/bayat plan para oynatmaz | 3/3 yeşil |
| İlgili 32 süit (seri/sinyal/zincir/TP-SL/içerik çapaları/kart) + 2 yeni | regresyon | **34/34 süit · 659/659** |

Saat: yeni süitte yalnız `Date` sahte (öğlen UTC'ye sabit); zamanlayıcılar gerçek — gün sınırı
zamanlamaya bırakılmadı.

**Mutasyon sınavı** `tools/nobet/seri_odulu_mutasyon.py` → karne
`tools/nobet/seri-odulu-mutasyon-karnesi.txt`: **19/19 kırmızı, 2/2 kontrol yeşil**, derlenmeyen yok.
Ödül kuralı 11 (M1 eski kural · M2 sayaç sökümü · M3 taban commit'in dosyası · M4/M5 ikinci zincir ·
M6 tarih sökümü · M7 anahtar günü kaybeder · M8/M9 uygunluk · M10 replay sıfırlaması · M11 anahtar
biçimi); telafi 8 (T1/T2 kuru koşu kapısı · T3/T4 uygunluk · T5/T6 tutar · T7/T8 ödenmiş/telafi
edilmiş gün).

**Tip kapısı (Mac):** `tsc --noEmit` (src) 0 · `-p tsconfig.tests.json` 0 · `-p tsconfig.scripts.json` 0.

**Kararsız test (değişikliğe bağlı değil):** `tests/user/user.bid.test.ts` "rejects a bid" ilk toplu
koşuda bir kez 404 ile düştü. Sonra worktree'de tek başına 7/7, aynı sırayla 9 süit 393/393, son toplu
koşu yeşil; taban `main`de 3/3 yeşil (tek başına · 32 süitlik toplu · aynı sırayla 9 süit). Dağılım:
4 worktree koşusunda 1 düşüş. Sıra bağımlılığı değil (düştüğü sırayla yeniden koşunca yeşil). Ayrı kalem.

## 4 · Canlı ölçüm (yalnız okuma)

Betik `tools/prod-yaz/seri-odulu-kayip-oku.js`: bütün okumalar tek işlemde, ilk ifade
`SET TRANSACTION READ ONLY`, kip ölçülüyor (`on` değilse durur); yalnız `findMany` + `SELECT`;
kimlik basılmaz. Önce sunucu durumu okundu: dist 2026-12-03 02:37Z, `sinyaliSeriyeSay` canlı (4),
`bugunZincirVardi` yok (eski kural canlı). Sinyal→REACTION `cb5b15b` ile geldi; 2026-12-02 canlısı
`df40d9a` onu içeriyor.

Ham çıktı (2026-12-03T04:31Z):
```
SERİ ÖDÜLÜ KAYBI — SALT OKUR · sunucu saati 2026-12-03T04:31:33.538Z
[kip] transaction_read_only = on
[çapraz · bugün] LFA günlük satırlı oyuncu 1 · bugün dailyChainCount≥1 1 · kesişim 1

== ANA PENCERE (kolun sorusu) · 2026-12-02 → 2026-12-03
[vakum] LFA günlük satırı 2 · oyuncu 1 · STREAK_DAILY_REWARD satırı 1 · ödüllü ama LFA günlük satırı yok 0
  2026-12-02: zincirli 1 · ödenmiş 0 · ÖDENMEMİŞ-UYGUN 1 (tutar tahmini 1.000 P1X, tutarı belirsiz 0) · uygunsuz {} · MemoryCore yok 0
  2026-12-03: zincirli 1 · ödenmiş 1 · ÖDENMEMİŞ-UYGUN 0 (tutar tahmini 0 P1X, tutarı belirsiz 0) · uygunsuz {} · MemoryCore yok 0
TOPLAM: zincirli oyuncu-gün 2 · ödenmiş 1 · ÖDENMEMİŞ-UYGUN 1 · tahmini tutar 1.000 P1X (+ tutarı belirsiz 0 oyuncu-gün) · ödenmemiş-uygunsuz {} · ödenmemiş-MemoryCore-yok 0 · gün sayısı 2
  [sebep] 2026-12-02 · seri tahmini 1 · sinyal pozisyonu açılışı ilk zincire göre -14 dk · elle kapatma 755 dk · mühür günü: sonraki mühür üstüne yazmış (bilinmez)
[sebep özeti] REACTION izi ilk zincirden ÖNCE 1 · sonra 0 · zamanlı iz yok 0 (eksi dk = zincirden önce)

== BAĞLAM PENCERESİ (kolun sorusu DIŞI, yalnız büyüklük) · 2026-08-22 → 2026-12-01
[vakum] LFA günlük satırı 38 · oyuncu 16 · STREAK_DAILY_REWARD satırı 30 · ödüllü ama LFA günlük satırı yok 0
TOPLAM: zincirli oyuncu-gün 38 · ödenmiş 30 · ÖDENMEMİŞ-UYGUN 0 · tahmini tutar 0 P1X (+ tutarı belirsiz 0 oyuncu-gün) · ödenmemiş-uygunsuz {"o-gun-misafirdi":1,"misafir":7} · ödenmemiş-MemoryCore-yok 0 · gün sayısı 28
```

**Okuma:** kayıp 1 oyuncu-gün, ~1.000 P1X (o günkü seri 1 × 1000). Mekanizma canlıda görüldü:
ödenmeyen günde sinyal pozisyonu ilk LFA zincirinden 14 dk **önce** açılmış. Eski REACTION kaynağı
(elle kapatma, 2026-08-11'den beri) 2026-08-22 → 12-01 arasında uygun kayıp üretmemiş (ödenmeyen
8 günün 8'i misafir). Kayıp sayısı düzeltme canlıya inene kadar büyüyebilir — telafi betiği bunu
yakalar (idempotent).

## 5 · Telafi (HAZIR, KOŞULMADI)

`scripts/telafi-seri-odulu.ts` — ölçüt salt-okur sayımla aynı; tutar o günkü seriden, belirsizse
ödemez (uydurmaz); uygunluk tek kaynaktan (`isDailyStreakRewardEligible`) + bot + "o gün misafirdi" +
MemoryCore. Kuru koşunun okumaları da `SET TRANSACTION READ ONLY` işleminde. Yazım fasaddan:
`STREAK_DAILY_REWARD` · source `SYSTEM` · havuz `MAIN` · açıklama asıl ödülle aynı biçim (yeni
oyuncu metni yok) · anahtar `streak-daily-telafi:<user>:<gün>`.

Sıra (deploy'dan SONRA, sunucuda): `npx tsx scripts/telafi-seri-odulu.ts` (kuru: aday listesi,
kısaltılmış kimlik) → Reader evet derse `npx tsx scripts/telafi-seri-odulu.ts --uygula`. Bugünkü
ölçümle beklenen: 1 aday, 1.000 P1X. Deploy'dan sonra koşmak, eski kuralın son gününü de kapsar.

## 6 · Emin olduklarım / olmadıklarım

- **Eminim (mekanizma):** kök kod okumasıyla, düzeltme 9 test + 11 mutasyonla, canlı tezahür sıra
  kanıtıyla (−14 dk) doğrulandı.
- **Eminim:** canlıya hiçbir şey yazılmadı (işlem kipi `on` ölçüldü; betikte yalnız okuma).
- **Emin değilim — yönetimi:** "o gün EXECUTE var" vekili (LFA günlük satırı) yalnız bugün için gerçek
  sayaçla çapraz doğrulandı (1 = 1); eski günler için vekil. Tutar tahmini "seri o günden bugüne
  kırılmadı" varsayımına dayanıyor; varsayım tutmazsa betik o günü ödemiyor ("tutar-belirsiz").
  "O gün uygun" bugünkü `isVerified`le yaklaşıklanıyor.
- **Bilmiyorum:** etkilenen tek oyuncunun kim olduğu (kimlik basılmadı; Reader'ın kendi/marka hesabı
  olabilir).

## 7 · Dosyalar (dal `fix/seri-odulu-ilk-yurutme`)

- `src/features/mission/mission.progress.service.ts` — kural + replay cevabı
- `tests/mission/streak-reward-facade.test.ts` — nöbet sıkılaştırma
- `tests/mission/seri-odulu-ilk-yurutme.test.ts` — yeni süit
- `tests/scripts/telafi-seri-odulu.test.ts` — yeni süit
- `scripts/telafi-seri-odulu.ts` — telafi (kuru koşu varsayılan)
- `tools/prod-yaz/seri-odulu-kayip-oku.js` — salt-okur canlı sayım
- `tools/nobet/seri_odulu_mutasyon.py` + `tools/nobet/seri-odulu-mutasyon-karnesi.txt`
- `docs/SISTEM-KARTI-GUNLUK-SINYAL-STREAK.md` — §3 kural çapası + §4.9
- `Doctrine/rapor-seri-odulu-2026-12-03.md` — bu rapor

**DURUM.md imleci:** paralel kollar çakışmasın diye bu dalda yazılmadı; şefin birleştirmesinde
eklenecek satır: *"S-seri: günlük seri P1X'i günün ilk zincirine, olay sırasından bağımsız —
`fix/seri-odulu-ilk-yurutme`; canlı kayıp 1 oyuncu-gün ~1.000 P1X; telafi Reader evet'i bekler."*
