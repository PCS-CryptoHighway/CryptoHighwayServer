#!/usr/bin/env python3
"""
AÇILIŞ CEVABINDAKİ POZİSYON (TH-4 b) — mutasyon koşusu (2026-12-03)
  kaynak: src/features/leverage/deployment/acilan-pozisyon.ts
          src/features/leverage/deployment/deployment.controller.ts
          src/features/leverage/activeMission/activeMission.service.ts
            (yalnız M14 · M16 — P7'nin iddiası oradaki fiyat kalkanına dayanır;
             bu dal o dosyayı DEĞİŞTİRMEZ, koşucu yalnız geçici bozar + geri yazar)
  nöbet:  tests/leverage/acilis-cevabi-pozisyon.test.ts

  M1  · temizleyici atlanır (ham satır döner)         → P1 Long · P1 Short · P5 görünür
  M2  · canlı PnL katmanı atlanır                     → P1 Long · P1 Short · P4 · P7 ×2 (vakum)
  M3  · controller pozisyonu eklemez                  → P1 Long · P1 Short · P2
  M4  · alan yokken `null` yazılır                    → P3 · P4 · P4b
  M5  · pozisyon emrin alanlarını ezer                → P1 Long · P2
  M6  · OPEN filtresi sökülür                         → P5 kapanmış
  M7  · sahiplik filtresi sökülür                     → P5 başkasının
  M8  · FILLED kapısı sökülür                         → P5 PENDING
  M9  · sessiz düşüş yerine fırlatır                  → P4 · P4b
  M10 · sinyal (MISSION) filtresi sökülür             → P5 sinyal
  M11 · `orderId` süzgeci sökülür                     → P6
  M12 · `orderId` yerine "en yeni açık pozisyon"      → P6 (yalnız sıradan bağımsız sonda yakalar)
  M13 · satır okuması (`findFirst`) try'ın dışına      → P4b (P4 bunu görmez)
  M14 · PnL katmanı fiyat hatasını yutmaz (fırlatır)   → P7 fırlatır
  M15 · fiyat yoksa alan atlanır (eski YANLIŞ iddia)   → P7 fırlatır · P7 FALLBACK
  M16 · FALLBACK yer tutucusu fiyat sayılır            → P7 FALLBACK (sahte kâr)
  KONTROL · yalnız yorum değişir                      → yeşil

Hüküm `✕` satırlarından okunur: her mutasyonun BEKLENEN testleri kırmızı
olmak zorundadır (yalnız "bir şey kırıldı" yetmez). `Tests: 0 total` =
DERLENMEDİ/KÖR — kanıt değildir. Yedek DİSKTE (`.mutasyon-pozisyon-acilis/`,
.gitignore'da); `finally` geri yazar, SHA karşılaştırılır. Hedef dosyalar
kirliyse BAŞLAMAZ. Koşu İZOLE DB'de (`scripts/test-izole.sh`); `.env.test` bu
ağaçta yoksa ANA deponun betiği `--rootDir <bu ağaç>` ile koşar — `.env*`
hiçbir yere kopyalanmaz.

Bir mutasyon BİRDEN ÇOK düzenleme taşıyabilir (sırayla uygulanır; her çıpa o
anki metinde TEKİL olmak zorundadır). `--yalniz M11,M12` yalnız M0 + seçilen
mutasyonları koşar (ara doğrulama); depodaki karne TAM koşunun çıktısıdır.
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
SERVICE = KOK / "src/features/leverage/activeMission/activeMission.service.ts"
TEST = "tests/leverage/acilis-cevabi-pozisyon.test.ts"
DOSYALAR = [HELPER, CTRL, SERVICE]
YEDEK = KOK / "tools/plan/kanit/.mutasyon-pozisyon-acilis"
YEDEK.mkdir(parents=True, exist_ok=True)

CEVAP = "    res.status(201).json({ data: position ? { ...data, position } : data });"
LONG = "Long (REINFORCE)"
SHORT = "Short (ATTACK)"
P2 = "data − position"
P3 = "LIMIT (PENDING)"
P4 = "canlı PnL katmanı patlar"
P4B = "veritabanı okuması (findFirst) reddedilir"
P6 = "ikinci cevap BU emrin pozisyonunu taşır"
P7_HATA = "fiyat okuması fırlatır"
P7_YER = "fiyat yer tutucu (FALLBACK)"

# (ad, dosya, [(eski, yeni), ...], beklenen kırmızı testler)
MUTASYONLAR = [
    ("M1 temizleyici atlanır", HELPER,
     [("    return sanitizeMission(canli);",
       "    return { ...canli } as Record<string, unknown>;")],
     [LONG, SHORT, "OPEN + kendi + MARKETPLACE"]),
    ("M2 canlı PnL katmanı atlanır", HELPER,
     [("    const [canli] = await getActiveMissionsWithPnl([satir]);",
       "    const [canli] = [satir];")],
     [LONG, SHORT, P4, P7_HATA, P7_YER]),
    ("M3 controller pozisyonu eklemez", CTRL,
     [(CEVAP, "    res.status(201).json({ data });")],
     [LONG, SHORT, P2]),
    ("M4 alan yokken null yazılır", CTRL,
     [(CEVAP, "    res.status(201).json({ data: { ...data, position: position ?? null } });")],
     [P3, P4, P4B]),
    ("M5 pozisyon emrin alanlarını ezer", CTRL,
     [(CEVAP, "    res.status(201).json({ data: position ? { ...data, ...position, position } : data });")],
     [LONG, P2]),
    ("M6 OPEN filtresi sökülür", HELPER,
     [("        status: ActiveMissionStatus.OPEN,\n", "")],
     ["kapanmış satır"]),
    ("M7 sahiplik filtresi sökülür", HELPER,
     [("        orderId: order.id,\n        userId,\n", "        orderId: order.id,\n")],
     ["başkasının satırı"]),
    ("M8 FILLED kapısı sökülür", HELPER,
     [("  if (order.status !== DeploymentStatus.FILLED) return undefined;\n", "")],
     ["dolmamış emir (PENDING)"]),
    ("M9 sessiz düşüş yerine fırlatır", HELPER,
     [("{ orderId: order.id, error });\n    return undefined;",
       "{ orderId: order.id, error });\n    throw error;")],
     [P4, P4B]),
    ("M10 sinyal filtresi sökülür", HELPER,
     [("        source: { not: DeploymentSource.MISSION },\n", "")],
     ["sinyal (MISSION) satırı"]),
    # Onarım (2026-12-03): şüpheci inceleme `orderId` satırını sildi ve süit
    # 10/10 YEŞİL kaldı — her fikstür oyuncusunun tek pozisyonu vardı.
    ("M11 orderId süzgeci sökülür", HELPER,
     [("        orderId: order.id,\n", "")],
     [P6]),
    # "Az önce açılan = en yeni açık pozisyon" — makul görünen ama yanlış
    # uygulama: ikinci cevapta DOĞRU satırı verir, yalnız sıradan bağımsız
    # sonda (ilk emir ayrıca sorulur) onu yakalar.
    ("M12 orderId yerine en yeni açık pozisyon", HELPER,
     [("        orderId: order.id,\n        userId,\n", "        userId,\n"),
      ("      },\n    });\n    if (!satir) return undefined;\n",
       "      },\n      orderBy: { openedAt: 'desc' },\n    });\n    if (!satir) return undefined;\n")],
     [P6]),
    # Onarım (2026-12-03): üretimde try/catch'in fiilen koruduğu tek okuma
    # satır okumasıdır (fiyat hataları PnL katmanında yutulur). P4 yalnız
    # PnL katmanını patlatıyordu — okuma try'ın dışına taşınınca süit yeşildi.
    ("M13 satır okuması try dışına", HELPER,
     [("  try {\n", ""),
      ("    if (!satir) return undefined;\n", "    if (!satir) return undefined;\n  try {\n")],
     [P4B]),
    # Onarım (2026-12-03): rapor ve başlık yorumu "fiyat künyesi düşerse alan
    # yok" diyordu — YANLIŞTI. P7 doğrusunu çiviler; üç mutasyon üç yoldan bozar.
    ("M14 fiyat hatası yutulmaz", SERVICE,
     [("        logger.error(`${scope}.price_fetch_failed`, { symbol, error });\n",
       "        throw error;\n")],
     [P7_HATA]),
    ("M15 fiyat yoksa alan atlanır", HELPER,
     [("    const [canli] = await getActiveMissionsWithPnl([satir]);\n",
       "    const [canli] = await getActiveMissionsWithPnl([satir]);\n    if (canli === satir) return undefined;\n")],
     [P7_HATA, P7_YER]),
    ("M16 FALLBACK fiyat sayılır", SERVICE,
     [("          logger.warn(`${scope}.price_placeholder_skipped`, { symbol });\n          return;\n",
       "          logger.warn(`${scope}.price_placeholder_skipped`, { symbol });\n")],
     [P7_YER]),
    ("KONTROL yalnız yorum değişir", HELPER,
     [("  // Dolmamış emrin pozisyonu yoktur — DB'ye hiç gidilmez.",
       "  // Dolmamış emrin pozisyonu yoktur — DB'ye hiç gidilmez. (kontrol)")],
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


def uygula(metin: str, degisiklikler, ad: str) -> str:
    for eski, yeni in degisiklikler:
        n = metin.count(eski)
        assert n == 1, f"çıpa tekil değil ({n}): {ad} · {eski[:60]!r}"
        metin = metin.replace(eski, yeni, 1)
    return metin


def secim():
    """`--yalniz M11,M12` → {"M11", "M12"}; yoksa None (tam koşu)."""
    if "--yalniz" not in sys.argv:
        return None
    i = sys.argv.index("--yalniz")
    if i + 1 >= len(sys.argv):
        sys.exit("kullanım: --yalniz M11,M12")
    return {k.strip() for k in sys.argv[i + 1].split(",") if k.strip()}


def main() -> int:
    kirli = subprocess.run(
        ["git", "-C", str(KOK), "status", "--porcelain", "--", *[str(d) for d in DOSYALAR], TEST],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    if kirli:
        print("🔴 hedef dosyalar kirli — mutasyon koşusu başlamaz:\n" + kirli)
        return 1
    secilen = secim()
    koslacak = [m for m in MUTASYONLAR if secilen is None or m[0].split()[0] in secilen]
    if secilen is not None:
        bilinmeyen = secilen - {m[0].split()[0] for m in MUTASYONLAR}
        if bilinmeyen:
            sys.exit(f"🔴 bilinmeyen mutasyon: {sorted(bilinmeyen)}")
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
        for ad, dosya, degisiklikler, beklenen in koslacak:
            s = dosya.read_text(encoding="utf-8")
            dosya.write_text(uygula(s, degisiklikler, ad), encoding="utf-8")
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
    n = sum(1 for m in koslacak if m[3])
    kontrol = any(not m[3] for m in koslacak)
    ozet = f"{n}/{n} MUTASYON BEKLENEN YERDE KIRMIZI" + (" · KONTROL YEŞİL" if kontrol else "")
    if secilen is not None:
        ozet = "KISMİ KOŞU (" + ",".join(sorted(secilen)) + ") · " + ozet
    print("SONUÇ:", ozet if not sorun else f"SORUN: {sorun}")
    return 0 if not sorun and son == ilk else 1


if __name__ == "__main__":
    sys.exit(main())
