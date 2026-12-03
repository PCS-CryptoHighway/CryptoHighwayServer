#!/usr/bin/env python3
"""PnL YÜZDESİ + SİNYAL AÇIKLAMASI — MUTASYON SINAVI (2026-12-03)

Soru: iki yeni nöbet ısırıyor mu?
  · tests/p1xelScore/islem-pnl-yuzdesi.test.ts   (PnL = işlem performansı)
  · tests/mission/sinyal-aciklama-sepet.test.ts  (açıklama sepeti/yönü yalanlayamaz)
Her mutasyon kuralın BİR parçasını bozar ve en az bir iddiayı KIRMALIDIR.
KONTROL (yalnız yorum değişir) YEŞİL kalmalıdır.

⚠ DERLENMEYEN MUTASYON KANIT DEĞİLDİR: "Tests:" satırı yoksa ya da
"0 total" ise sonuç DERLENMEDİ yazılır, KIRMIZI sayılmaz. (İlk turda bir
mutasyon `yon === 'ZZZ'` ile TS2367'ye düştü — "Tests: 0 total" — ve
yeniden yazıldı.)

⚠ `--forceExit` YALNIZ BU SINAVDA: derlenemeyen bir mutasyonda test dosyası
yüklenemez, teardown kancaları kaydolmaz, modül düzeyinde açılan redis
soketleri kapanmaz ve jest süreci SONSUZA dek asılı kalır (ölçüldü: 19 dk).
Hüküm `Tests:` satırından okunur; çıkış davranışı bu sınavın konusu değil.

Kök: `.env.test` bu ağaçta yoksa (paralel çalışma ağacı) koşu ANA depodan
`--rootDir <bu ağaç>` ile yapılır — `.env*` hiçbir yere kopyalanmaz.

Koşum:  python3 tools/nobet/pnl_sinyal_mutasyon.py            # hepsi
        python3 tools/nobet/pnl_sinyal_mutasyon.py P2 S4       # seçili
Karne:  tools/nobet/pnl-sinyal-mutasyon-karnesi.txt (yalnız tam koşumda yazılır)
"""
import re
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[2]
TABAN_COMMIT = "daa7f41"  # düzeltmeden önceki main — P1 "eski formül" buradan okunur
KARNE = KOK / "tools/nobet/pnl-sinyal-mutasyon-karnesi.txt"

PNL = "src/features/p1xelScore/p1xelScore.service.ts"
DENETIM = "src/features/mission/sinyal-aciklama-tutarlilik.ts"
ROTA = "src/features/mission/intel-panel.route.ts"
SERVIS = "src/features/mission/mission.service.ts"
SUIT_PNL = "tests/p1xelScore/islem-pnl-yuzdesi.test.ts"
SUIT_SINYAL = "tests/mission/sinyal-aciklama-sepet.test.ts"

ESKI_FORMUL = object()  # P1: dosyanın tamamı taban commit'teki hâline döner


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
    dusen = [l.strip()[2:].strip()[:60] for l in c.splitlines() if l.strip().startswith("✕")]
    return ("KIRMIZI" if "failed" in satirlar[-1] else "YEŞİL"), satirlar[-1], dusen


