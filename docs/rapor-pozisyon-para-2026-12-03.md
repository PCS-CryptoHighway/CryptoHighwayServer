# Pozisyon parası yarışta korunur (2026-12-03)

Dal `fix/buyutme-yayini` · taban `main` a668258e · worktree `.claude/worktrees/buyutme`. Push, deploy, canlı okuma ve yazım, şema göçü YOK. MONEY IN bağı: sessiz kayıp. Oyuncunun yanan ya da yoktan basılan P1X'i.

## Oyuncu dilinde

1. **Kâr bir kez yatar.** Kârı topladığın anda pozisyon kapanırsa kâr iki kez yatıyor ya da ekrana hata düşüyordu.
2. **Sinyale eklenen P1X yanmaz.** O an kapanan pozisyona eklenen para geri gelmiyordu; çift basışta biri ötekini eziyordu.
3. **Fiyat çakılınca sunucu kilitlenmez.** Aynı anda çok pozisyon likide olunca hiçbiri kapanmıyordu; aynı anda çok emir açılışı da düşüyordu.
4. **Hayalet kâr biter.** Kapanmış pozisyonun kârı ekrana gelmeye devam edebiliyordu.
5. **Açık sinyal pozisyonunun kârı listede 0 yazmaz.**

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

## Kanıt

- Mutasyon 22/22 kırmızı, kontrol yeşil: `tools/nobet/pozisyon_para_mutasyon.py` ve karnesi.
- İstenen altı klasör ve operatör aracının testi: 76 süit, 644 test yeşil. `tsc` üç ayarda temiz.
- Tam takım 517 süit, 511 yeşil. Kalan 6'sı çalışma ağacından koşmanın sonucu: 4'ü ağaçta olmayan sertifika ya da `node_modules` ister, 2'si kaynağı ana klasörden okuyordu (ikisi de ağacın içinden yeşil; biri artık her yerden yeşil).

## Bilinmesi gerekenler

- **Geçmiş ölçülmedi.** Canlıda kaç kez çift ödendiği ya da yandığı bilinmiyor; saymak salt-okur ayrı bir iştir.
- **Yayın:** iki pm2 süreci birlikte yeniden başlamalı (`deploy.sh` zaten öyle yapar).
- **Yeni para yolu yazan:** önce `acikPozisyonlariKilitle`, sonra cüzdan. Ters sıra veritabanı kilitlenmesidir.
- **API ikinci bir süreçle çoğaltılırsa:** aynı pozisyonun iki açık yayını ters sırada gelebilir ve izleyici eski satırda kalır. Bugün tek API süreci var, sıra korunuyor.
