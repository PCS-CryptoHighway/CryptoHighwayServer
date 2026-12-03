#!/usr/bin/env python3
"""DAMGA KOŞUCUSU — KENDİ MUTASYON SINAVI (2026-12-03 · onarım C6)

Soru: koşucunun kendi sınavı (`damga_sokumu_mutasyon.py --oz-sinama`), onarılan
üç kusuru GERİ GETİREN bir değişikliği yakalıyor mu?

Her mutasyon koşucunun GEÇİCİ bir kopyasına uygulanır (depodaki dosyaya
dokunulmaz), kopya `--oz-sinama` ile koşulur. Geçme şartı:
  mutasyon → çıkış ≠ 0 VE beklenen sınav maddesi "✗" ile düşmüş
  KONTROL  → çıkış 0 ve "SONUÇ: GEÇTİ"
Çıkış kodu tek başına kanıt sayılmaz (koşucunun onardığı kusurun ta kendisi).

  RM1 hüküm yine rc'den okunur (rc≠0 → KIRMIZI)        → H2 ✗  (npm yanlış klasörde = "öldü")
  RM2 ✕ adı denetlenmez (herhangi bir düşüş KIRMIZI)    → H4 ✗  (başka test düştü = "öldü")
  RM3 kök tahmini geri gelir (ana = üç klasör yukarısı) → G1 ✗  (ana depodan koşu)
  RM4 .env.test denetimi sökülür (koşu yine de başlar)  → K3 ✗
  RM5 geri alma `git checkout` olur                     → D2 ✗  (kaydedilmemiş iş silinir)
  RM6 kirli ağaç denetimi sökülür                       → D1 ✗
  KONTROL yalnız yorum değişir                          → yeşil

Koşum: python3 -I tools/nobet/damga_sokumu_kosucu_mutasyon.py
Karne: tools/nobet/damga-sokumu-kosucu-mutasyon-karnesi.txt
"""
from __future__ import annotations

import datetime
import subprocess
import sys
import tempfile
from pathlib import Path

KOSUCU = Path(__file__).resolve().with_name("damga_sokumu_mutasyon.py")
KARNE = Path(__file__).resolve().with_name("damga-sokumu-kosucu-mutasyon-karnesi.txt")

# (ad, eski, yeni, düşmesi gereken sınav maddesi | None = yeşil kalmalı)
MUTASYONLAR = [
    ("RM1 hüküm rc'den",
     '    temiz = ANSI.sub("", cikti)\n',
     '    return ("KIRMIZI" if rc != 0 else "YESIL"), "rc"\n    temiz = ANSI.sub("", cikti)\n',
     "H2"),
    ("RM2 ✕ adı denetlenmez",
     "    if beklenen is not None and any(beklenen in a for a in adlar):",
     "    if beklenen is not None:",
     "H4"),
    ("RM3 kök tahmini (üç klasör yukarısı)",
     "    return agac, ortak.parent",
     "    return agac, agac.parent.parent.parent",
     "G1"),
    ("RM4 .env.test denetimi sökülür",
     '        raise SystemExit(\n            "🔴 izole koşu kurulamaz',
     '        cwd, ek = ana, ["--rootDir", str(agac)]\n        _ = (\n            "🔴 izole koşu kurulamaz',
     "K3"),
    ("RM5 geri alma git checkout",
     "        yol.write_bytes(ozgun)  # geri alma: bellekteki özgün bayt (git checkout DEĞİL)",
     '        subprocess.run(["git", "checkout", "--", yol.name], cwd=yol.parent)',
     "D2"),
    ("RM6 kirli ağaç denetimi sökülür",
     "    kirli = kirli_hedefler(agac, dosyalar)\n    if kirli:",
     "    kirli = kirli_hedefler(agac, dosyalar)\n    if False:",
     "D1"),
    ("KONTROL yorum değişir",
     "# ── Koşu ──",
     "# ── Koşu · kontrol ──",
     None),
]


def kos(kaynak: str) -> tuple[int, str]:
    with tempfile.TemporaryDirectory() as t:
        kopya = Path(t, KOSUCU.name)
        kopya.write_text(kaynak, encoding="utf-8")
        r = subprocess.run([sys.executable, "-I", str(kopya), "--oz-sinama"],
                           capture_output=True, text=True, timeout=300)
        return r.returncode, r.stdout + r.stderr


def main() -> int:
    ozgun = KOSUCU.read_text(encoding="utf-8")
    satirlar: list[str] = []

    def yaz(s: str) -> None:
        satirlar.append(s)
        print(s, flush=True)

    rc, cikti = kos(ozgun)
    m0 = rc == 0 and "SONUÇ: GEÇTİ" in cikti
    yaz("%s M0 (mutasyonsuz kopya) → çıkış %d · %s" % ("✅" if m0 else "🔴", rc, cikti.strip().splitlines()[-1]))
    if not m0:
        print(cikti)
        return 1
    tamam = True
    for ad, eski, yeni, madde in MUTASYONLAR:
        adet = ozgun.count(eski)
        if adet != 1:
            yaz("🔴 %s → çıpa tekil değil (%d) — mutasyon UYGULANMADI, kanıt değil" % (ad, adet))
            tamam = False
            continue
        rc, cikti = kos(ozgun.replace(eski, yeni))
        dusenler = [l.strip() for l in cikti.splitlines() if l.strip().startswith("✗")]
        if madde is None:
            ok = rc == 0 and "SONUÇ: GEÇTİ" in cikti
            beklenti = "çıkış 0 · hepsi ✓"
        else:
            ok = rc != 0 and any(d.startswith("✗ %s " % madde) for d in dusenler)
            beklenti = "çıkış ≠0 · ✗ %s" % madde
        tamam = tamam and ok
        yaz("%s %s → çıkış %d (beklenen %s)" % ("✅" if ok else "🔴", ad, rc, beklenti))
        for d in dusenler:
            yaz("    " + d)
    yaz("SONUÇ: %s · depodaki koşucu dosyası bire bir: %s" % (
        "GEÇTİ" if tamam else "KALDI", KOSUCU.read_text(encoding="utf-8") == ozgun))
    KARNE.write_text(
        "# Damga koşucusu — kendi mutasyon karnesi (ham çıktı, %s)\n"
        "# Koşum: python3 -I tools/nobet/damga_sokumu_kosucu_mutasyon.py · mutasyonlar GEÇİCİ kopyada\n"
        % datetime.date.today().isoformat() + "\n".join(satirlar) + "\n", encoding="utf-8")
    return 0 if tamam else 1


if __name__ == "__main__":
    sys.exit(main())