# (ad, hedef dosya, süit, eski metin, yeni metin, bozulan kural)
MUTASYONLAR = [
    ("P1", PNL, SUIT_PNL, ESKI_FORMUL, None, "eski servet formülü (taban commit'teki dosya)"),
    ("P2", PNL, SUIT_PNL,
     "realizedValue += Number(pos.craftedP1x || 0) + Number(pos.settledP1x || 0);",
     "realizedValue += Number(pos.craftedP1x || 0);",
     "kapanan pozisyonda hasat (settledP1x) sonuçtan düşer"),
    ("P3", PNL, SUIT_PNL, "p.closedAt.getTime() >= since24h", "p.closedAt.getTime() >= 0",
     "24s dönem süzgeci kalkar (7g kapanışları 24s'e sızar)"),
    ("P4", PNL, SUIT_PNL,
     "const value = realizedValue + unrealizedValue + harvestedOpenValue;",
     "const value = realizedValue + harvestedOpenValue;",
     "açık pozisyonun uPnL'i pay dışında"),
    ("P5", PNL, SUIT_PNL, "const energy = realizedEnergy + unrealizedEnergy;", "const energy = realizedEnergy;",
     "açık pozisyonun teminatı payda dışında"),
    ("P6", PNL, SUIT_PNL,
     "const value = realizedValue + unrealizedValue + harvestedOpenValue;",
     "const value = realizedValue + unrealizedValue;",
     "açık pozisyonun hasat edilmiş kârı kaybolur"),
    ("P7", PNL, SUIT_PNL,
     "percentage: energy > 0 ? (value / energy) * 100 : 0,",
     "percentage: energy > 0 ? (Math.abs(value) / energy) * 100 : 0,",
     "işaret kaybı (zarar kâr görünür)"),
    ("P8", PNL, SUIT_PNL,
     "pnl24h: { value: t24.value, percentage: t24.percentage },",
     "pnl24h: { value: t24.value, percentage: (t24.value / current.total) * 100 },",
     "24s payda = servet (hibe yüzdeyi oynatır)"),
    ("P9", PNL, SUIT_PNL,
     "percentage: energy > 0 ? (value / energy) * 100 : 0,",
     "percentage: energy > 0 ? (value / energy) * 100 : 100,",
     "işlemsiz hesap +%100 gösterir (eski 'startValue 0 ⇒ 100')"),
    ("S1", ROTA, SUIT_SINYAL,
     "    if (!hatalar.length) hatalar.push(...(await celiskiHatalari(temiz, 'yeni')));\n", "",
     "panel POST çelişki kapısı sökülür"),
    ("S2", ROTA, SUIT_SINYAL,
     "    if (!hatalar.length) hatalar.push(...(await celiskiHatalari(temiz, 'guncelle')));\n", "",
     "panel PATCH çelişki kapısı sökülür"),
    ("S3", DENETIM, SUIT_SINYAL, "const SEPET_YUZDELI = /\\b(", "const SEPET_YUZDELI = /\\bZZZ(",
     "çoklu sepet beyanı (BTC/ETH/SOL 50/30/20) görülmez"),
    ("S4", DENETIM, SUIT_SINYAL, "if (yon !== gercekYon) {", "if (yon !== gercekYon && metin.length < 0) {",
     "yön çelişkisi denetlenmez"),
    ("S5", DENETIM, SUIT_SINYAL,
     "if (s.endsWith(ek) && s.length > ek.length)",
     "if (s.endsWith(ek) && s.length > ek.length && s.length < 0)",
     "BTCUSD/BTCUSDT → BTC normalleşmesi kalkar"),
    ("S6", DENETIM, SUIT_SINYAL, "a.size === b.size &&", "a.size === -1 &&",
     "sepet eşitliği hep 'farklı' der (yanlış alarm)"),
    ("S7", DENETIM, SUIT_SINYAL, "üzerinde [^.]{1,40}? merceği/g", "üzerinde/g",
     "TR tekli beyan gevşer (serbest 'X üzerinde' cümlesi iddia sayılır)"),
    ("S8", DENETIM, SUIT_SINYAL, "üzerinde [^.]{1,40}? merceği/g", "üzerinde ZZZ merceği/g",
     "TR tekli beyan görülmez"),
    ("S9", DENETIM, SUIT_SINYAL, "const EN_TEKLI = /\\blens on (", "const EN_TEKLI = /\\blens onZZZ (",
     "EN tekli beyan görülmez"),
    ("S10", DENETIM, SUIT_SINYAL,
     "/\\bDirection:\\s*(LONG|SHORT|none)\\b/gi", "/\\b(LONG|SHORT|none)\\b/gi",
     "EN yön beyanı gevşer ('short-term' iddia sayılır)"),
    ("S11", ROTA, SUIT_SINYAL,
     "trDescription: trGelen !== undefined ? trGelen : kayitliTr,", "trDescription: trGelen,",
     "PATCH'te kayıtlı TR metni denetlenmez"),
    ("S12", ROTA, SUIT_SINYAL,
     "description: temiz.description ?? yayinda?.description ?? null,", "description: temiz.description ?? null,",
     "PATCH'te yayındaki EN metni denetlenmez"),
    ("S13", SERVIS, SUIT_SINYAL,
     "if ('description' in signalData || 'truePositionLabel' in signalData || assets) {",
     "if (assets && assets.length < 0) {",
     "servis güncelleme kapısı sökülür (Firebase /intel yolu)"),
    ("S14", SERVIS, SUIT_SINYAL,
     "description: signalData.description ?? currentSignal.description,",
     "description: signalData.description,",
     "servis yayındaki EN metne bakmaz"),
    ("S15", SERVIS, SUIT_SINYAL,
     "if ('description' in signalData || 'truePositionLabel' in signalData || assets) {",
     "if (signalData) {",
     "tek başına kilit değişimi de denetlenir (acil kilit bayat metne takılır)"),
    ("S16", SERVIS, SUIT_SINYAL,
     "if ('description' in signalData || 'truePositionLabel' in signalData || assets) {",
     "if ('description' in signalData || 'truePositionLabel' in signalData || !assets) {",
     "kapı tetikleyicisi ters (sepet değişimi atlanır, kilit denetlenir)"),
]

KONTROLLER = [
    ("K-PNL", PNL, SUIT_PNL, "const DAY_MS = 24 * 60 * 60 * 1000;",
     "const DAY_MS = 24 * 60 * 60 * 1000; // kontrol: yalnız yorum"),
    ("K-SINYAL", DENETIM, SUIT_SINYAL, "type Sepet = Map<string, number>;",
     "type Sepet = Map<string, number>; // kontrol: yalnız yorum"),
]


def uygula(hedef: str, eski, yeni) -> str:
    yol = KOK / hedef
    asil = yol.read_text(encoding="utf-8")
    if eski is ESKI_FORMUL:
        mutant = subprocess.run(
            ["git", "-C", str(KOK), "show", f"{TABAN_COMMIT}:{hedef}"],
            capture_output=True, text=True, check=True,
        ).stdout
    else:
        if asil.count(eski) != 1:
            sys.exit(f"🔴 mutasyon çapası {asil.count(eski)} kez bulundu (1 olmalı): {hedef} · {eski[:60]!r}")
        mutant = asil.replace(eski, yeni)
    yol.write_text(mutant, encoding="utf-8")
    return asil


def main(secili: list[str]) -> int:
    karne: list[str] = [
        "PnL YÜZDESİ + SİNYAL AÇIKLAMASI — MUTASYON KARNESİ (2026-12-03)",
        f"Süitler: {SUIT_PNL} · {SUIT_SINYAL}",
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
