# Pozisyon parası yarışta korunur (2026-12-03)

Dal `fix/buyutme-yayini` · taban `main` a668258e · worktree `.claude/worktrees/buyutme`. Push, deploy, canlı okuma ve yazım, şema göçü YOK. MONEY IN bağı: sessiz kayıp. Oyuncunun yanan ya da yoktan basılan P1X'i.

## Oyuncu dilinde

1. **Kâr bir kez yatar.** Kârı topladığın anda pozisyon kapanırsa kâr iki kez yatıyor ya da ekrana hata düşüyordu.
2. **Sinyale eklenen P1X yanmaz.** O an kapanan pozisyona eklenen para geri gelmiyordu; çift basışta biri ötekini eziyordu.
3. **Fiyat çakılınca sunucu kilitlenmez.** Aynı anda çok pozisyon likide olunca hiçbiri kapanmıyordu; aynı anda çok emir açılışı da düşüyordu.
4. **Hayalet kâr biter.** Kapanmış pozisyonun kârı ekrana gelmeye devam edebiliyordu.
5. **Açık sinyal pozisyonunun kârı listede 0 yazmaz.**
6. **Hesap silme takılmaz.** Silme, pozisyonun kapandığı ana denk gelince hata veriyor, hesap silinmiyordu.
7. **Sınırlar çift basışta da tutar.** Aynı anda verilen iki emir %10 risk sınırını, UYGULA'ya çift basış sinyalin %90 payını aşıyordu.

## Ölçüm: aynı anda iki işlem, 250'şer deneme

| Çakışma | Yanlış bakiye (önce → sonra) | Oyuncuya 500 (önce → sonra) |
|---|---|---|
| Hasat × TP kapanışı | 36 → 0 | 87 → 0 |
| Hasat × elle kapatma | 38 → 0 | 96 → 0 |
| Hasat × likidasyon | 107 → 0 | 38 → 0 |
| Hasat × hepsini kapat | 73 → 0 | 0 → 0 |
| Büyütme × sinyalin toplu kapanışı | 67 → 0 | 97 → 0 |
| Büyütme × TP kapanışı | 145 → 0 | 0 → 0 |
| Büyütme × büyütme (çift basış) | 124 → 0 | 0 → 0 |
| Büyütme × hasat | 0 → 0 | 78 → 0 |
| TP kapanışı × hepsini kapat | 0 → 0 | 80 → 0 |

Bağlantı havuzu 5 iken aynı anda 12 likidasyon: 0 kapandı → hepsi. 12 emir açılışı: 0 açıldı → hepsi (testler 20 ile koşar).

İkinci inceleme, kilit sırası:

| Çakışma | Deneme | Önce → sonra |
|---|---|---|
| Hesap silme × TP · elle · hasat · hepsini kapat: silinmeyen hesap | 4 × 250 | 5 · 9 · 98 · 11 → 0 |
| Misafir budama × aynı dördü: silinmeyen hesap | 4 × 200, sonra 4 × 250 | 5 · 5 · 84 · 10 → 0 |
| Hesap silme × piyasa emri · limit emri · limit dolumu · iptal: silinmeyen hesap | 4 × 200, sonra 4 × 250 | 14 · 18 · 21 · 5 → 0 |
| İki eşzamanlı emir: %10 tavanı aşıldı | 80 | 80 → 0 |
| İki eşzamanlı UYGULA: %90 payı aşıldı | 4 × 120, sonra 4 × 200 | 59 → 0 |
| On iki işlem türü karışık: kilitlenme · 500 | 3.500, sonra 5.600 işlem | 24 · 16 → 0 · 0 |

## Ne değişti

| Commit | İş |
|---|---|
| `d834fc7` | Kapanış (elle, TP/SL, likidasyon, hepsini kapat) satırı kilitler, ödemeyi güncel satırdan hesaplar. Tek hesap fonksiyonu, tek kilit sırası: pozisyon → cüzdan. |
| `58fcb4c` · `fdcce7c` | Likidasyon ve emir açılışı, işlemin içinden ikinci bağlantı istemez. |
| `f137082` | Büyütme yalnız AÇIK satıra yazar (kapanmışsa 409, para yerinde); ikinci basış hedefi aşmaz. |
| `5576627` | Para ödendikten sonra düşen yan iş 500 göstermez. |
| `c220dbf` · `72f0e07` | İki izleyici kapanan kimliği bir daha açık saymaz (son 10.000 kimlik); hesabı silinenin pozisyonu da düşer. |
| `5e5b89a` | `/intel/positions` kârı Pro listesiyle aynı hesaptan. Alanlar ve biçim aynı. |
| `e64966f` | `close-all-positions.ts` aynı servisleri çağırır; eskisi ödenmiş kârı yeniden ödüyor, iptal ettiği emrin P1X'ini geri vermiyordu. Betik koşulmadı. |
| `6818a1d` | Hesap silme ve misafir budama ilk iş açık pozisyonları kilitler; emirle çakışıp düşen silme baştan denenir. |
| `73edcb7` · `e4d02cb` | Kapanış cüzdanı satırı yazmadan önce, emir açılışı tavanı okumadan önce kilitler. |
| `ee1deb7` | UYGULA cüzdan ile pozisyonları aynı anın görüntüsünden okur. |

## Kanıt

- Mutasyon 29/29 kırmızı, kontrol yeşil: `tools/nobet/pozisyon_para_mutasyon.py` ve karnesi.
- Tam takım 517 süit, 512 yeşil; `tsc` üç ayarda temiz. Kalan 5'i çalışma ağacından koşmanın sonucu: 4'ü ağaçta olmayan sertifika ya da `node_modules` ister, 1'i ağacın içinden yeşil. `pack-purchase` paralel koşuda bir kez düştü, tek başına yeşil (`main`deki supertest düzeltmesi bu dalda yok).
- `main` ile birleşim çakışmasız; birleşik kopyada 120 süitin 119'u yeşil (kalan 1'i aynı sebep). Para yarışı orada da 2.900 denemede 0 yanlış bakiye.
- Hız aynı: tek kapanış 2,3 ms, 600 pozisyonluk hasat 0,85 sn.

## Bilinmesi gerekenler

- **Geçmiş ölçülmedi.** Canlıda kaç kez çift ödendiği ya da yandığı bilinmiyor; saymak salt-okur ayrı bir iştir.
- **Yayın:** iki pm2 süreci birlikte yeniden başlamalı (`deploy.sh` zaten öyle yapar).
- **Yeni para yolu yazan:** pozisyona dokunuyorsa `acikPozisyonlariKilitle` (pozisyon → cüzdan), yalnız cüzdana bakıyorsa `cuzdaniKilitle`; ikisi de okumadan ÖNCE. Ters sıra veritabanı kilitlenmesidir.
- **%10 tavanı bekleyen limit emirlerini saymaz** (yarış değil, eskiden beri): art arda 9 limit emri sermayenin %90'ını ayırır.
- **Dağıtım değiştirilince tek UYGULA da %90'ı aşar** (yarış değil, eskiden beri): küçülmesi gereken pozisyon küçülmez, 20 denemenin 20'sinde %94,5 bağlandı.
- **Hesap silme tam o an açılan ya da dolan emirle çakışırsa** ~1 sn uzar ve biter; emir 500 alabilir (hesap zaten siliniyor).
- **API ikinci bir süreçle çoğaltılırsa:** aynı pozisyonun iki açık yayını ters sırada gelebilir ve izleyici eski satırda kalır. Bugün tek API süreci var, sıra korunuyor.
