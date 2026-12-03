# Açık Emirler + LFA ödül önizlemesi (kol S5) — 2026-12-03

Dal `fix/acik-emir-lfa-odul` · taban `main` 8e6f78c · şema göçü yok · dolgu yazımı yok · deploy edilmedi.

## 1 · Açık Emirler gerçekten açılır

**Oyuncunun gördüğü:** tek bekleyen limit emri olsa bile liste yerine "Deftere şu an ulaşılamıyor" çıkıyordu. İptal düğmesi
o listede olduğu için emre ayrılan P1X, emir dolana dek kilitliydi.

**Sebep:** uygulama her satırda `marginUsd` ve `sizeUsd` ister (`Model/Order.swift`); sunucu ikisini de yollamıyordu.

**Yapılan:** liste satırına (`GET /processing-queue`) dört ek alan: `marginUsd` · `sizeUsd` (metin), `leverage` (tam sayı;
metin gitseydi uygulama yine tüm listeyi reddederdi), `price` (yalnız oyuncunun kendi bekleyen limit emrinde). Mevcut alanlar,
açılış/düzenleme/iptal yanıtları ve `position` aynı.

**Kanıt:** aynı emrin eski ve yeni yanıtı, uygulamanın gerçek `Order.swift` dosyasıyla derlenip çözüldü:

| yanıt | sonuç |
|---|---|
| eski | düştü — `Key 'marginUsd' not found` |
| yeni | 1 emir · teminat 250 · boyut 2500 · 10x · limit 59698.02 |

Uygulamanın kendi adresi (`?limit=6&query=status==PENDING&query=mode==MARKET`) gerçek HTTP üzerinden de denendi: iki emirden
yalnız bekleyen döndü, dönen kimlikle iptal çalıştı.

## 2 · LFA tahtası gerçek ödülünü söyler

**Oyuncunun gördüğü:** "NE KAZANIRSIN" şeridi ödenmeyen bir ayarı okuyordu. LFA'yı yalnız gece işçisi öder
(`lfa-leaderboard-reward.worker.ts#REWARD_TABLE`; `scheduler.ts` LFA'yı atlar).

| | 1 | 2–3 | 4–10 | 11–25 | 26–100 |
|---|---|---|---|---|---|
| eski şerit | APS Master | 300 Gold | 100 Gold | — | — |
| yeni şerit = ödenen | Primal | Ancient | Paragon | Normal | Basic |

**Yapılan:** önizleme ödeyen tablonun kendisini okur, kopya yok. Ödeme kodu değişmedi; tabloya yalnız `export` eklendi. Kademe
adları uygulamanın iki dilinde de hazır ve aynı yazılı; yeni metin yok. Yanıtın şekli aynı: App Store'daki 1.3'ün modeliyle
derlenip çözüldü. Yani bu düzeltme için uygulama güncellemesi gerekmez.

## 3 · Nöbetler

- `tests/leverage/acik-emir-ios-sozlesmesi.test.ts` (7) — alan listesi `Order.swift`ten okunur; sayılar cüzdandaki kilitle ve
  emir dolunca açılan pozisyonla eşlenir.
- `tests/reward/lfa-odul-onizlemesi.test.ts` (6) — 101 oyunculu tahta gerçek gece işçisinden geçer; her sıranın aldığı,
  önizlemenin söylediğidir.
- Mutasyon 8/8 beklenen yerde kırmızı, kontroller yeşil (`tools/plan/kanit/acik-emir-lfa-odul-mutasyon-2026-12-03.txt`).
- İlgili süitler yeşil: 72 süit / 989 test (ticaret, yön, ödül, sıralama, içerik). Tüm API'yi yükleyen 57 süit / 685 test de yeşil.
- `acilis-cevabi-pozisyon.test.ts`: açılış cevabını listeyle karşılaştıran yardımcı, yalnız listede olan dört alanı ayırır.
  O süitin kendi mutasyonlarından ilgili beşi yeniden koştu, beşi de kırmızı.

## 4 · Yayın sırası ve uygulamada kalan

1. **1.3.1 çıkmadan şerit düzeltilmeli:** sıra sütunu 38 pt (`LeaderBoard.swift#odulSeridi`); 1.3.1'in 13'lük
   rakamıyla "11-25" 40,2 pt, "26-100" 48,2 pt tutuyor; iki satıra kırılması beklenir (genişlik Mac'te ölçüldü, telefonda
   görülmedi). 1.3'te (10'luk rakam) en uzunu 37,1 pt, sığıyor.
2. Ödül adının rengi için hazır köprü: `TierDisplayInfo.from(dropTier: kademe.summary)` ("Basic" → renk yok).
3. 1.3, açık emir kartında 1.000 ve üstü sayıları kesik basar (çift biçimleme; 1.3.1'de düzeldi). Canlıda bekleyen emir 0
   olduğu için sunucu yayını 1.3.1 ile birlikte çıkabilir.

## 5 · Görülen, dokunulmayan

- `PUT /processing-queue/:id` (emir düzenleme) bekleyen emirde 500 döner: servis boş güncelleme yollar, veritabanı reddeder.
  Uygulamada bu kapı kapalı (`FeatureGate.orderTpSlEnabled = false`, 1.3'te de).
- Veritabanındaki LFA ödül ayarı (`LeaderboardRewardConfig`, `lfa`) gece dağıtımında kullanılmaz; onu yalnız yöneticinin elle
  dağıtımı okur. `DURUM.md` 21.153'ün "vaat = ödeme" hükmü LFA için geçerli değildi.
