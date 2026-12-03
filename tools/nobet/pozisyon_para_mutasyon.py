#!/usr/bin/env python3
"""
POZİSYON PARASI — mutasyon koşusu (2026-12-03)

Her mutasyon kaynakta TEK kuralı geçici bozar, ilgili süiti izole veritabanında koşar, dosyayı geri yazar. Her biri en az
bir testi kırmızıya çevirmek zorundadır. `DERLENMEDİ` kanıt değildir. Karne: `pozisyon-para-mutasyon-karnesi.txt`.

  python3 tools/nobet/pozisyon_para_mutasyon.py            # hepsi (karne yazılır)
  python3 tools/nobet/pozisyon_para_mutasyon.py K1 W2      # yalnız seçilenler
"""
import re
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[2]
KARNE = Path(__file__).with_name("pozisyon-para-mutasyon-karnesi.txt")

POZ = "src/features/leverage/activeMission/activeMission.service.ts"
SINYAL = "src/features/mission/mission.service.ts"
IZLEYICI = "src/features/leverage/activeMission/liquidation.watcher.ts"
ISCI = "src/workers/activeMission.worker.ts"
HESAP = "src/features/user/user.service.ts"
MISAFIR = "src/features/user/guest-prune.service.ts"
BETIK = "src/scripts/close-all-positions.ts"
ACILIS = "src/features/leverage/deployment/deployment.service.ts"
TUR = "src/features/mission/mission.cycle.service.ts"

YARIS = "tests/leverage/pozisyon-para-yarisi.test.ts"
HAVUZ = "tests/leverage/toplu-likidasyon-havuzu.test.ts"
YAYIN = "tests/leverage/pozisyon-degisimi-yayini.test.ts"
HAYALET = "tests/leverage/kapanan-pozisyon-hayaleti.test.ts"
LISTE = "tests/mission/sinyal-pozisyon-kari.test.ts"
ARAC = "tests/scripts/close-all-positions.test.ts"

KAPANIS_HESABI = "      const { refund, craftedP1x } = kapanisHesabi(currentPos, currentPrice!, closeReason);\n"
KUYRUK_HATASI = "          .catch(error => logger.error('closePosition.leaderboard_failed', { positionId, error }));\n"
FOTOGRAF = "    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },\n"
CUZDAN_OKU = "      prisma.memoryCore.findUniqueOrThrow({ where: { userId }, include: { poolBalances: true } }),\n"

