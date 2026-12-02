#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CANLIYA İNİŞ MALİYETİ — entegrasyon dalı sessizce pahalanmasın (indeks:7.18).

🔴 NEDEN VAR — VE BİR SAYIYI DÜZELTTİ (2026-09-09):
Yeni anatomi (matruşka omurga) `CryptoHighwayIOS-anatomi @ feat/ev-ekrani`
hattında büyüyor. Bu hattın canlıya nasıl ineceği HİÇBİR PLANDA yazılı değil
ve kayıtlı ders şu: *"karar geciktikçe pahalanır"*.

Dün bu ayrışmayı `main`e karşı ölçtüm ve **905 commit** dedim. YANLIŞTI:
her iki depoda da `main` ÜÇ AY BAYAT (son commit 2026-06-13); canlı hat
`feat/simulated-framing-compliance`. Bayat bir tabana karşı ölçülen mesafe
bir maliyet değil bir yanılsamadır ([[feedback_push_dogrulama]] ile aynı
sınıf: bu depoda `main` bir üretim dalı DEĞİLDİR).

GERÇEK ÖLÇÜM (aynı gün, doğru tabanla):
    ortak ata 2026-08-29 · canlı→183 commit · anatomi→18 commit
    anatomi 29 dosyaya dokundu · canlı 335 · ÇAKIŞMA 14 (9'u kod, 5'i defter)
Yani iniş, 905 commit'lik bir uzlaştırma değil **9 kod dosyalık bir birleşme**.
Sayı, kararı tersine çevirecek kadar farklıdır.

═══ KURAL ═══════════════════════════════════════════════════════════════════
Bu bir MANDAL DEĞİL. Çakışma yüzeyi doğal olarak büyür (canlı hat her gün
dosyaya dokunur) ve büyümeyi "ihlal" saymak gürültü üretir; gürültülü kapı
bir gün susturulur. Kapının ölçtüğü tek şey ŞU: **inmemiş bir entegrasyon
dalı, ortak atasından ne kadar uzaklaştı.**

  Y1  YAŞ: anatomi hattında inmemiş commit VARSA, ortak ata `ESIK_GUN`den
      eski olamaz. Bir aydan yaşlı entegrasyon dalı bilinen bir tuzaktır:
      maliyet lineer değil, çakışan dosya başına ÜSTEL büyür.
  Y2  TABAN DOĞRU: karşılaştırma `main`e karşı YAPILMAZ — bu depoda `main`
      bir üretim dalı değildir ve bayattır. Kapı bunu KENDİ sınar.
  Y3  VAKUM: iki dal da çözülemiyorsa ya da ortak ata yoksa KIRMIZI;
      "ölçemedim" ile "sorun yok" aynı şey değildir.

Kullanım:  python3 tools/plan/inis_maliyeti_kapisi.py [--bugun YYYY-MM-DD]
           `--bugun` YALNIZ mutasyon sınavı içindir (yaş kuralını sınamak).
