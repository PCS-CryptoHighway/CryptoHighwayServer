# SİSTEM KARTI — DAILY SIGNAL + DAILY STREAK

> Tek kaynak. Üç sütun: **NİYET** (Reader'ın sözü, kaynaklı) · **KOD GERÇEĞİ** (çapalı:
> `dosya#sembol`) · **BOŞLUK** (ikisinin arası). Çapalar `tests/docs/sistem-karti.test.ts`
> nöbetiyle sınanır: bir sembol silinir/yeniden adlandırılırsa nöbet kırmızı yanar ve bu kart
> güncellenir. Satır numarası YOK (satır çürür, sembol çürümez).
> Son ölçüm: 2026-12-02 · canlı sunucu `df40d9a` · App Store 1.3 (build ~397).

## 1 · NİYET (Reader)

- **Streak'in amacı** — `Doctrine/TRUE_MIND_EDUCATION.md` §11 "DAILY TRUE MIND EDUCATION STREAK
  (The Reader'ın kararı)": günlük görev → streak → momentum → hız → zihinsel seviye → rozet ve lig.
- **Daily Signal'in amacı** — 2026-12-02 video metni: *"Çeyrek dakikalık bir görev… 5 yıl boyunca
  HER GÜN … 'Bir adet tıklamak.' Sadece tıkla ve uygula."* Her gün bir gerçek tık.
- **Kararlar (2026-12-02)**: (1) sinyal değiştiyse Uygula pozisyonu çevirir, değişmediyse GÜNÜ
  MÜHÜRLER; (2) sinyal uygulamak TME streak'ine SAYILIR ("merge et sayılsın"); (3) sinyali Reader
  her gün PANELDEN yazar, otomatik üretici yok; (4) sitede "Bugünün Sinyali" kartı → App Store;
  sitenin tasarımı dokunulmaz; (5) X + 4 platform video robotun işi (kapsam dışı).

## 2 · DAILY SIGNAL — KOD GERÇEĞİ

**Yazım (Reader, her gün):** Sinyal Paneli `/admin/intel/panel` → "Yeni sinyal yayınla" →
`src/features/mission/mission.service.ts#createSignal` (yeni satır, yeni `createdAt`) → tur
kurulur `src/features/mission/mission.cycle.service.ts#ensureSignalCycleForSignal` → takip eden
oyunculara bildirim (`src/features/mission/mission.service.ts#sinyalTakipcileri`: açık oturum YA DA en az
bir günlük mühür — satıp nakitte bekleyen de duyar) + `signal:update` yayını. "Mevcut sinyali güncelle" =
`src/features/mission/mission.service.ts#updateCurrentSignal` — yayın tarihini DEĞİŞTİRMEZ.
Panel tazeliği yayın anından okur ve bugün yazılmadıysa uyarır
(`src/features/mission/intel-panel.html.ts#panelHtml`).

**Açıklama ↔ sepet/yön kapısı (2026-12-03):** panel formu "Bağlan"da yayındaki metinle (EN + TR)
dolar; sepet ya da yön değişip metin kalırsa yazım 400 ile REDDEDİLİR ve sebep satır satır söylenir
(`src/features/mission/intel-panel.route.ts#celiskiHatalari` — güncellemede gönderilen ∪ yayındaki ∪
kayıtlı TR denetlenir). Saf denetim `src/features/mission/sinyal-aciklama-tutarlilik.ts#aciklamaCeliskileri`
yalnız BEYAN biçimlerini iddia sayar (`BTC/ETH/SOL 50/30/20` · `lens on BTC.` · `BTC üzerinde … merceği` ·
`Direction:` / `Yön:`); serbest cümle iddia değildir. Servis kapısı (EN, Firebase `/intel` yolu da):
`src/features/mission/mission.service.ts#createSignal` · `src/features/mission/mission.service.ts#updateCurrentSignal`
→ `SIGNAL_DESCRIPTION_CONFLICT`; tek başına kilit (`executeAllowed`) değişimi denetlenmez. Sunucu metni
EZMEZ ve TÜRETMEZ — açıklamayı sepetten türeten tek yer korpus betiğidir (`scripts/uret-mission-korpusu.ts`).

**Okuma:** oyun `src/features/mission/mission.service.ts#getCurrentSignal` (createdAt desc) ·
site `src/features/app/gunun-sinyali.ts#okuGununSinyali` → kart
`src/features/app/gunun-sinyali.ts#gununSinyaliKarti` (bayatsa tarihle söyler; okunamazsa kart yok).

**Tur kimliği = sepet + YÖN:** `src/features/mission/mission.cycle.service.ts#signalHashOf` ·
`src/features/mission/mission.cycle.service.ts#yonAnahtari` (ATTACK=SHORT, REINFORCE=LONG). Tur
devri advisory lock ile tek açık tur garantili.

**Uygula (oyuncu):** `src/features/mission/mission.service.ts#executeSignal`
1. Kapı: `src/features/mission/mission.service.ts#checkExecuteGate` (executeAllowed · BLOCK kuralı).
2. Tur bugünün sinyalinden: değiştiyse oyuncunun sinyal pozisyonları kapanır, bugünkü yönde açılır
   (`ROTATED_TO_NEW_SIGNAL`); eşleme `src/features/mission/mission.service.ts#reconcileSignalPositions`.
3. Hiçbir şey açılmadıysa GÜN MÜHÜRÜ: `src/features/mission/mission.service.ts#gunlukSinyalMuhru`
   → `DAILY_SEALED` (günün ilk basışı) · `ALREADY_SEALED_TODAY` (aynı gün tekrar). Alan
   `UserMissionProgress.lastSignalSealDate`, koşullu tek UPDATE (N eşzamanlı basış = tek mühür).
4. Streak'e sayar: `src/features/mission/mission.service.ts#sinyaliSeriyeSay` (üç başarı dalı).
5. Ödül olayı yalnız pozisyon açılınca (`SIGNAL_APPLIED` → tek seferlik görev).
6. "Sinyal çalıştı" bildirimi (`signal_executed`) yalnız gerçek eylemde (2026-12-03, V2):
   pozisyon açıldı/büyüdü ya da günün ilk mührü (düşen sembol yoksa) —
   `src/features/mission/mission.service.ts#sinyalCalistiBildir`. Boş basış (ALREADY_SEALED_TODAY) sessiz.
   Mühürsüz büyütme dalı: hedef `src/features/mission/mission.cycle.service.ts#computeTargetForUser`
   (BARBELL: (bakiye + sinyal teminatı) × %90), fark `src/features/mission/mission.service.ts#increaseMissionEnergy`
   ile bakiyeden teminata geçer (`SCALED_WITH_NEW_BALANCE`). Teminat net servette sayılır:
   `src/features/p1xelScore/p1xelScore.service.ts#calculateCurrentNetWorth`.

**Satış günü ve nakit (2026-12-03):** panel nakdi `USDT` yazar (1.3 ekranı yalnız bunu "CASH" çizer). Nakit HAM
sembolden, tek yerden tanınır: `src/features/mission/sinyal-nakit.ts#nakitMi`. Sepette coin yoksa (panel "Hepsini
sat") oyuncunun Uygula basışı sinyal pozisyonlarını kapatır (`SOLD_ALL`, "All signal positions have been closed."),
günü mühürler, seriye sayar. O basış pozisyon kapatmadıysa günün mührüdür
(`src/features/mission/mission.service.ts#muhurCevabi`) — açık oturum tek başına satış sayılmaz. Fiyat beslemesi
karanlıkken pozisyon kapanmaz → 503, gün mühürlenmez. Karma sepette (BTC 50 + USDT 50) nakde emir açılmaz, payı
bakiyede kalır. Yön yalnız satış günü boş kalabilir; yönsüz alımı panel Türkçe sebeple reddeder.

**iOS 1.3:** `action` serbest metin; tanımadığı eylemi (DAILY_SEALED) sunucu mesajıyla sade kutuda
gösterir. Mesajlar Reader onaylı: "Today's signal applied. Your positions already follow it — day
sealed." · "You already applied today's signal. Come back tomorrow."

## 3 · DAILY STREAK — KOD GERÇEĞİ

**Tek sayaç:** `src/features/mission/mission.progress.service.ts#recordActivity` (UTC gün; dün
aktifse +1, bugün zaten aktifse aynı, arada boşluk varsa 1'e döner + kırılma kaydı). Kırılmayı hangi
eylem yazarsa yazsın ölen serinin zincir sayısı da biter (2026-12-03): rekor kalır, sayaç yeni serinin
ilk LFA zinciriyle 1'den başlar (önce REACTION gelirse o ana dek 0).
**Neyle artar (yalnız gerçek eylem — uygulamayı açmak SAYILMAZ):**
- LFA Omegatsu zinciri → `'EXECUTE'` (`src/features/lfa/lfa.socket.ts`) — günün ilk zincirinde
  günlük P1X: `src/features/mission/mission.progress.service.ts#computeDailyStreakP1xReward`
  (misafire ödenmez: `src/features/mission/mission.progress.service.ts#isDailyStreakRewardEligible`).
  "Günün ilk zinciri" bugünün zincir sayacından okunur, olay SIRASINDAN bağımsız
  (`src/features/mission/mission.progress.service.ts#bugunZincirVardi`, 2026-12-03): önce REACTION
  gelse de günün ilk EXECUTE'u öder; gün başına tek ödeme, anahtar `streak-daily:<user>:<gün>`.
- Elle pozisyon kapatma → `'REACTION'` (`src/features/leverage/activeMission/activeMission.service.ts`).
- Daily Challenge ödülü → `'REACTION'` (`src/features/daily-challenge/daily-challenge.service.ts`).
- **Sinyal uygulamak → `'REACTION'`** (2026-12-02 birleşme) — zincir sayacına ve günlük P1X'e dokunmaz.

**Streak ne verir:** Omegatsu fazında dokunuş çarpanı
`src/features/mission/mission.progress.service.ts#computeStreakOmegatsuMultiplier` · THE ROAD
basamak mühürleri (bayrak `src/features/mission/mission.progress.service.ts#streakMilestonesEnabled`,
tören onayı `src/features/mission/mission.progress.service.ts#ackStreakCeremony`) · okuma
`src/features/mission/mission.progress.service.ts#getProgress`.

## 4 · BOŞLUK (niyet ile kod arası — açık)

1. **Sinyal ancak Reader yazınca değişir.** Yazılmayan gün: oyun eski sinyali gösterir, Uygula
   günü yine mühürler (aynı sinyal); site ve panel bayatlığı TARİHLE söyler. 1.3 oyun içinde
   tarih göstergesi yok (build gerekir).
2. **İlk dokunuşta bir kezlik tur devri:** canlıdaki açık tur Nisan seed'iydi (yönsüz kimlik) →
   2026-12-02 deploy'undan sonra ilk basan oyuncunun sinyal pozisyonları bugünkü sinyale yeniden açılır.
3. **`signalLevel` = SERİ SEVİYESİ** (Reader 2026-12-02: *"ikisi aynı seri levelinin tek olayı streak
   kaçırınca 0'a düşmeden önce seviye düşmesi · bir şey eksiltme · dönüştürücez karar verdikten sonra"*).
   Canlıda GÖRÜNÜR: Signal sekmesindeki "Lv.N" çipi (iOS `SignalStreakBar.swift#levelBadge`). Eski cümle
   "okuyucusu yok (kozmetik)" YANLIŞTI. Bugünkü kod niyetle ayrışıyor: kaçırınca seviye basamak basamak
   düşmüyor (`computeLevel`/`recordActivity` → Lv.1); "önce SLIPPING, günde bir basamak" kuralı MIND LEAGUE'de
   (`tme.service.ts#applyLeagueWalk`) canlı ama çipe bağlı değil. Abonelik yolu: Ultimate (paidTier 4) → Lv.4,
   hiç düşmez; Premium/Pro 14 günlük kısayol. SÖKÜLMEZ — dönüşüm Reader kararı. Tam harita + seçenekler A–D:
   iOS `Doctrine/SERI-SEVIYESI-HARITASI.md`.
4. **Mühür kutlaması yok** — 1.3 DAILY_SEALED'ı sade bilgi kutusuyla gösterir; kutlama sonraki iOS sürümü.
5. **Otomatik paylaşım (X / video)** robotun işi; robotun okuyacağı tek kayıt `getCurrentSignal`
   ile aynıdır.
6. **Canlıdaki 2026-12-02 kaydı çelişkili** (sepet %100 BTC; EN+TR açıklama "BTC/ETH/SOL 50/30/20 …
   SHORT"). Kayıt DÜZELTİLMEDİ — prod yazımı Reader onayı ister. Kapı inince panelden bir sonraki
   "Güncelle"/"Yayınla", metin sepete göre yeniden yazılmadan REDDEDİLİR (bilinçli: çelişki görünür olur).
7. **Aynı sinyalde ikinci basış her zaman mühür DEĞİL** (Reader 2026-12-02: *"değişmediyse GÜNÜ
   MÜHÜRLER"*). Kod: sinyal aynıyken son Uygula'dan sonra bakiyeye P1X girdiyse (LFA ödülü, satın alma…)
   hedef büyür ve basış mühür yerine BÜYÜTME yapar — hedef (bakiye + sinyal teminatı) × %90'a tamamlanır,
   yani son Uygula'dan beri bakiyedeki net artışın %90'ı (BARBELL) pozisyona geçer
   (§2 Uygula adım 6: `computeTargetForUser` → `increaseMissionEnergy`). Canlı kanıt (salt-okur,
   2026-12-02 23:54:34Z): teminat 267.437.803.278 → 4.829.759.309.334; bakiyeden pozisyona
   4.562.321.506.056 P1X (defter WITHDRAW · MISSION_SCALE). Davranış DEĞİŞTİRİLMEDİ — ekonomi kararı
   ölçümün (yetki testi 2); burada yalnız kayda geçti. Oyuncu tarafı: 1.3 taşınan tutarı göstermiyor
   (iOS V1 kolu).
8. **Düşen basışa "günü mühürledin" deniyor.** Uygula'da bir sembol açılamaz/büyütülemezse (ör. fiyat
   beslemesi karanlık → `PRICE_FEED_UNAVAILABLE`) ve başka eylem olmadıysa kod mühür dalına girer:
   cevap DAILY_SEALED ("Your positions already follow it — day sealed."), seri sayılır; oysa pozisyon
   hedefte değil. 2026-12-03 V2'den beri bu basışta bildirim GİTMEZ; cevap ve seri davranışı
   DEĞİŞTİRİLMEDİ (ayrı kalem).
9. **Günün ilk kaydı REACTION olunca günlük P1X ödenmiyordu** (sessiz kayıp). Eski kural "ilk zinciri"
   `lastActiveDate`ten okuyordu; REACTION de onu bugüne çektiği için aynı günün ilk LFA zinciri ödülsüz
   kalıyordu. 2026-12-02 birleşmesiyle (sinyal Uygula = REACTION) Activity'nin olağan akışı — önce
   Uygula, sonra LFA — bunu her gün üretir hâle geldi. Düzeltme dalı `fix/seri-odulu-ilk-yurutme`
   (kural §3'te; canlıya inişi şefin yayın yolunda). Canlı salt-okur ölçüm (2026-12-03T04:31Z, eski kural
   canlıyken; `tools/prod-yaz/seri-odulu-kayip-oku.js`): 2026-12-02'den beri **1 oyuncu-gün** ödenmedi,
   ~1.000 P1X (o gün sinyal pozisyonu ilk zincirden 14 dk ÖNCE açılmış); 2026-08-22 → 12-01 arası uygun
   kayıp 0. Telafi betiği `scripts/telafi-seri-odulu.ts` kuru koşu varsayılan; ödeme prod yazımıdır →
   Reader'ın evet'iyle.
   ⚠ Bu sayım KESİN DEĞİL (onarım 2026-12-03): "o gün misafirdi"yi gün sınırıyla kesiyordu; aynı gün
   önce misafirken oynayıp sonra bağlanan oyuncu "uygun" görünüyordu. İki betik artık TEK kuraldan okur:
   `src/features/mission/seri-odulu-gun-kurali.ts#seriGunuUygunlugu` — misafirlik o günün ilk zincir
   anına göre (`src/features/mission/seri-odulu-gun-kurali.ts#ilkZincirAni`: sıralama satırının doğuşu
   ile en iyi zincirin anından küçüğü). Kesin sayı, bu kuralla deploy sonrası kuru koşudan gelir.

10. **Karma sepette nakit payı — Reader kararı.** Bugün pay bakiyede kalır (BTC 50 + USDT 50 → kullanılabilirin
   yarısı BTC). Kalan coinlere dağıtılsın denirse oyuncu iki kat BTC taşır. 2026-12-03 düzeltmesi tutarı
   DEĞİŞTİRMEDİ (önce 4.500 → sonra 4.500).
11. **Bayat ekrandan basış pozisyonu kapatır, yenisini açamaz** (eski kusur, ayrı kalem; iki sürümde de ölçüldü).
   1.3 sinyali 24 saat bellekte tutar ve dağılımı ekrandaki sepetle yollar. Sinyal değiştiyse Uygula önce eski
   pozisyonları kapatır, dağılımı (`src/features/mission/mission.cycle.service.ts#uygulaOyuncuDagitimi`) SONRA
   denetler → 400 `ALLOCATION_SYMBOL_UNKNOWN`; ekranı yenileyip basan oyuncu "sinyallerin dışında" işareti yer.
   Çözüm: dağılım, pozisyonlar kapanmadan önce denetlenir.

## 5 · KAYNAK HARİTASI (bu kartın dayandıkları)

`Doctrine/TRUE_MIND_EDUCATION.md` §11 · `Doctrine/TME_STREAK_DESIGN_V5.md` (R6 teknik RET) ·
`docs/skill-streak-milestone-2026-08-11.md` · `docs/feature_signal.md` (2026-04, BAYAT: klasör
`src/features/signal/` yok, kod `src/features/mission/`) · hüküm 21.304/21.305 (panel) ·
iOS `CEVAPLAR.md` + `GOREV-GUNLUK-SINYAL.md` (2026-12-02).
