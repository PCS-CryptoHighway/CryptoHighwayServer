#!/usr/bin/env python3
"""SİNYAL BİLDİRİMİ + NET SERVET — MUTASYON SINAVI (2026-12-03, canlı veri kolu V2)

Soru: iki yeni nöbet ısırıyor mu?
  · tests/mission/sinyal-bildirim-gercek-eylem.test.ts  ("Sinyal çalıştı" yalnız gerçek eylemde)
  · tests/p1xelScore/net-servet-teminat.test.ts         (net servet açık pozisyonu sayar)
Her mutasyon bir kuralın BİR parçasını bozar ve en az bir iddiayı KIRMALIDIR.
KONTROL (yalnız yorum değişir) YEŞİL kalmalıdır.

Kurallar → kıran mutasyonlar (her kural ≥2; ölçülen hâli karnede, iddia başına):
  R-B1 boş basış sessiz (E2)                       B1 · B2 · B9
  R-B2 günün ilk mührü bildirir (E3)                B3 · B4 · (B2 · B9 çift bildirim)
  R-B3 açılış bildirir (E1) · büyütme bildirir (E4)  E1: B5 · B10 — E4: B5 · B6
  R-B4 FAILED'lı mühür basışı sessiz (E5)            B1 · B4 · B7 · B8
  R-S1 açık teminat servete girer (N1 N8 N9)         S1 · S13
  R-S2 ödenecek uPnL dahil, hasat çift değil (N2 N7) S2 · S8 · S5
  R-S3 taban 0 (N3)                                 S3 · S4
  R-S4 yalnız AÇIK pozisyon, her kaynak (N5)        S6 · S12 · S7
  R-S5 anlık görüntü toplamı taşır (N6)              S9 · S1
  R-S6 karanlık beslemede uydurma yok (N4) — devralınan kalkan
                                                    S10 · S11

⚠ DERLENMEYEN MUTASYON KANIT DEĞİLDİR: "Tests:" satırı yoksa, "0 total" ise ya da
"Test suite failed to run" görülürse sonuç DERLENMEDİ yazılır, KIRMIZI sayılmaz.
(Bu yüzden S1 "eski formül" bütün dosyayı değil TOPLAM satırını eski hâline döndürür:
eski dosya yeni `NetWorthBreakdown.positionValue` alanını dönmediği için derlenmezdi.)

⚠ `--forceExit` YALNIZ BU SINAVDA: derlenemeyen bir mutasyonda teardown kancaları
kaydolmaz ve jest asılı kalabilir (emsal: pnl_sinyal_mutasyon.py, ölçüldü 19 dk).

Kök: `.env.test` bu ağaçta yoksa (paralel çalışma ağacı) koşu ANA depodan
`--rootDir <bu ağaç>` ile yapılır — `.env*` hiçbir yere kopyalanmaz.

Koşum:  python3 tools/nobet/v2_bildirim_servet_mutasyon.py            # hepsi
        python3 tools/nobet/v2_bildirim_servet_mutasyon.py B2 S5      # seçili
Karne:  tools/nobet/v2-bildirim-servet-mutasyon-karnesi.txt (yalnız tam koşumda yazılır)
"""
import re
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[2]
TABAN_COMMIT = "2b77a45"  # düzeltmeden önceki main — B1 "eski kod" buradan okunur
KARNE = KOK / "tools/nobet/v2-bildirim-servet-mutasyon-karnesi.txt"

SERVIS = "src/features/mission/mission.service.ts"
PNL = "src/features/p1xelScore/p1xelScore.service.ts"
AKTIF = "src/features/leverage/activeMission/activeMission.service.ts"
IS = "src/jobs/memoryCore.job.ts"
SUIT_B = "tests/mission/sinyal-bildirim-gercek-eylem.test.ts"
SUIT_S = "tests/p1xelScore/net-servet-teminat.test.ts"

ESKI_DOSYA = object()  # B1: dosyanın tamamı taban commit'teki hâline döner