"""
import subprocess
import sys
from datetime import date, datetime
from pathlib import Path

ANATOMI_DEPO = Path.home() / "Documents/CryptoHighwayIOS-anatomi"
CANLI = "feat/simulated-framing-compliance"
DAL = "feat/ev-ekrani"
ESIK_GUN = 30

# ═══ İNİŞ KAYITLARI (2026-12-02) ═════════════════════════════════════════════
# Bir entegrasyon dalı CHERRY-PICK ile indiğinde commit kimlikleri DEĞİŞİR; çakışma
# çözülerek taşınanların yaması da değişir → ne soy (`merge-base`) ne yama eşitliği
# (`git cherry`) inişi göremez. Kapı bu yüzden 95 gün sonra "YAŞLANDI" dedi; oysa
# matruşka omurgası 2026-09-11'de `7248457c` ile canlıya inmişti (hüküm indeks:7.21:
# 18 commit → 14 kod + 1 test-doc cherry-pick, 3 salt-doc bilerek atlandı, 364 telefonda).
# Ölçüm 2026-12-02: `git cherry` 9 '-' (birebir indi) · 9 '+' (4 salt-doc + 5 çakışmayla
# taşınan kod). İniş KAYITLA tanınır: canlı hat birleşimi içeriyorsa VE dal o uçtan
# sonra yeni commit almadıysa iş kapanmıştır. Dal büyürse yalnız YENİLER ölçülür.
INIS_KAYITLARI = (
    {"birlesim": "7248457c", "dal_ucu": "67018f6f", "hukum": "indeks:7.21 · 2026-09-11"},
)
# Motor/defter dosyaları çakışma sayılır ama KOD değildir — ayrı raporlanır.
DEFTER = ("DURUM.md", "CEVAPLAR.md", "CLAUDE.md", "HUKUM-DEFTERI.md",
          "THE_NEW_READER.md")


def git(*a):
    r = subprocess.run(["git", "-C", str(ANATOMI_DEPO), *a],
                       capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else None


def main() -> int:
    bugun = date.today()
    if "--bugun" in sys.argv:
        bugun = datetime.strptime(
            sys.argv[sys.argv.index("--bugun") + 1], "%Y-%m-%d").date()

    # ═══ Y3 · VAKUM ══════════════════════════════════════════════════════
    if not ANATOMI_DEPO.exists():
        print("🔴 VAKUM: anatomi deposu yok (%s) — kapı ÖLÇEMEZ." % ANATOMI_DEPO)
        return 2
    for d in (CANLI, DAL):
        if git("rev-parse", "--verify", d) is None:
            print("🔴 VAKUM: `%s` dalı çözülemedi — 'ayrışma yok' DEMEK "
                  "DEĞİLDİR." % d)
            return 2
    ata = git("merge-base", CANLI, DAL)
    if not ata:
        print("🔴 VAKUM: ortak ata bulunamadı — ölçüm kurulamıyor.")
        return 2

    # ═══ İNİŞ KAYDI — cherry-pick ile inmiş dal (bkz. INIS_KAYITLARI) ══════
    dal_uc = git("rev-parse", DAL) or ""
    for k in INIS_KAYITLARI:
        indi = subprocess.run(["git", "-C", str(ANATOMI_DEPO), "merge-base",
                               "--is-ancestor", k["birlesim"], CANLI]).returncode == 0
        uc_tam = git("rev-parse", "--verify", k["dal_ucu"]) or ""
        if not indi or not uc_tam:
            continue
        if dal_uc == uc_tam:
            print("══ CANLIYA İNİŞ MALİYETİ ══  %s ← %s" % (CANLI, DAL))
            print("✅ İNDİ — `%s` canlı hatta (%s); dal o uçtan (%s) beri yeni commit almadı."
                  % (k["birlesim"], k["hukum"], k["dal_ucu"]))
            return 0
        yeni = git("rev-list", "--count", "%s..%s" % (uc_tam, DAL))
        if yeni and int(yeni) > 0:
            print("ⓘ İNİŞ KAYDI VAR (%s) ama dal SONRADAN %s commit aldı — "
                  "aşağıdaki ölçüm onları da kapsar." % (k["hukum"], yeni))

    # ═══ Y2 · TABAN DOĞRU — `main` bir üretim dalı DEĞİLDİR ══════════════
    # Kapı kendi tabanını sınar: `main` canlı hattan geride ise ona karşı
    # ölçülen her mesafe yanılsamadır (bu kapı 905'lik bir yanılsamayı
    # düzeltmek için doğdu).
    main_ata = git("merge-base", "main", CANLI)
    if main_ata and main_ata != git("rev-parse", CANLI):
        geride = git("rev-list", "--count", "main..%s" % CANLI)
        if geride and int(geride) > 0:
            print("ⓘ TABAN NOTU: `main` canlı hattan %s commit GERİDE — "
                  "karşılaştırma `%s` ile yapılıyor." % (geride, CANLI))

    ata_tarih = git("log", "-1", "--format=%cs", ata)
    yas = (bugun - datetime.strptime(ata_tarih, "%Y-%m-%d").date()).days

    sayim = git("rev-list", "--left-right", "--count", "%s...%s" % (CANLI, DAL))
    sol, sag = (int(x) for x in sayim.split())

    ana_d = set((git("diff", "--name-only", "%s..%s" % (ata, DAL)) or "").splitlines())
    canli_d = set((git("diff", "--name-only", "%s..%s" % (ata, CANLI)) or "").splitlines())
    ortak = sorted(x for x in ana_d & canli_d if x)
    kod = [x for x in ortak if Path(x).name not in DEFTER]
    defter = [x for x in ortak if Path(x).name in DEFTER]

    print("══ CANLIYA İNİŞ MALİYETİ ══  %s ← %s" % (CANLI, DAL))
    print("   ortak ata      : %s (%s · %d gün)" % (ata[:8], ata_tarih, yas))
    print("   canlıda fazla  : %d commit" % sol)
    print("   inmemiş        : %d commit · %d dosya" % (sag, len(ana_d)))
    print("   ÇAKIŞMA        : %d (%d KOD · %d defter)"
          % (len(ortak), len(kod), len(defter)))
    for p in kod:
        print("      ✕ %s" % p)
    print("   temiz taşınır  : %d dosya" % len(ana_d - canli_d))

    if sag == 0:
        print("\n✅ İNMEMİŞ İŞ YOK — entegrasyon dalı canlıyla aynı noktada.")
        return 0

    # ═══ Y1 · YAŞ ════════════════════════════════════════════════════════
    if yas > ESIK_GUN:
        print("\n🔴 ENTEGRASYON DALI YAŞLANDI — ortak ata %d gün (eşik %d)."
              % (yas, ESIK_GUN))
        # ⚠ BU ÜÇ SATIR BİR KEZ ÇÖKTÜ: `%d` bir satırdaydı, `% len(kod)`
        # diğerinde — kırmızı yol `TypeError` fırlatıyordu. Mutasyon sınavı
        # rc=1 gördü ve "geçti" sandı; oysa kapı hükmünü HİÇ BASMAMIŞTI.
        # Kırmızı yolu çöken bir kapı, mesajını hiç vermemiş bir kapıdır
        # ([[feedback_kapi_kanit_imha]]) — ve çıkış kodu ikisini AYNI gösterir.
        print("   İniş maliyeti lineer değil ÇAKIŞAN DOSYA BAŞINA büyür: "
              "bugün %d kod dosyası çakışıyor ve canlı hat her gün yenisine "
              "dokunuyor. Kayıtlı ders: 'karar geciktikçe pahalanır'."
              % len(kod))
        print("   ⇒ Ya iniş yapılır ya dal canlıdan TAZELENİR; beklemek üçüncü")
        print("     bir seçenek değil, en pahalı seçenektir.")
        return 1

    print("\n✅ İNİŞ MALİYETİ ÖLÇÜLÜ VE TAZE — ata %d gün ≤ eşik %d · "
          "%d kod dosyası çakışıyor" % (yas, ESIK_GUN, len(kod)))
    return 0


sys.exit(main())
