# RAPOR — V2: boş basış bildirimi + net servet teminatı (2026-12-03)

Dal: `fix/sinyal-bildirim-net-servet` (tabanı `main` = `origin/main` = `2b77a45`) · push YOK · deploy YOK ·
prod'a yazım YOK · `.env*` kopyalanmadı · sır basılmadı.
Commit'ler: `57a8ccc` net servet · `d6a401b` bildirim · `70156ed` yorum · `0eabc8b` sistem kartı ·
`5c845df` mutasyon sınavı · bu rapor (`docs(v2): rapor`).

## Oyuncu dilinde

- **Bildirim:** Uygula'ya aynı gün ikinci kez basınca hiçbir şey olmadığı hâlde telefona
  "Sinyal çalıştı · Sinyal hedefine ulaştı" düşüyordu (2 Aralık 21:37:31, TR saati). Artık bu bildirim
  yalnız gerçekten bir şey olduğunda gelir: pozisyon açıldı, pozisyon büyüdü ya da günün ilk mührü vuruldu.
  Boş basışın cevabı zaten ekranda ("You already applied today's signal. Come back tomorrow.").
- **Servet:** pozisyona yatan para (teminat) sunucunun "toplam servet" hesabında yoktu. 4,83 trilyonluk
  BTC pozisyonun saatlik servet kaydında görünmüyordu: 3 Aralık 00:00Z kaydı **536.639.923.260** yazdı,
  pozisyondaki **4.829.759.309.334** yoktu. Artık sayılıyor — açık pozisyonun anlık kâr/zararıyla birlikte.
- **Para kapısı bağı (dürüst):** ikisi de "iddia doğruluğu" (ağırlık merdiveni 2), doğrudan gelir açmaz.
  Bildirim kusuru güveni ve bildirim iznini aşındırır (yalan bildirim → bildirim kapatılır → `Tekrar`
  terimi zayıflar). Servet kusuru **bugün hiçbir ekranda görünmüyor** (aşağıda §5) — değeri ölçüm temeli;
  bu yüzden harcama sayılır, ama sessiz bir veri kusurunu kapatır (merdiven 1-2).

## 1 · Kusur 1 — boş basışta "Sinyal çalıştı" bildirimi

**Kök neden:** `src/features/mission/mission.service.ts` › `executeSignal` bildirimi
(`sendNotificationEventBulk`, `signal_executed`) eylem kontrolünden ÖNCE ve koşulsuz gönderiyordu;
`if (!actionHappened)` mühür dalı ondan sonra geliyordu.

**Canlı kanıt (salt-okur, ham çıktı kol D):** 18:37:25.874Z BTC pozisyonu açıldı → 18:37:25.918Z bildirim
(doğru) · 18:37:31.973Z ikinci basış, pozisyon değişmedi → AYNI bildirim yine `SENT` · 23:54:34.754Z
büyütme → bildirim (doğru).

**Düzeltme (`sinyalCalistiBildir`):**

| Basış | Cevap (`action`) | Bildirim |
|---|---|---|
| pozisyon açıldı | APPLIED_FIRST_TIME / ROTATED_TO_NEW_SIGNAL / REOPENED_AFTER_MANUAL_CLOSE | **gider** |
| pozisyon büyüdü | SCALED_WITH_NEW_BALANCE | **gider** |
| günün ilk mührü, düşen sembol yok | DAILY_SEALED | **gider** |
| aynı gün tekrar (boş basış) | ALREADY_SEALED_TODAY | gitmez (eskiden gidiyordu) |
| mühür dalı ama bir sembol DÜŞTÜ (FAILED) | DAILY_SEALED | gitmez (eskiden gidiyordu) |
| hepsini sat | SOLD_ALL | değişmedi (bu bildirim zaten yoktu) |