# (ad, dosya, süit, [(eski, yeni), ...], bozulan kural)
MUTASYONLAR = [
    ("K1", POZ, YARIS, [(' ORDER BY "id" FOR UPDATE`', ' ORDER BY "id"`')],
     "pozisyon kilidi sökülür (yalnız cüzdan kilidi kalır)"),
    ("K2", POZ, YARIS, [("grossPnl.minus(pos.settledP1x ?? new Decimal(0))", "grossPnl")],
     "ödenmiş kâr kapanıştan düşülmez"),
    ("K3", POZ, YARIS, [("kapanisKaydi(guncel.get(aday.id) ?? aday)", "kapanisKaydi(aday)")],
     "toplu kapanış transaction dışındaki satırdan hesaplar"),
    ("K4", POZ, YARIS,
     [("for (const p of await acikPozisyonlariKilitle(tx, userId, profitable.map(x => x.id))) {", "for (const p of profitable) {")],
     "hasat satırları baştan kilitlemez (kilit sırası bozulur)"),
    ("K5", POZ, YARIS, [("  await cuzdaniKilitle(tx, userId);\n", "")],
     "kapanış cüzdanı satırı yazdıktan sonra kilitler"),
    ("H1", MISAFIR, YARIS, [(' ORDER BY "id" FOR UPDATE`', ' ORDER BY "id"`')],
     "hesap silme pozisyonları kilitlemez"),
    ("H2", MISAFIR, YARIS, [("if (hak === 1 || ", "if (hak > 0 || ")],
     "kilitlenmede düşen silme baştan denenmez"),
    ("R1", ACILIS, YARIS, [("        await cuzdaniKilitle(tx, cmd.userId);\n", "")],
     "risk tavanı cüzdan kilidi olmadan okunur"),
    ("R2", ACILIS, YARIS,
     [("        if (new Decimal(cmd.baseEnergy).gt(available)) {",
       "        const acik = await tx.memoryCore.count({ where: { userId: cmd.userId, strategyMode: 'BARBELL' } });\n"
       "        if (acik && new Decimal(cmd.baseEnergy).gt(available)) {")],
     "Barbell o an kapanırsa risk tavanı atlanır"),
    ("U1", TUR, YARIS, [(FOTOGRAF, "")], "UYGULA cüzdan ile pozisyonları ayrı anlarda okur"),
    ("U2", TUR, YARIS,
     [(FOTOGRAF, ""), (CUZDAN_OKU, ""), ("const [memoryCore, openMissionPositions] =", "const [openMissionPositions, memoryCore] ="),
      ("        },\n      }),\n    ],\n", "        },\n      }),\n" + CUZDAN_OKU + "    ],\n")],
     "UYGULA yalnız okuma sırasını çevirir (para bu kez eksik sayılır)"),
    ("L1", POZ, HAVUZ,
     [(KAPANIS_HESABI, KAPANIS_HESABI
       + "      if (closeReason === 'LIQUIDATION') await yuksekSuIsaretiYaz(userId, 'ceremony.firstFall', '1', 'server');\n")],
     "ilk düşüş çapası kapanış transaction'ının içinde yazılır"),
    ("L2", ACILIS, HAVUZ, [("getAvailableMarketMargin(cmd.userId, tx)", "getAvailableMarketMargin(cmd.userId)")],
     "emir açılışı risk tavanını ayrı bağlantıdan okur"),
    ("S1", SINYAL, YARIS,
     [("await acikPozisyonlariKilitle(tx, params.userId, [params.position.id]);",
       "await tx.activeMission.findMany({ where: { id: params.position.id, status: ActiveMissionStatus.OPEN } });")],
     "büyütme satırı kilitsiz okur"),
    ("S2", SINYAL, YARIS, [("const eklenen = hedef.minus(current.baseEnergy);", "const eklenen = params.addEnergy;")],
     "hedefe ulaşılmışken ikinci basış da para çeker"),
    ("P1", POZ, YAYIN,
     [("    hasatEdilen.forEach(item => publishPositionUpdated(item.position));\n",
       "    (await prisma.activeMission.findMany({ where: { userId } })).forEach(publishPositionUpdated);\n")],
     "hasat, ödemeden sonra satırları yeniden okur"),
    ("P2", POZ, YAYIN,
     [("        leaderboardQueue\n          .add('entry', {", "        await leaderboardQueue\n          .add('entry', {"),
      (KUYRUK_HATASI, "          ;\n")],
     "kapanış sıralama kuyruğunu bekler"),
    ("Y1", SINYAL, YAYIN,
     [("    return { guncel, eklenen };\n", "    publishPositionUpdated(guncel);\n    return { guncel, eklenen };\n")],
     "büyütme yayını işlemin içinde"),
    ("Y2", POZ, YAYIN,
     [("        hasatEdilen.push({ position: isaretlenen, pnl });\n",
       "        publishPositionUpdated(isaretlenen);\n        hasatEdilen.push({ position: isaretlenen, pnl });\n")],
     "hasat yayını işlemin içinde"),
    ("W1", IZLEYICI, HAYALET, [(" &&\n      !this.mezar.gomuluMu(pos.id)\n", "\n")],
     "izleyici kapanan kimliğe bakmaz"),
    ("W2", ISCI, HAYALET, [("position.status !== 'OPEN' || this.mezar.gomuluMu(position.id)", "position.status !== 'OPEN'")],
     "işçi kapanan kimliğe bakmaz"),
    ("W3", IZLEYICI, HAYALET, [("      this.kapandi(pos);\n      // `null`", "      // `null`")],
     "izleyici boş kapatma denemesinde pozisyonu düşürmez"),
    ("W4", ISCI, HAYALET, [("      this.removeFromCache(pos);\n      // LİKİDASYON", "      // LİKİDASYON")],
     "işçi boş kapatma denemesinde pozisyonu düşürmez"),
    ("W5", ISCI, HAYALET,
     [("    const olaylaGelen = new Set", "    this.openMissions.clear();\n    const olaylaGelen = new Set")],
     "işçi yüklemesi o sırada gelen olayı siler"),
    ("W6", IZLEYICI, HAYALET,
     [("    const olaylaGelen = new Set", "    this.byBase.clear();\n    const olaylaGelen = new Set")],
     "izleyici yüklemesi o sırada gelen olayı siler"),
    ("G1", SINYAL, LISTE, [("return await getActiveMissionsWithPnl(positions);", "return positions;")],
     "sinyal listesi ham satır döner (kâr 0)"),
    ("D1", HESAP, HAYALET, [("    pozisyonlarGitti();\n", "")], "hesap silme açık pozisyonu duyurmaz"),
    ("D2", MISAFIR, HAYALET, [("  pozisyonlarGitti();\n", "")], "misafir budama açık pozisyonu duyurmaz"),
    ("B1", BETIK, ARAC, [("closeOrder(s.id, s.userId)",
                          "prisma.deployment.update({ where: { id: s.id }, data: { status: 'CANCELED' } })")],
     "operatör aracı emrin ayırdığı P1X'i geri vermez"),
    ("KONTROL", POZ, YARIS, [("const pozisyonDegisti = (sonuc: string) =>", "// kontrol\nconst pozisyonDegisti = (sonuc: string) =>")],
     "yalnız yorum değişir (YEŞİL kalmalı)"),
]