EYLEM_PUSH = (
    "      sinyalCalistiBildir(userId, signal.marketTrend);\n    }\n\n"
    "    // Socket.IO: signal executed for this user"
)
MUHUR_PUSH = (
    "        if (!results.some(result => result.status === 'FAILED')) {\n"
    "          sinyalCalistiBildir(userId, signal.marketTrend);\n        }\n"
)
FAILED_KOSULU = "if (!results.some(result => result.status === 'FAILED')) {"
SEAL_LOG = "      logger.info('signal.execute.seal', { userId, muhur, wasSameSignal });"
DEGER = "toplam + Math.max(0, Number(pos.baseEnergy || 0) + Number(pos.craftedP1x || 0)),"
ACIK_SORGU = "where: { userId, status: ActiveMissionStatus.OPEN },"


def kosu_koku() -> tuple[Path, list[str]]:
    if (KOK / ".env.test").exists():
        return KOK, []
    ortak = subprocess.run(
        ["git", "-C", str(KOK), "rev-parse", "--git-common-dir"],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    ana = (KOK / ortak).resolve().parent if not Path(ortak).is_absolute() else Path(ortak).parent
    if not (ana / ".env.test").exists():
        sys.exit("🔴 .env.test ne bu ağaçta ne ana depoda — izole koşu kurulamaz")
    return ana, ["--rootDir", str(KOK)]


ANSI = re.compile(r"\x1b\[[0-9;]*m")


def kos(suit: str) -> tuple[str, str, list[str]]:
    ana, ek = kosu_koku()
    r = subprocess.run(
        ["npm", "run", "test:izole", "--", *ek, suit, "--forceExit"],
        cwd=ana, capture_output=True, text=True,
    )
    c = ANSI.sub("", r.stdout + r.stderr)
    satirlar = [l.strip() for l in c.splitlines() if l.startswith("Tests:")]
    if not satirlar or re.search(r"Tests:\s+0 total", satirlar[-1]) or "Test suite failed to run" in c:
        return "DERLENMEDİ", (satirlar[-1] if satirlar else c[-300:].replace("\n", " ")), []
    dusen = [l.strip()[2:].strip()[:70] for l in c.splitlines() if l.strip().startswith("✕")]
    return ("KIRMIZI" if "failed" in satirlar[-1] else "YEŞİL"), satirlar[-1], dusen


# (ad, hedef dosya, süit, eski metin, yeni metin, bozulan kural)
MUTASYONLAR = [
    # ── KUSUR 1 · "Sinyal çalıştı" bildirimi ────────────────────────────────
    ("B1", SERVIS, SUIT_B, ESKI_DOSYA, None,
     "eski kod (taban commit): bildirim eylem kontrolünden önce, koşulsuz"),
    ("B2", SERVIS, SUIT_B, SEAL_LOG,
     "      sinyalCalistiBildir(userId, signal.marketTrend);\n" + SEAL_LOG,
     "mühür dalı mühür sonucuna bakmadan bildirir (ZATEN_MUHURLU da)"),
    ("B3", SERVIS, SUIT_B, MUHUR_PUSH, "",
     "günün ilk mührü bildirimi sökülür"),
    ("B4", SERVIS, SUIT_B, FAILED_KOSULU,
     "if (results.some(result => result.status === 'FAILED')) {",
     "FAILED koşulu ters (temiz mühür susar, düşen basış bildirir)"),
    ("B5", SERVIS, SUIT_B, EYLEM_PUSH,
     "    }\n\n    // Socket.IO: signal executed for this user",
     "açılış/büyütme bildirimi sökülür"),
    ("B6", SERVIS, SUIT_B, EYLEM_PUSH,
     "      if (results.some(result => result.status === 'OPENED')) sinyalCalistiBildir(userId, signal.marketTrend);\n"
     "    }\n\n    // Socket.IO: signal executed for this user",
     "yalnız AÇILIŞ bildirir (büyütme sessiz kalır)"),
    ("B7", SERVIS, SUIT_B, FAILED_KOSULU, "if (results.length >= 0) {",
     "FAILED kalkanı sökülür (düşen sembollü mühür de 'hedefine ulaştı' der)"),
    ("B8", SERVIS, SUIT_B, FAILED_KOSULU,
     "if (!results.some(result => result.status === 'LINKED')) {",
     "kalkan yanlış durumu sınar (FAILED yerine LINKED)"),
    ("B9", SERVIS, SUIT_B, EYLEM_PUSH,
     "    }\n    sinyalCalistiBildir(userId, signal.marketTrend);\n\n"
     "    // Socket.IO: signal executed for this user",
     "bildirim if dışına kayar (eski koşulsuz yerleşim)"),
    ("B10", SERVIS, SUIT_B, EYLEM_PUSH,
     "      if (results.some(result => result.status === 'SCALED')) sinyalCalistiBildir(userId, signal.marketTrend);\n"
     "    }\n\n    // Socket.IO: signal executed for this user",
     "yalnız BÜYÜTME bildirir (açılış sessiz kalır)"),
    # ── KUSUR 2 · net servet ────────────────────────────────────────────────
    ("S1", PNL, SUIT_S,
     "const total = p1xBalance + p1xReserved + inventoryValue + positionValue;",
     "const total = p1xBalance + p1xReserved + inventoryValue;",
     "eski formül: toplam teminatı saymaz"),
    ("S2", PNL, SUIT_S, DEGER, "toplam + Math.max(0, Number(pos.baseEnergy || 0)),",
     "uPnL dışı (yalnız teminat — maliyet)"),
    ("S3", PNL, SUIT_S, DEGER,
     "toplam + (Number(pos.baseEnergy || 0) + Number(pos.craftedP1x || 0)),",
     "taban 0 sökülür (teminatı aşan kayıp eksi yazılır)"),
    ("S4", PNL, SUIT_S, DEGER,
     "toplam + Math.max(0, Number(pos.baseEnergy || 0)) + Number(pos.craftedP1x || 0),",
     "taban yalnız teminata uygulanır (zarar tabansız)"),
    ("S5", PNL, SUIT_S, "const positionValue = acikPozisyonDegeri(acikPozisyonlar);",
     "const positionValue = acikPozisyonDegeri(acikPozisyonlar.map(p => ({ ...p, baseEnergy: p.energyP1x })));",
     "teminat yerine energyP1x (teminat × kaldıraç)"),
    ("S6", PNL, SUIT_S, ACIK_SORGU, "where: { userId },",
     "durum süzgeci sökülür (kapanmış pozisyon da sayılır)"),
    ("S7", PNL, SUIT_S, ACIK_SORGU,
     "where: { userId, status: ActiveMissionStatus.OPEN, source: 'MISSION' },",
     "yalnız sinyal pozisyonu sayılır (elle ticaret dışarıda)"),
    ("S8", PNL, SUIT_S, DEGER,
     "toplam + Math.max(0, Number(pos.baseEnergy || 0) + Number(pos.craftedP1x || 0)"
     " + Number((pos as unknown as { settledP1x?: unknown }).settledP1x || 0)),",
     "hasat iki kez sayılır (bakiyede + pozisyonda)"),
    ("S9", IS, SUIT_S, "totalNetWorthP1x: netWorth.total,",
     "totalNetWorthP1x: netWorth.p1xBalance + netWorth.p1xReserved + netWorth.inventoryValue,",
     "anlık görüntü eski toplamı yazar"),
    ("S10", AKTIF, SUIT_S,
     "if (quoted.source === 'FALLBACK') {\n          logger.warn(`${scope}.price_placeholder_skipped`, { symbol });\n"
     "          return;\n        }\n",
     "",
     "devralınan kalkan: FALLBACK fiyat süzülmez (yer tutucudan uPnL)"),
    ("S11", AKTIF, SUIT_S,
     "    const currentPrice = priceMap.get(p.symbol);\n    if (!currentPrice) return p;",
     "    const currentPrice = priceMap.get(p.symbol) ?? new Decimal(50000);\n    if (!currentPrice) return p;",
     "devralınan kalkan: ölçülmemiş fiyatta yer tutucu 50.000'e düşülür"),
    ("S12", PNL, SUIT_S, ACIK_SORGU,
     "where: { userId, status: { in: [ActiveMissionStatus.OPEN, ActiveMissionStatus.CLOSED] } },",
     "açık + kapalı birlikte sayılır"),
    ("S13", PNL, SUIT_S, ACIK_SORGU, "where: { userId, status: ActiveMissionStatus.CLOSED },",
     "durum ters: açık yerine KAPALI pozisyonlar okunur"),
]

KONTROLLER = [
    ("K-B", SERVIS, SUIT_B, "const linkMissionToSession = async (positionId: string, sessionId: string) => {",
     "const linkMissionToSession = async (positionId: string, sessionId: string) => { // kontrol: yalnız yorum"),
    ("K-S", PNL, SUIT_S, "const DAY_MS = 24 * 60 * 60 * 1000;",
     "const DAY_MS = 24 * 60 * 60 * 1000; // kontrol: yalnız yorum"),
]


def uygula(hedef: str, eski, yeni) -> str:
    yol = KOK / hedef
    asil = yol.read_text(encoding="utf-8")
    if eski is ESKI_DOSYA:
        mutant = subprocess.run(
            ["git", "-C", str(KOK), "show", f"{TABAN_COMMIT}:{hedef}"],
            capture_output=True, text=True, check=True,
        ).stdout
    else:
        if asil.count(eski) != 1:
            sys.exit(f"🔴 mutasyon çapası {asil.count(eski)} kez bulundu (1 olmalı): {hedef} · {eski[:60]!r}")
        mutant = asil.replace(eski, yeni)
    if mutant == asil:
        sys.exit(f"🔴 mutasyon dosyayı DEĞİŞTİRMEDİ: {hedef}")
    yol.write_text(mutant, encoding="utf-8")
    return asil


def main(secili: list[str]) -> int:
    karne: list[str] = [
        "SİNYAL BİLDİRİMİ + NET SERVET — MUTASYON KARNESİ (2026-12-03, canlı veri kolu V2)",
        f"Süitler: {SUIT_B} · {SUIT_S}",
        "",
    ]
    kirilan = toplam = 0
    kontrol_tamam = True
    for ad, hedef, suit, eski, yeni, kural in MUTASYONLAR:
        if secili and ad not in secili:
            continue
        asil = uygula(hedef, eski, yeni)
        try:
            sonuc, satir, dusen = kos(suit)
        finally:
            (KOK / hedef).write_text(asil, encoding="utf-8")
        toplam += 1
        isaret = "✅" if sonuc == "KIRMIZI" else ("⚠" if sonuc == "DERLENMEDİ" else "❌")
        kirilan += sonuc == "KIRMIZI"
        satir_metni = f"{isaret} {ad} · {kural} → {sonuc} · {satir}"
        print(satir_metni, flush=True)
        karne.append(satir_metni)
        for d in dusen:
            karne.append(f"      ✕ {d}")
            print(f"      ✕ {d}", flush=True)
    for ad, hedef, suit, eski, yeni in KONTROLLER:
        if secili and ad not in secili:
            continue
        asil = uygula(hedef, eski, yeni)
        try:
            sonuc, satir, _ = kos(suit)
        finally:
            (KOK / hedef).write_text(asil, encoding="utf-8")
        tamam = sonuc == "YEŞİL"
        kontrol_tamam &= tamam
        satir_metni = f"{'✅' if tamam else '❌'} {ad} · yalnız yorum değişir → {sonuc} · {satir}"
        print(satir_metni, flush=True)
        karne.append(satir_metni)
    ozet = f"KARNE: {kirilan}/{toplam} mutasyon en az bir iddiayı kırdı · kontrol {'✅' if kontrol_tamam else '❌'}"
    print(ozet, flush=True)
    karne.append(ozet)
    if not secili:
        KARNE.write_text("\n".join(karne) + "\n", encoding="utf-8")
    return 0 if (kirilan == toplam and kontrol_tamam) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
