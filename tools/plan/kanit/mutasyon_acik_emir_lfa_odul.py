#!/usr/bin/env python3
"""
AÇIK EMİRLER + LFA ÖDÜL ÖNİZLEMESİ — mutasyon koşusu (2026-12-03)
  nöbetler: tests/leverage/acik-emir-ios-sozlesmesi.test.ts · tests/reward/lfa-odul-onizlemesi.test.ts

Hüküm `✕` satırlarından okunur: her mutasyonun BEKLENEN testleri kırmızı olmak
zorundadır. `Tests: 0 total` = derlenmedi/kör, kanıt değildir. KONTROL satırları
yeşil kalmalıdır. Hedef dosyalar kirliyse başlamaz; geri dönüş git'ten yapılır.
Koşu izole DB'de (`scripts/test-izole.sh`); bu ağaçta `.env.test` yoksa ANA deponun
betiği `--rootDir <bu ağaç>` ile koşar — `.env*` hiçbir yere kopyalanmaz.
"""
import re
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[3]
EMIR = "src/features/leverage/deployment/deployment.controller.ts"
ODUL = "src/features/leaderboard/reward/leaderboard.reward.controller.ts"
ISCI = "src/workers/lfa-leaderboard-reward.worker.ts"
T_EMIR = "tests/leverage/acik-emir-ios-sozlesmesi.test.ts"
T_ODUL = "tests/reward/lfa-odul-onizlemesi.test.ts"

# Ödeme tablosu değişir: 4-10 Paragon → 4-9, Normal 10'dan başlar.
TABLO_DEGISIR = [
    (ISCI, "rankEnd: 10,", "rankEnd: 9, "),
    (ISCI, "rankStart: 11,", "rankStart: 10,"),
]
KOPYA = """const LFA_ODUL_TABLOSU = [
  { rankStart: 1, rankEnd: 1, tierName: 'Primal' },
  { rankStart: 2, rankEnd: 3, tierName: 'Ancient' },
  { rankStart: 4, rankEnd: 10, tierName: 'Paragon' },
  { rankStart: 11, rankEnd: 25, tierName: 'Normal' },
  { rankStart: 26, rankEnd: 100, tierName: 'Basic' },
];"""

# (ad, test, [(dosya, eski, yeni)], beklenen kırmızı testler — boş = yeşil kalmalı)
MUTASYONLAR = [
    ("E1 teminat gönderilmez", T_EMIR,
     [(EMIR, "  satir.marginUsd = String(order.baseEnergy);\n", "")], ["E1", "E2", "E4"]),
    ("E2 kaldıraç metin gider", T_EMIR,
     [(EMIR, "satir.leverage = order.powerMultiplier;", "satir.leverage = String(order.powerMultiplier);")],
     ["E1", "E2", "E3"]),
    ("E3 boyut kaldıraçsız", T_EMIR,
     [(EMIR, "satir.sizeUsd = String(order.energyP1x);", "satir.sizeUsd = String(order.baseEnergy);")],
     ["E2", "E3"]),
    ("E4 fiyat iptal emirde de görünür", T_EMIR,
     [(EMIR, "if (bekleyenLimit && order.price)", "if (order.price)")], ["E5"]),
    ("E5 alanlar açılış yanıtına sızar", T_EMIR,
     [(EMIR, "const data = sanitizeDeployment(result);", "const data = emirSatiri(result);")], ["E6"]),
    ("L1 önizleme ödenmeyen ayarı okur (eski hâl)", T_ODUL,
     [(ODUL, "if (leaderboardId === 'lfa') {", "if (leaderboardId === 'lfa-yok') {")], ["L1", "L4"]),
    ("L2 ödenmeyen dönem vaat edilir", T_ODUL,
     [(ODUL, "['DAILY', 'WEEKLY', 'MONTHLY']", "['DAILY', 'WEEKLY', 'MONTHLY', 'ALL_TIME']")], ["L2"]),
    ("L3 önizleme KOPYA tutar, ödeme değişir", T_ODUL,
     [(ODUL, "import { REWARD_TABLE as LFA_ODUL_TABLOSU } from '../../../workers/lfa-leaderboard-reward.worker';",
       KOPYA), *TABLO_DEGISIR], ["L1"]),
    ("KONTROL ödeme değişir, önizleme izler", T_ODUL, TABLO_DEGISIR, []),
    ("KONTROL yalnız yorum değişir", T_EMIR,
     [(EMIR, "Açık emirler LİSTESİNİN satırı", "Açık emirler LİSTESİNİN satırı (kontrol)")], []),
]
DOSYALAR = [EMIR, ODUL, ISCI]