def kos(suit: str) -> tuple[str, list[str]]:
    """`.env.test` bu ağaçta yoksa ana deponun izole koşucusu `--rootDir <bu ağaç>` ile çalışır; `.env*` kopyalanmaz."""
    ana, ek = KOK, []
    if not (KOK / ".env.test").exists():
        ortak = subprocess.run(["git", "-C", str(KOK), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                               capture_output=True, text=True, check=True).stdout.strip()
        ana, ek = Path(ortak).parent, ["--rootDir", str(KOK)]
    r = subprocess.run(["npm", "run", "test:izole", "--", *ek, str(KOK / suit), "--forceExit", "--reporters=default"],
                       cwd=ana, capture_output=True, text=True)
    cikti = re.sub(r"\x1b\[[0-9;]*m", "", r.stdout + r.stderr)
    ozet = [l for l in cikti.splitlines() if l.startswith("Tests:")]
    if not ozet or "0 total" in ozet[-1] or "Test suite failed to run" in cikti:
        return "DERLENMEDİ", []
    dusen = [l.strip()[2:] for l in cikti.splitlines() if l.strip().startswith("✕")]
    return ("KIRMIZI" if dusen else "YEŞİL"), dusen


def main(secili: list[str]) -> int:
    karne, tutan = [], 0
    kosulan = [m for m in MUTASYONLAR if not secili or m[0] in secili]
    for ad, dosya, suit, duzenler, kural in kosulan:
        yol = KOK / dosya
        asil = yol.read_text(encoding="utf-8")
        bozuk = asil
        for eski, yeni in duzenler:
            if bozuk.count(eski) != 1:
                sys.exit(f"{ad}: çıpa {bozuk.count(eski)} kez geçiyor (1 olmalı): {eski[:70]!r}")
            bozuk = bozuk.replace(eski, yeni)
        try:
            yol.write_text(bozuk, encoding="utf-8")
            sonuc, dusen = kos(suit)
        finally:
            yol.write_text(asil, encoding="utf-8")
        tamam = sonuc == ("YEŞİL" if ad == "KONTROL" else "KIRMIZI")
        tutan += tamam
        for satir in [f"{'✅' if tamam else '❌'} {ad} · {kural} → {sonuc} ({len(dusen)})", *(f"      ✕ {d[:110]}" for d in dusen)]:
            print(satir, flush=True)
            karne.append(satir)
    ozet = f"KARNE: {tutan}/{len(kosulan)} beklenen sonucu verdi"
    print(ozet)
    if not secili:
        KARNE.write_text("\n".join(["POZİSYON PARASI — MUTASYON KARNESİ (2026-12-03)", "", *karne, ozet]) + "\n", encoding="utf-8")
    return 0 if tutan == len(kosulan) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