- **FAILED kararı (gerekçe):** görev "günün ilk mührü"nü gerçek eylem saydı. Mühür dalına bir sembol
  açılamadığı/büyütülemediği için de girilebiliyor (ör. fiyat beslemesi karanlık). O basışta
  "Sinyal hedefine ulaştı" demek düşüşü başarı diye söylemek olurdu; çift dokunuş yarışında kaybeden
  istek de (benzersizlik dizini → FAILED) mührü önce vurursa ikinci bir bildirim üretirdi (zamanlamaya
  bağlı). Bu yüzden yalnız o durumda susar.
  O basışın **cevabı** (DAILY_SEALED "Your positions already follow it — day sealed.") ve seri sayımı
  ayrı bir iddia kusurudur — değiştirilmedi, sistem kartına BOŞLUK 8 olarak yazıldı.
- Mühür ve seri sayısı değişmedi: `gunlukSinyalMuhru(userId)` ×3, `sinyaliSeriyeSay(userId)` ×3
  (`tests/mission/gunluk-sinyal-muhru.test.ts` §5 iddiası ağacın dosyasına karşı ayrıca koşuldu).
- **Şablon METNİNE dokunulmadı** (`src/seed/notification-templates.data.ts` başka kolun dalında) → §6 P8.

## 2 · Kusur 2 — net servet açık pozisyon teminatını saymıyordu

**Kök neden (para yolu koddan ölçüldü):** `src/features/p1xelScore/p1xelScore.service.ts` ›
`calculateCurrentNetWorth` = havuz bakiyesi + havuz rezervi + envanter.
- Emir açılırken teminat bakiyeden rezerve geçer (`reserveFunds`, `LEVERAGE_ORDER_CREATE`) ama pozisyon
  açıldığı AN rezervden de düşer (`createPosition`, RESERVED çekimi, `ACTIVE_MISSION_OPEN`).
- Sinyal büyütmesi doğrudan bakiyeden çeker (`increaseMissionEnergy`, `MISSION_SCALE`).
- ⇒ teminat yalnız `ActiveMission.baseEnergy`de yaşar (şemadan doğrulandı: `energyP1x` = teminat × kaldıraç,
  pozisyonun büyüklüğü; canlı satırda kaldıraç 1011 → `energyP1x` 24 trilyon, `baseEnergy` 24 milyar).
  Prod'da `p1xReserved` = 0. Eski yorum ("pozisyon açma fonu Reserved'a taşır") YANLIŞTI — düzeltildi.

**Düzeltme:**

```
total = Σ havuz p1xBalance + Σ havuz p1xReserved + envanter
      + Σ AÇIK pozisyon max(0, baseEnergy + ödenecek uPnL)      ← acikPozisyonDegeri
```

**Karar — gerçekleşmemiş kâr/zarar DAHİL (gerekçe):**
1. **PnL ile tutarlılık (ea491b0):** `islemPnlHesapla` açık pozisyonun ödenecek uPnL'ini sayıyor. Servet yalnız
   teminatı saysaydı fiyat oynarken PnL "+X" der, servet kıpırdamaz, kapanışta bir anda zıplardı. uPnL dahil
   olunca her an **Δservet = işlem PnL'i + giriş/çıkış akışları**; ikisi aynı kaynaktan
   (`getActiveMissionsWithPnl` — pozisyon kartının bastığı sayı). `getPnlStats` artık servet ve PnL'i
   AYNI uPnL anlık görüntüsünden hesaplıyor (açık pozisyonlar bir kez okunur).
