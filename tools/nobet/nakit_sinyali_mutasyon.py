#!/usr/bin/env python3
"""NAKİT SİNYALİ — MUTASYON SINAVI (2026-12-03)

Soru: tests/mission/nakit-sinyali.test.ts ısırıyor mu? Her mutasyon kuralın BİR
parçasını bozar ve en az bir iddiayı KIRMALIDIR; yalnız yorum değiştiren KONTROL
yeşil kalmalıdır.

⚠ DERLENMEYEN MUTASYON KANIT DEĞİLDİR ("Tests:" yok · "0 total" · "Test suite failed
to run" → DERLENMEDİ yazılır, kırmızı sayılmaz).

`.env.test` bu ağaçta yoksa (çalışma ağacı) koşu ANA depodan `--rootDir <bu ağaç>`
ile yapılır — `.env*` hiçbir yere kopyalanmaz.

Koşum:  python3 tools/nobet/nakit_sinyali_mutasyon.py [M1 M4 …]
Karne:  tools/nobet/nakit-sinyali-mutasyon-karnesi.txt (yalnız tam koşumda yazılır)
"""
import re
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[2]
KARNE = KOK / "tools/nobet/nakit-sinyali-mutasyon-karnesi.txt"
SUIT = "tests/mission/nakit-sinyali.test.ts"
NAKIT = "src/features/mission/sinyal-nakit.ts"
TUR = "src/features/mission/mission.cycle.service.ts"
SERVIS = "src/features/mission/mission.service.ts"
DOGRULA = "src/features/mission/intel-panel.dogrula.ts"
SITE = "src/features/app/gunun-sinyali.ts"

# `updateCurrentSignal`in alıcı satırı (aynı satır `createSignal`de de var; çapa şablon adıyla tekilleşir).
GUNCELLE_ALICILARI = """    const takipciler = await sinyalTakipcileri();
    if (takipciler.length > 0) {
      const payloads = takipciler.map(oyuncu => ({
        userId: oyuncu.id,
        topic: NotificationTopic.SIGNAL,
        templateKey: 'signal_updated',"""

# (ad, dosya, eski, yeni, bozulan kural)
MUTASYONLAR = [
    ("M1", TUR,
     ".filter(asset => asset.percentage > 0 && !nakitMi(asset.symbol))\n"
     "    .map(asset => ({\n      symbol: normalizeTradingSymbol(asset.symbol),\n"
     "      percentage: asset.percentage,\n    }));",
     ".filter(asset => asset.percentage > 0)\n"
     "    .map(asset => ({\n      symbol: normalizeTradingSymbol(asset.symbol),\n"
     "      percentage: asset.percentage,\n    }))\n    .filter(asset => !nakitMi(asset.symbol));",
     "ESKİ KUSUR: nakit, ticaret çevirisinden SONRA aranır"),
    ("M2", SERVIS, "computeTargetForUser(userId, cycle, allocations, nakitYuzdesi(signal.assets))",
     "computeTargetForUser(userId, cycle, allocations, nakitYuzdesi([]))",
     "nakit payı ölçeklemeye girmez → BTC 100'e büyür"),
    ("M3", TUR, "(nakitMi(s) ? NAKIT_SEMBOLU : normalizeTradingSymbol(s))", "normalizeTradingSymbol(s)",
     "oyuncu dağılımında nakdin CASH/P1X yazılışı tanınmaz"),
    ("M4", TUR, "  targetMargins.delete(NAKIT_SEMBOLU);\n", "",
     "nakit hedefi emir listesinde kalır"),
    ("M5", SERVIS, "if (kapanmayan > 0) {", "if (kapanmayan > 1e9) {",
     "besleme karanlıkken 'kapatıldı' denir"),
    ("M6", SERVIS, "const satildi = kapananlar.length > 0;", "const satildi = kapananlar.length >= 0;",
     "boş basışa da 'kapatıldı' denir"),
    ("M7", SERVIS, "if (cycle.assets.length > 0) await closeCycle(cycle.id);", "await closeCycle(cycle.id);",
     "her basış herkesin turunu kapatır (basış başına boş tur)"),
    ("M8", SERVIS, "if (muhur === 'MUHURLENDI') sinyaliSeriyeSay(userId);", "",
     "satış günü seriye sayılmaz"),
    ("M9", NAKIT, "new Set([NAKIT_SEMBOLU, 'CASH', 'P1X'])", "new Set(['CASH', 'P1X'])",
     "panelin sembolü listeden düşer (eski liste)"),
    ("M10", TUR, "`${yon}#${canonical}`", "`${yon}|${canonical}`",
     "tur kimliği değişir → canlıdaki açık tur kopar"),
    ("M11", DOGRULA, "temiz.truePositionLabel = '';", "void 0;",
     "satış günü boş yönle yayınlanamaz"),
    ("M12", SITE, "satisSinyaliMi(s.varliklar) ? null : s.yon", "s.yon",
     "site '100% CASH'in üstüne dünkü yönü basar"),
    ("M13", SERVIS, "        { missionProgress: { lastSignalSealDate: { not: null } } },\n", "",
     "ESKİ KUSUR: satış günü basan oyuncu 'yeni sinyal' listesinden düşer"),
    ("M14", SERVIS, "lastSignalSealDate: { not: null }",
     "lastSignalSealDate: { gte: new Date(Date.now() - 7 * 86_400_000) }",
     "bir haftadan uzun nakitte bekleyen listeden düşer"),
    ("M21", SERVIS, "lastSignalSealDate: { not: null }", "currentStreak: { gte: 0 }",
     "sinyale hiç basmamış LFA oyuncusuna da bildirim gider"),
    ("M15", SERVIS, "        { userMissionSessions: { some: { status: 'OPEN' } } },\n", "",
     "mühür alanından önce basmış, pozisyonu duran oyuncu listeden düşer"),
    ("M16", SERVIS, GUNCELLE_ALICILARI,
     GUNCELLE_ALICILARI.replace("await sinyalTakipcileri()", "(await prisma.userMissionSession.findMany({ where: "
                                "{ status: 'OPEN' }, select: { userId: true } })).map(o => ({ id: o.userId }))"),
     "'güncelle' düğmesi eski listeye (yalnız açık oturum) döner"),
    ("M17", SERVIS, "message: 'All signal positions have been closed.',",
     "message: 'Tüm sinyal pozisyonları kapatıldı.',",
     "İngilizce oyuncu satış günü Türkçe cümle görür"),
    ("M18", SERVIS, "const satildi = kapananlar.length > 0;",
     "const satildi = kapananlar.length > 0 || existingOpenSession !== null;",
     "ESKİ KUSUR: açık oturum tek başına 'kapatıldı' dedirtir"),
    ("M19", SERVIS, "if (muhur === 'MUHURLENDI') sinyaliSeriyeSay(userId);",
     "if (kapananlar.length > 0 || muhur === 'MUHURLENDI') sinyaliSeriyeSay(userId);",
     "aynı anda iki basışta XP iki kez yazılır"),
    ("M20", DOGRULA, "    hatalar.push('truePositionLabel: yön seçilmedi",
     "    void String('truePositionLabel: yön seçilmedi",
     "yönsüz alımın sebebi panelde okunmaz ('received null')"),
    ("M22", DOGRULA, "    temiz.truePositionLabel = '';\n", "",
     "satış günü formda kalan dünkü yön kayda geçer (doğru açıklama 400 alır)"),
]
KONTROL = ("K", TUR, "const toInteger = (num: number) => Math.floor(num);",
           "const toInteger = (num: number) => Math.floor(num); // kontrol: yalnız yorum", "yalnız yorum değişir")


