# LFA boss fazı bayrağı · kırık seri · Türkçe yüzde (2026-12-03)

Dal `fix/lfa-faz-bayragi` · taban `main` 8e6f78c · worktree `.claude/worktrees/lfa-faz`.
Push, deploy, canlı okuma ve canlı yazım YOK. Yeni oyuncu metni yok. MONEY IN bağı: gelir üretmez; oyunun zirve anını ve seri güvenini onarır (bağ).

## Oyuncu dilinde

1. **Boss fazı yanıp sönmeyecek.** Ateş yükü taşıyan oyuncuya sunucu fazın ortasında saniyede 10 kez "faz kapandı" diyordu, sıradaki dokunuş fazı yeniden açıyordu. Ekran açılıp kapanıyor, mantra sesi baştan çalıyordu. Artık faz bitene kadar "açık", bitince bir kez "kapandı" gider.
2. **Kırılan serinin zincir sayısı geri gelmeyecek.** Seri kırıldıktan sonra önce sinyali uygulayan oyuncuda ilk LFA zinciri eski sayıyı diriltiyordu (46 → 47). Artık hangi eylemle dönerse dönsün sayı 1'den başlar, rekor kalır.
3. **Türkçe sinyal metni yüzdeyi oyun gibi yazar:** `-%0,19` (eskiden `-0.19%`).

## Ne değişti

| Commit | İş | Dosya |
|---|---|---|
| `afc7bb2` | İki işçi yayına `omegatsuEndTs` ekler (zaten okudukları durumdan). İletici ile bağlantı anı, bayrağı aynı `omegatsuFaziAcikMi`den üretir. Alanı taşımayan eski yayın "kapalı" kalır. | `src/features/lfa/omegatsu-fazi.ts` (yeni) · `wssOnline.ts` · `lfa-fire.worker.ts` · `lfa-decay.worker.ts` |
| `d42777c` | Zincir sayısının sıfırlanması eyleme değil kırılmaya bağlı. | `mission.progress.service.ts` · sistem kartı §3 |
| `e628c7f` | Üreteçte `yuzdeTR` ve salt-okur sayım betiği. | `scripts/uret-mission-korpusu.ts` · `tools/prod-yaz/sinyal-yuzde-oku.js` (yeni) |
| `69cd715` | Mutasyon sınavı. | `tools/nobet/lfa_faz_mutasyon.py` ve karnesi |

Aynı kalanlar: combo, skor, drop, sıralama, ateş yükü hesabı, yayın sıklığı, Redis tur sayısı (F6 komut listesini çiviler); seri günü, ödül tutarı, ödeme anahtarı (S8: iki sırada veritabanı satırı birebir).

**Mühür kontrolü (iş 2): çelişki yok.** Kart "sinyal zincir sayacına dokunmaz" der; anlamı sinyalin zincir sayılmamasıdır ve korunuyor. Sayacı sinyal değil kırılma sıfırlıyor. `skill-streak-milestone-2026-08-11.md` §3.1 ("yürüyüş sıfırlanır, rekor kalır") ve oyuncuya söylenen kural ("seri kırılınca zincir sayacı 1'e döner") aynısını istiyor.

## Kanıt

- Üç işin testi de eski kodda kırmızı, yeni kodda yeşil. Faz testi üretim zincirini uçtan uca kurar: işçi turu → yayın → abone → sokete giden kare.
- Mutasyon 20/20 kırmızı, 3/3 kontrol yeşil (`tools/nobet/lfa-faz-mutasyon-karnesi.txt`).
- Tam takım: 509 süitin 506'sı yeşil. Kalan 3 Apple süiti ağaçta olmayan sertifika klasörünü ister; ana depoda yeşil. Koşu bellek sınırına takıldığı için iki parça yapıldı; `webhook-kullanici-kapisi` ilk parçada veritabanı kilidi yarışında düştü, ikincide yeşil.
- `tsc` üç ayarda (kaynak · betik · test) temiz; değişen `src/` dosyalarında lint bulgusu `main` ile aynı sayıda.

## Bilinmesi gerekenler

- **Kazanç kimde, ölçülmedi.** Yanıp sönme asıl olarak FireMaster'ı takılı oyuncuda olur. Canlıda kimde takılı olduğuna, Reader'da takılı olup olmadığına bakılmadı; telefonda da görülmedi.
- **Yayın:** iki pm2 süreci de yeniden başlamalı (`deploy.sh` zaten öyle yapar). Biri eski kalırsa bugünkü davranış sürer.
- **Dokunulmadı:** fazı açan dokunuşun kendi cevabı hâlâ "kapalı" der, sıradaki kare açar (`lfa.service`, donuk mekanik).
- **Combo 0 olan son düşüş yayını bilerek "kapalı" gider:** ardından kapatacak yayın gelmez, bayrak açık takılı kalırdı.
- **Eski kayıtlar:** bu kusurla şişmiş zincir sayıları ve ondan yazılmış rekorlar kendiliğinden düzelmez; sayı sonraki kırılmada sıfırlanır. Kaç oyuncu olduğu ölçülmedi.
- **Gerekçe metni:** yüzdeler düzeldi, fiyat ve puan noktalı kaldı (`77265.00 USD`). Telefon bu alanı göstermiyor; kapsam yüzdeydi.
- **Sayım betiği canlıda koşulmadı.** Komutu dosyanın başında, çıktısı yalnız sayı. Canlıdaki eski satırları düzeltmek ayrı onay ister.