2. **Para cepten cebe geçince servet sabit:** açılış (rezerv → teminat), büyütme (bakiye → teminat; ağırlıklı
   ortalama giriş uPnL'i korur — matematik: yeni miktar = (C+A)·L/yeni giriş, uPnL değişmez), hasat
   (uPnL → bakiye, `settledP1x` düşülü) ve kapanış (teminat + PnL → bakiye) serveti DEĞİŞTİRMEZ. Yalnız fiyat ve akışlar değiştirir.
3. **Envanterle aynı ilke:** envanter zaten son fiyattan sayılıyor; pozisyonun karşılığı kapanışta iade edilecek
   tutardır (`closeActiveMission`: iade = max(0, teminat + ödenecek PnL)).
4. **Taban 0:** teminatın ötesindeki kayıp bakiyeden alınmaz → pozisyon servete eksi yazılmaz.
5. **Karanlık besleme (FALLBACK):** `getActiveMissionsWithPnl` satırı olduğu gibi döner; açık pozisyonun kayıtlı
   `craftedP1x`i 0 (yalnız kapanışta yazılır) → servet teminatı sayar, yer tutucu fiyattan kâr/zarar YAZMAZ.
6. **Yanıt şekli aynı:** `/pnl/stats` → `currentNetWorth` · `pnl24h` · `pnl7d` (iOS `GetPnlStatsResponse`,
   `currentNetWorth: Double` 1.3'ten beri — kesirli değer çözülür). `/pnl/analysis` hiç değişmedi.
   `NetWorthBreakdown` iç tiptir (hiçbir yanıtta gitmez); `positionValue` eklendi. Anlık görüntü şeması aynı
   (`totalNetWorthP1x` artık pozisyonu taşır; `p1xBalance` sütunu likit kalır).

**Maliyet:** saatlik anlık görüntü işi kullanıcı başına +1 dizinli sorgu (`userId, status`); fiyat okuması yalnız
açık pozisyonu olan kullanıcıda, sembol başına bir Redis okuması. `/pnl/stats`te ek sorgu yok: servet, PnL için
zaten okunan açık pozisyonları (aynı uPnL ile) kullanıyor. `/pnl/analysis` hiç değişmedi.

**Bilinen sınırlar (emin değilim → yönetimi):**
- Toplam JS `Number` ile yapılıyor (mevcut servet/PnL kodu gibi): 10^13 mertebesinde (canlı hesap ≈ 5,4 trilyon)
  kuruş hanesi kayabilir; anlık görüntü sütunu 2 haneye yuvarlar. Para hareketi değil, bugün ekranda da yok.
- Açık pozisyonun uPnL'i o anın ölçülmüş fiyatıdır; saatlik anlık görüntü artık fiyatla oynar (bilinçli — PnL ile aynı).

## 3 · Sistem kartı (`docs/SISTEM-KARTI-GUNLUK-SINYAL-STREAK.md`)

- §2 Uygula **adım 6** (KOD GERÇEĞİ, çapalı): bildirim kuralı · mühürsüz büyütme dalı · teminatın servette sayılması.
- §4 **BOŞLUK 7** (görevin istediği): Reader 2026-12-02 *"değişmediyse GÜNÜ MÜHÜRLER"* ↔ kod: aynı sinyalde son
  Uygula'dan sonra bakiyeye P1X girdiyse ikinci basış mühür yerine büyütme yapar (hedef = (bakiye + teminat) × %90).
  Canlı sayılarla doğrulandı: (5.098.961.429.316 + 267.437.803.278) × 0,90 = 4.829.759.309.334,6 → aşağı
  yuvarlanmış 4.829.759.309.334 = yeni teminat (fark 4.562.321.506.056 = defterdeki MISSION_SCALE çekimi).
  **Davranış değiştirilmedi** — ekonomi kararı ölçümün.
- §4 **BOŞLUK 8:** düşen basışa "günü mühürledin" cevabı (bkz. §1 FAILED kararı) — kayıt, davranış aynı.

## 4 · Test ve mutasyon

Nöbetler:
- `tests/mission/sinyal-bildirim-gercek-eylem.test.ts` — E1–E5, GERÇEK `executeSignal` + `createOrder`
  (rezerv → pozisyon) + `increaseMissionEnergy`; sahte olan yalnız kuyruk/redis/fiyat. E4 canlı 23:54:34Z
  senaryosunun kopyası: gelir → büyütme → 1 bildirim **ve** aynı basışta net servet değişmez.
- `tests/p1xelScore/net-servet-teminat.test.ts` — N1–N9 (teminat · uPnL+hasat · taban · FALLBACK · yalnız açık ·
  anlık görüntü · `/pnl/stats` tutarlılığı + şekil · gerçek büyütme · gerçek açılış).

Araç: `tools/nobet/v2_bildirim_servet_mutasyon.py` · karne: `tools/nobet/v2-bildirim-servet-mutasyon-karnesi.txt`
→ **23/23 mutasyon kırmızı, 2/2 kontrol (yalnız yorum) yeşil, DERLENMEDİ 0.** Her mutasyon ana deponun
`test:izole` betiğiyle, `--rootDir` bu ağaç, kendi izole DB'sinde koştu. B1 = taban commit `2b77a45`'in eski
`mission.service.ts`'i (gerçek eski kod: E2 ve E5 kırmızı — canlı kusurun kendisi).

| İddia | Kıran mutasyonlar |
|---|---|
| E1 açılış → 1 bildirim | B5 açılış/büyütme bildirimi sökülür · B10 yalnız büyütme bildirir |
| E2 boş basış → 0 (18:37:31Z) | B1 eski kod · B2 mühür sonucuna bakmadan bildirir · B9 bildirim if dışına kayar |
| E3 günün ilk mührü → 1 | B2 · B3 mühür bildirimi sökülür · B4 FAILED koşulu ters · B9 |
| E4 büyütme → 1, servet sabit (23:54:34Z) | B5 · B6 yalnız açılış bildirir |
| E5 düşen basış → 0 | B1 · B2 · B4 · B7 FAILED kalkanı sökülür · B8 kalkan yanlış durumu sınar · B9 |
| N1 teminat servette | S1 eski toplam · S13 açık yerine kapalı okunur |
| N2 uPnL + hasat, baseEnergy | S1 · S2 uPnL dışı · S5 energyP1x · S7 yalnız sinyal pozisyonu · S8 hasat iki kez · S13 |
| N3 taban 0 | S2 · S3 taban sökülür · S4 taban yalnız teminata |
| N4 FALLBACK'te uydurma yok | S1 · S5 · S10 FALLBACK süzülmez · S11 eksik fiyatta yer tutucu · S13 |
| N5 yalnız açık, her kaynak | S1 · S6 durum süzgeci yok · S7 · S12 açık + kapalı · S13 |
| N6 anlık görüntü toplamı | S1 · S9 iş eski toplamı yazar · S13 |
| N7 Δservet = ΔPnL, şekil aynı | S1 · S2 · S5 · S7 · S13 |
| N8 gerçek büyütme serveti değiştirmez | S1 · S2 · S13 |
| N9 gerçek açılış serveti değiştirmez | S1 · S13 |

(S10/S11 DEVRALINAN kalkanı — `activeMission.service#getActiveMissionsWithPnl` — bozar: N4 o kalkanın servete
taşındığını çiviler.) İlk koşumda (21 mutasyon) E1, N1, N9 yalnız birer mutasyonla kırılıyordu; B10 ve S13
eklenip sınav baştan koşuldu — karnedeki hâl ikinci koşum.

**Yeşil koşular:**
- `npm run test:izole -- --rootDir <ağaç>` ile `tests/mission` (tüm klasör) + `tests/p1xelScore` +
  `tests/app/gunun-sinyali` + `tests/notification` + `tests/core/yazma-yayilimi-sozlesmesi` +
  `tests/memoryCore/defter-izi-zorunlu` + `tests/jobs/jobs-are-scheduled` → **35 süit / 273 test yeşil**, temiz çıkış,
  izole DB düşürüldü.
- ⚠ `process.cwd()` ile kaynak okuyan süitler bu kipte ANA deponun dosyasını okur. Değişikliğe değenler ağacın
  kökünden DB'siz ayrıca koşuldu: `tests/docs/sistem-karti` (yeni çapalar dahil) + `tests/mission/sinyal-yonu` +
  `tests/jobs/jobs-are-scheduled` → 3 süit / 20 test yeşil; `gunluk-sinyal-muhru` §5 yapısal iddiaları ağacın
  `mission.service.ts`'ine karşı birebir → 9/9.
- `tsc --noEmit -p tsconfig.json` (ana deponun `tsc`'si, ağaçta) → çıkış 0, hata yok.

## 5 · Telefonda ne değişir (deploy sonrası — bu dal deploy EDİLMEDİ)

- **Boş basışta bildirim gelmez:** aynı gün Uygula'ya ikinci kez basınca telefona "Sinyal çalıştı" push'u
  gelmez; sunucu o basış için bildirim kaydı ve canlı `notificationReceived` olayı da üretmez. İlk basış
  (pozisyon açılır), büyütme ve ertesi günün ilk basışı (mühür) bildirimi aynen gelir. Düşen basışta
  (besleme karanlık) bildirim gelmez. Ekrandaki cevaplar (sade kutu/pop) DEĞİŞMEDİ.
- **PnL Analizi ekranı DEĞİŞMEZ — görev öncülü kodla uyuşmuyor:** ekrandaki "Balance" kartı `/pnl/analysis`
  `balance.value`dur = likit bakiye (`getUnifiedPnlStats` → MemoryCore `p1xBalance`), `calculateCurrentNetWorth`
  değil (iOS `PnlAnalysisView.swift`). Servet sayısı `/pnl/stats` `currentNetWorth`tur; iOS onu çözüyor
  (`PnlStatsService.swift`) ama **hiçbir ekranda basmıyor** — 1.3'te de 1.3.1'de de (Activity başlığı yalnız
  yüzdeyi kullanıyordu, 2847af01 onu da bıraktı). Yani Kusur 2'nin düzeltmesi telefonda görünmez; görünür olduğu
  yer `/pnl/stats` yanıtı ve saatlik anlık görüntü (`MemoryCoreSnapshot.totalNetWorthP1x`).
  "Balance" kartına teminatı eklemek bakiyeyi yanlış adlandırırdı (§2.9.5: bakiye ekranda bir kez); servetin
  oyuncuya gösterilmesi YENİ bir ekran satırı demektir → Reader kararı (§6 P8-2 önerisi).

## 6 · P8 önerileri (yeni oyuncu metni — Reader onayı olmadan yazılmadı)

1. `signal_executed` bildirim gövdesi (`src/seed/notification-templates.data.ts`):
   TR "Sinyal hedefine ulaştı. Eğilim: {{marketTrend}}." → **"Sinyal uygulandı."** ·
   EN "The signal hit its target. Trend: {{marketTrend}}." → **"Signal applied."**
   Gerekçe: bildirim artık üç gerçek eylemde gidiyor (açılış · büyütme · günün mührü); hiçbirinde sinyal bir
   "hedefe ulaşmadı". Ek gözlem: bugünkü TR gövde ham İngilizce eğilimi basıyor ("Eğilim: DOWNTREND", §2.10);
   öneri o parçayı düşürüyor — korunacaksa çevirisi Reader'ın.
2. (İsteğe bağlı, yeni ekran satırı) PnL Analizi'nde servet: örn. TR "Toplam varlık" · EN "Total holdings"
   (`currentNetWorth`, bakiye + pozisyonlar). Bugün hiçbir ekranda yok; eklenmesi Reader kararı.

## 7 · Açık kalanlar / gözlemler (davranış değiştirilmedi)

- **BOŞLUK 8:** düşen basışa DAILY_SEALED cevabı + seri sayımı (ayrı kalem; iddia doğruluğu).
- `publisher.publish('signal:executed', …)` Redis kanalının sunucuda abonesi yok (`src` içinde `subscribe` yok) —
  yayın hiçbir yere gitmiyor ("Yayın ≠ Ulaştı"). Dokunulmadı.
- SOLD_ALL (hepsini sat) dalında `signal_executed` hiç yoktu; kapanış bildirimleri pozisyon başına gidiyor. Değişmedi.
- iOS yorumları (`UpnlTekKaynak.swift`) "sunucu yüzdesi TOPLAM SERVET değişimi" diyor — ea491b0'dan beri bayat
  (bu dal iOS'a dokunmadı).

## 8 · Dokunulmayanlar

Prod verisi · deploy · push/merge · `.env*` · `DURUM.md` (ana oturumun imleci) · şablon metinleri ·
LFA mekaniği · iOS deposu.