def kosu_koku() -> tuple[Path, list[str]]:
    if (KOK / ".env.test").exists():
        return KOK, []
    ortak = Path(subprocess.run(["git", "-C", str(KOK), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, check=True).stdout.strip())
    if not (ortak.parent / ".env.test").exists():
        sys.exit("🔴 .env.test ne bu ağaçta ne ana depoda — izole koşu kurulamaz")
    return ortak.parent, ["--rootDir", str(KOK)]


def kos() -> tuple[str, str, list[str]]:
    ana, ek = kosu_koku()
    r = subprocess.run(["npm", "run", "test:izole", "--", *ek, SUIT, "--forceExit"],
                       cwd=ana, capture_output=True, text=True)
    c = re.sub(r"\x1b\[[0-9;]*m", "", r.stdout + r.stderr)
    satir = [l.strip() for l in c.splitlines() if l.startswith("Tests:")]
    if not satir or re.search(r"Tests:\s+0 total", satir[-1]) or "Test suite failed to run" in c:
        return "DERLENMEDİ", satir[-1] if satir else c[-300:].replace("\n", " "), []
    dusen = [l.strip()[2:].strip()[:80] for l in c.splitlines() if l.strip().startswith("✕")]
    return ("KIRMIZI" if "failed" in satir[-1] else "YEŞİL"), satir[-1], dusen


def sina(dosya: str, eski: str, yeni: str) -> tuple[str, str, list[str]]:
    yol = KOK / dosya
    asil = yol.read_text(encoding="utf-8")
    if asil.count(eski) != 1:
        sys.exit(f"🔴 çapa {asil.count(eski)} kez bulundu (1 olmalı): {dosya} · {eski[:60]!r}")
    yol.write_text(asil.replace(eski, yeni), encoding="utf-8")
    try:
        return kos()
    finally:
        yol.write_text(asil, encoding="utf-8")


def main(secili: list[str]) -> int:
    karne = ["NAKİT SİNYALİ — MUTASYON KARNESİ (2026-12-03)", f"Süit: {SUIT}", ""]
    tamam = True
    for ad, dosya, eski, yeni, kural in [*MUTASYONLAR, KONTROL]:
        if secili and ad not in secili:
            continue
        sonuc, satir, dusen = sina(dosya, eski, yeni)
        iyi = sonuc == ("YEŞİL" if ad == "K" else "KIRMIZI")
        tamam &= iyi
        for s in [f"{'✅' if iyi else '❌'} {ad} · {kural} → {sonuc} · {satir}", *(f"      ✕ {d}" for d in dusen)]:
            print(s, flush=True)
            karne.append(s)
    if not secili:
        KARNE.write_text("\n".join(karne) + "\n", encoding="utf-8")
    return 0 if tamam else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