def git(*a: str) -> str:
    return subprocess.run(["git", "-C", str(KOK), *a], capture_output=True, text=True, check=True).stdout.strip()


def kosu_koku():
    if (KOK / ".env.test").exists():
        return KOK, []
    ana = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir")).parent
    if not (ana / ".env.test").exists():
        sys.exit(f"🔴 izole koşu kurulamaz: .env.test ne bu ağaçta ne {ana} içinde")
    return ana, ["--rootDir", str(KOK)]


def kos(test: str):
    cwd, ek = kosu_koku()
    p = subprocess.run(["bash", "scripts/test-izole.sh", str(KOK / test), *ek],
                       cwd=cwd, capture_output=True, text=True)
    out = re.sub(r"\x1b\[[0-9;]*m", "", p.stdout + p.stderr)
    m = re.search(r"Tests:\s+(?:(\d+) failed, )?(?:(\d+) passed, )?(\d+) total", out)
    kirmizi = [s.strip() for s in out.splitlines() if s.strip().startswith("✕")]
    f, t = (int(m.group(1) or 0), int(m.group(3))) if m else (0, 0)
    return f, t, kirmizi, out[-1500:]


def main() -> int:
    kirli = git("status", "--porcelain", "--", *DOSYALAR, T_EMIR, T_ODUL)
    if kirli:
        print("🔴 hedef dosyalar kirli — koşu başlamaz:\n" + kirli)
        return 1
    sorun = []
    for test in (T_EMIR, T_ODUL):
        f, t, _, ham = kos(test)
        print(f"M0 {test:<50} fail={f} total={t}", flush=True)
        if f or not t:
            print("🔴 M0 yeşil değil ya da 0 test\n" + ham)
            return 1
    for ad, test, degisiklikler, beklenen in MUTASYONLAR:
        try:
            for dosya, eski, yeni in degisiklikler:
                yol = KOK / dosya
                metin = yol.read_text(encoding="utf-8")
                assert metin.count(eski) == 1, f"çıpa tekil değil ({metin.count(eski)}): {ad} · {eski[:60]!r}"
                yol.write_text(metin.replace(eski, yeni), encoding="utf-8")
            f, t, kirmizi, ham = kos(test)
        finally:
            git("checkout", "--", *DOSYALAR)
        eksik = [b for b in beklenen if not any(f" {b} —" in k for k in kirmizi)]
        if not t:
            hukum = "✗ KÖR (0 test — derlenmedi?)\n" + ham
        elif beklenen:
            hukum = f"✗ beklenen kırmızı YOK: {eksik}" if eksik else "KIRMIZI ✓"
        else:
            hukum = "YEŞİL ✓" if not f else "✗ KIRMIZI (kontrol yeşil kalmalıydı)"
        print(f"{ad:<46} fail={f} total={t}  → {hukum}", flush=True)
        for k in kirmizi:
            print("    " + re.sub(r" \(\d+ ms\)$", "", k), flush=True)
        if "✗" in hukum:
            sorun.append(ad)
    n = sum(1 for m in MUTASYONLAR if m[3])
    print("SONUÇ:", f"SORUN: {sorun}" if sorun else f"{n}/{n} MUTASYON BEKLENEN YERDE KIRMIZI · KONTROLLER YEŞİL")
    return 1 if sorun else 0


if __name__ == "__main__":
    sys.exit(main())
