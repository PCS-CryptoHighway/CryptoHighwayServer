#!/usr/bin/env python3
"""
AÇILIŞ CEVABINDAKİ POZİSYON (TH-4 b) — mutasyon koşusu (2026-12-03)
  kaynak: src/features/leverage/deployment/acilan-pozisyon.ts
          src/features/leverage/deployment/deployment.controller.ts
  nöbet:  tests/leverage/acilis-cevabi-pozisyon.test.ts

  M1  · temizleyici atlanır (ham satır döner)         → P1 Long · P1 Short · P5 görünür
  M2  · canlı PnL katmanı atlanır                     → P1 Long · P1 Short · P4
  M3  · controller pozisyonu eklemez                  → P1 Long · P1 Short · P2
  M4  · alan yokken `null` yazılır                    → P3 · P4
  M5  · pozisyon emrin alanlarını ezer                → P1 Long · P2
  M6  · OPEN filtresi sökülür                         → P5 kapanmış
  M7  · sahiplik filtresi sökülür                     → P5 başkasının
  M8  · FILLED kapısı sökülür                         → P5 PENDING
  M9  · sessiz düşüş yerine fırlatır                  → P4
  M10 · sinyal (MISSION) filtresi sökülür             → P5 sinyal
  KONTROL · yalnız yorum değişir                      → yeşil

Hüküm `✕` satırlarından okunur: her mutasyonun BEKLENEN testleri kırmızı
olmak zorundadır (yalnız "bir şey kırıldı" yetmez). `Tests: 0 total` =
DERLENMEDİ/KÖR — kanıt değildir. Yedek DİSKTE (`.mutasyon-pozisyon-acilis/`,
.gitignore'da); `finally` geri yazar, SHA karşılaştırılır. Hedef dosyalar
kirliyse BAŞLAMAZ. Koşu İZOLE DB'de (`scripts/test-izole.sh`); `.env.test` bu
ağaçta yoksa ANA deponun betiği `--rootDir <bu ağaç>` ile koşar — `.env*`
hiçbir yere kopyalanmaz.
"""
import hashlib
import re
import shutil
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[3]
HELPER = KOK / "src/features/leverage/deployment/acilan-pozisyon.ts"
CTRL = KOK / "src/features/leverage/deployment/deployment.controller.ts"
TEST = "tests/leverage/acilis-cevabi-pozisyon.test.ts"
DOSYALAR = [HELPER, CTRL]
YEDEK = KOK / "tools/plan/kanit/.mutasyon-pozisyon-acilis"
YEDEK.mkdir(parents=True, exist_ok=True)

CEVAP = "    res.status(201).json({ data: position ? { ...data, position } : data });"
LONG = "Long (REINFORCE)"
SHORT = "Short (ATTACK)"
P2 = "data − position"
P3 = "LIMIT (PENDING)"
P4 = "canlı PnL katmanı patlar"

MUTASYONLAR = [
    ("M1 temizleyici atlanır", HELPER,
     "    return sanitizeMission(canli);",
     "    return { ...canli } as Record<string, unknown>;",
     [LONG, SHORT, "OPEN + kendi + MARKETPLACE"]),
    ("M2 canlı PnL katmanı atlanır", HELPER,
     "    const [canli] = await getActiveMissionsWithPnl([satir]);",
     "    const [canli] = [satir];",
     [LONG, SHORT, P4]),
    ("M3 controller pozisyonu eklemez", CTRL,
     CEVAP, "    res.status(201).json({ data });",
     [LONG, SHORT, P2]),
    ("M4 alan yokken null yazılır", CTRL,
     CEVAP, "    res.status(201).json({ data: { ...data, position: position ?? null } });",
     [P3, P4]),
    ("M5 pozisyon emrin alanlarını ezer", CTRL,
     CEVAP, "    res.status(201).json({ data: position ? { ...data, ...position, position } : data });",
     [LONG, P2]),
    ("M6 OPEN filtresi sökülür", HELPER,
     "        status: ActiveMissionStatus.OPEN,\n", "",
     ["kapanmış satır"]),
    ("M7 sahiplik filtresi sökülür", HELPER,
     "        orderId: order.id,\n        userId,\n", "        orderId: order.id,\n",
     ["başkasının satırı"]),
    ("M8 FILLED kapısı sökülür", HELPER,
     "  if (order.status !== DeploymentStatus.FILLED) return undefined;\n", "",
     ["dolmamış emir (PENDING)"]),
    ("M9 sessiz düşüş yerine fırlatır", HELPER,
     "{ orderId: order.id, error });\n    return undefined;",
     "{ orderId: order.id, error });\n    throw error;",
     [P4]),
    ("M10 sinyal filtresi sökülür", HELPER,
     "        source: { not: DeploymentSource.MISSION },\n", "",
     ["sinyal (MISSION) satırı"]),
    ("KONTROL yalnız yorum değişir", HELPER,
     "  // Dolmamış emrin pozisyonu yoktur — DB'ye hiç gidilmez.",
     "  // Dolmamış emrin pozisyonu yoktur — DB'ye hiç gidilmez. (kontrol)",
     []),
]


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def yedek(p: Path) -> Path:
    return YEDEK / (p.name + ".orijinal")


