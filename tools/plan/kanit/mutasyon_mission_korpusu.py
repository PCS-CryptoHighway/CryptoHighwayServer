#!/usr/bin/env python3
"""
MISSION KORPUSU ÜRETECİ — mutasyon koşusu (2026-09-10)
  scripts/uret-mission-korpusu.ts · nöbet: tests/mission/mission-korpusu-uretec.test.ts

  MM1 · yön eşiği ters: puan ≥ ESIK → 'SHORT'                       → Y3/Y4 kırmızı
  MM2 · yönsüz satırda BLOCK yerine APPLY_DISPLAYED                  → Y3/Y4 kırmızı
  MM3 · açıklama şablonuna 'Guaranteed profit.' eklenir              → Y5 kırmızı (+main 5)
  MM4 · kimlik rastgele (Math.random) → determinizm ölür             → Y1 kırmızı
  MM5 · kuru koşu kapısı sökülür (`if (YAZ)` → `if (true)`)          → Y8 kırmızı
  MM6 · geniş sepet silinir (7→6 sepet = 36 satır < 40)              → Y2 kırmızı
  KONTROL · zararsız yorum değişikliği                               → yeşil
Yedek DİSKTE (`.orijinal`); SHA karşılaştırması. Koşu İZOLE DB'de
(`scripts/test-izole.sh`).

2026-12-03 (onarım C6): açıklamanın sonundaki damga cümlesi üreteçten söküldü
(HUKUM a4f27c0) — MM3'ün çıpası artık mercek cümlesiyle biten şablondur.
Koşu kökü: `.env.test` bu ağaçta yoksa (paralel çalışma ağacı) ANA deponun
betiği `--rootDir <bu ağaç>` ile koşar; `.env*` hiçbir yere kopyalanmaz.
"""
import hashlib
import re
import shutil
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[3]
BETIK = KOK / "scripts/uret-mission-korpusu.ts"
TEST = "tests/mission/mission-korpusu-uretec.test.ts"
YEDEK = KOK / "tools/plan/kanit/.mutasyon-mission-korpusu"
YEDEK.mkdir(parents=True, exist_ok=True)
ORIJINAL = YEDEK / (BETIK.name + ".orijinal")


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def geri():
    shutil.copyfile(ORIJINAL, BETIK)


def kosu_koku():
    """(cwd, ek argümanlar). Kök TAHMİN edilmez: git'e sorulur, `.env.test` ile doğrulanır."""
    if (KOK / ".env.test").exists():
        return KOK, []
    ortak = subprocess.run(
        ["git", "-C", str(KOK), "rev-parse", "--path-format=absolute", "--git-common-dir"],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    ana = Path(ortak).parent
    if not (ana / ".env.test").exists() or not (ana / "scripts/test-izole.sh").exists():
        sys.exit("🔴 izole koşu kurulamaz: .env.test ne bu ağaçta ne ana depoda (" + str(ana) + ")")
    return ana, ["--rootDir", str(KOK)]


def kos():
    cwd, ek = kosu_koku()
    p = subprocess.run(["bash", "scripts/test-izole.sh", *ek, TEST, "--silent"], cwd=cwd, capture_output=True, text=True)
    out = re.sub(r"\x1b\[[0-9;]*m", "", p.stdout + p.stderr)
    m = re.search(r"Tests:\s+(?:(\d+) failed, )?(\d+) passed, (\d+) total", out)
    if not m:
        return p.returncode, ("?", "?", "0"), out[-800:]
    return p.returncode, (m.group(1) or "0", m.group(2), m.group(3)), ""


def degis(eski, yeni):
    s = BETIK.read_text(encoding="utf-8")
    assert s.count(eski) == 1, "çıpa tekil değil (%d): %r" % (s.count(eski), eski[:70])
    BETIK.write_text(s.replace(eski, yeni, 1), encoding="utf-8")


def main():
    shutil.copyfile(BETIK, ORIJINAL)
    ilk = sha(BETIK)
    rc, (f, p, t), hata = kos()
    print("M0 (temiz)                                         exit=%s  fail=%s pass=%s total=%s" % (rc, f, p, t))
    if rc != 0 or t == "0":
        print("🔴 M0 yeşil değil ya da 0 test"); print(hata); return 1
    sonuc = []

    def adim(ad, uygula, bekle_kirmizi=True):
        geri(); uygula()
        rc, (f, p, t), hata = kos(); geri()
        ok = ((rc != 0) == bekle_kirmizi) and t != "0"
        print("%s %-52s exit=%s (beklenen %s) fail=%s pass=%s total=%s" % ("✅" if ok else "🔴", ad, rc, "≠0" if bekle_kirmizi else "0", f, p, t))
        if t == "0":
            print("    DERLENMEDİ/KOŞMADI — kanıt değil: " + hata[-300:].replace("\n", " | "))
        sonuc.append(ok)

    adim("MM1 · yön eşiği ters (LONG↔SHORT)", lambda: degis(
        "  puan >= ESIK ? 'LONG' : puan <= -ESIK ? 'SHORT' : 'NONE';",
        "  puan >= ESIK ? 'SHORT' : puan <= -ESIK ? 'LONG' : 'NONE';"))
    adim("MM2 · yönsüz satır BLOCK yerine APPLY", lambda: degis(
        "      ? [{ label: 'No direction', cohort: 'ALL', action: 'BLOCK', blockMessage: 'No direction under this lens today. Hold.' }]",
        "      ? [{ label: 'No direction', cohort: 'ALL', action: 'APPLY_DISPLAYED' }]"))
    adim("MM3 · şablona 'Guaranteed profit.'", lambda: degis(
        "`Direction: ${yonEN}. ${mercek.cumleEN}`;",
        "`Direction: ${yonEN}. ${mercek.cumleEN} Guaranteed profit.`;"))
    adim("MM4 · kimlik rastgele", lambda: degis(
        "  uuidv5(`korpus|${mercek}|${sepet}`, KORPUS_NAMESPACE);",
        "  uuidv5(`korpus|${mercek}|${sepet}|${Math.random()}`, KORPUS_NAMESPACE);"))
    adim("MM5 · kuru koşu kapısı sökülür", lambda: degis(
        "  if (YAZ) {\n    const n = await yaz(satirlar);",
        "  if (true) {\n    const n = await yaz(satirlar);"))
    adim("MM6 · geniş sepet silinir (36 satır)", lambda: degis(
        "  { anahtar: 'BTC-ETH-SOL', ad: 'BTC/ETH/SOL 50/30/20', pay: { BTC: 50, ETH: 30, SOL: 20 } },\n", ""))
    adim("KONTROL · yorum değişir", lambda: degis(
        "// ── Sabitler (kural tablosunun kod karşılığı) ──", "// ── Sabitler (kural tablosunun kod karsiligi, kontrol) ──"), bekle_kirmizi=False)

    geri()
    rc, _, _ = kos()
    ayni = sha(BETIK) == ilk
    print("\nGERİ → M0 exit=%s · dosya bire bir: %s" % (rc, ayni))
    return 0 if all(sonuc) and rc == 0 and ayni else 1


if __name__ == "__main__":
    sys.exit(main())