def geri():
    for d in DOSYALAR:
        shutil.copyfile(yedek(d), d)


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
    p = subprocess.run(["bash", "scripts/test-izole.sh", TEST, *ek], cwd=cwd, capture_output=True, text=True)
    out = re.sub(r"\x1b\[[0-9;]*m", "", p.stdout + p.stderr)
    m = re.search(r"Tests:\s+(?:(\d+) failed, )?(?:(\d+) passed, )?(\d+) total", out)
    kirmizi = [s.strip() for s in out.splitlines() if s.strip().startswith("✕")]
    if not m:
        return p.returncode, (0, 0, 0), kirmizi, out[-1200:]
    return p.returncode, (int(m.group(1) or 0), int(m.group(2) or 0), int(m.group(3))), kirmizi, ""


def main() -> int:
    kirli = subprocess.run(
        ["git", "-C", str(KOK), "status", "--porcelain", "--", *[str(d) for d in DOSYALAR], TEST],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    if kirli:
        print("🔴 hedef dosyalar kirli — mutasyon koşusu başlamaz:\n" + kirli)
        return 1
    for d in DOSYALAR:
        shutil.copyfile(d, yedek(d))
    ilk = {d: sha(d) for d in DOSYALAR}
    sorun = []
    try:
        rc, (f, ps, t), kir, ham = kos()
        print(f"M0 (temiz){'':<34} rc={rc} fail={f} pass={ps} total={t}", flush=True)
        if t == 0 or f:
            print("🔴 M0 yeşil değil ya da 0 test\n" + ham)
            return 1
        for ad, dosya, eski, yeni, beklenen in MUTASYONLAR:
            s = dosya.read_text(encoding="utf-8")
            assert s.count(eski) == 1, f"çıpa tekil değil ({s.count(eski)}): {ad}"
            dosya.write_text(s.replace(eski, yeni, 1), encoding="utf-8")
            try:
                rc, (f, ps, t), kir, ham = kos()
            finally:
                geri()
            eksik = [b for b in beklenen if not any(b in k for k in kir)]
            if t == 0:
                hukum = "KÖR ✗ (0 test — derlenmedi?)"
            elif not beklenen:
                hukum = "YEŞİL ✓" if f == 0 else "KIRMIZI ✗ (kontrol yeşil kalmalıydı)"
            elif eksik:
                hukum = f"✗ beklenen kırmızı YOK: {eksik}"
            else:
                hukum = "KIRMIZI ✓ (beklenen testler)"
            print(f"{ad:<44} rc={rc} fail={f} pass={ps} total={t}  → {hukum}", flush=True)
            for k in kir:
                print(f"    {k}", flush=True)
            if t == 0 and ham:
                print(ham, flush=True)
            if "✗" in hukum:
                sorun.append(ad)
    finally:
        geri()
    son = {d: sha(d) for d in DOSYALAR}
    print("SHA geri dönüş:", "AYNI ✓" if son == ilk else "FARKLI ✗")
    print("SONUÇ:", "10/10 MUTASYON BEKLENEN YERDE KIRMIZI · KONTROL YEŞİL" if not sorun else f"SORUN: {sorun}")
    return 0 if not sorun and son == ilk else 1


if __name__ == "__main__":
    sys.exit(main())
