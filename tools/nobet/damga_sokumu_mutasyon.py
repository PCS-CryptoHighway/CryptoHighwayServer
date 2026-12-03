#!/usr/bin/env python3
"""DAMGA SÖKÜMÜ NÖBETİ — MUTASYON KOŞUCUSU (2026-12-03 · HUKUM a4f27c0)

Nöbet: tests/notification/oyuncu-metni-damga-yok.test.ts
Her mutasyon kaynağın BİR yerini bozar ve nöbetin ADI VERİLEN testi ✕ ile
düşmelidir. KONTROL (yalnız yorum değişir) YEŞİL kalmalıdır. M0 (mutasyonsuz)
yeşil değilse koşu DURUR: kırmızı tabanda "kırmızı" hiçbir şey kanıtlamaz.

ONARIM C6 (2026-12-03) — eski koşucunun üç kusuru, üçü de SAHTE GEÇİŞ üretebilirdi:
  1. KÖK TAHMİNİ: ana depo "üç klasör yukarısı" sayılıyordu; yalnız
     .claude/worktrees/<ad> içinden doğruydu. Dosya ana depoda koşunca npm
     YANLIŞ klasörde düşer, rc=1 "mutasyon öldü" gibi okunurdu. Şimdi kökler
     git'e sorulur (show-toplevel + git-common-dir) ve koşu klasörü DOĞRULANIR
     (.env.test + package.json'da test:izole + node_modules/jest + süit);
     değilse koşu AÇIK HATAYLA durur, npm hiç çağrılmaz.
  2. HÜKÜM rc'DEN OKUNUYORDU: rc≠0 her düşüşün şeklidir (npm hatası, derleme
     hatası, BAŞKA bir testin düşmesi). Şimdi hüküm jest çıktısından okunur:
     "Tests:" satırı yoksa ya da "0 total" ise DERLENMEDİ; KIRMIZI yalnız
     BEKLENEN testin ✕ (ya da "● … › ad") satırı varsa.
  3. GERİ ALMA `git checkout -- <dosya>` İDİ: kirli ağaçta kaydedilmemiş işi
     siler. Şimdi kirli hedefle koşu BAŞLAMAZ; geri alma bellekteki özgün
     baytlarla yapılır ve sha256 ile doğrulanır.

Kullanım (kök dosyanın YERİNDEN bulunur; nereden çağrıldığı fark etmez):
  python3 -I tools/nobet/damga_sokumu_mutasyon.py              # tam koşu → karne
  python3 -I tools/nobet/damga_sokumu_mutasyon.py M5 M6        # seçili (karne yazılmaz)
  python3 -I tools/nobet/damga_sokumu_mutasyon.py --oz-sinama  # koşucunun kendi sınavı (npm/DB yok)
Koşucunun mutasyon kanıtı: tools/nobet/damga_sokumu_kosucu_mutasyon.py
Çalışma ağacında `.env.test` yoktur ve KOPYALANMAZ: koşu ana deponun
`npm run test:izole`'u ile `--rootDir <ağaç>` olarak yapılır.
"""
from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

SUIT = "tests/notification/oyuncu-metni-damga-yok.test.ts"
KARNE = "tools/nobet/damga-sokumu-mutasyon-karnesi.txt"
KORPUS = "scripts/uret-mission-korpusu.ts"
ZAMAN_ASIMI_SN = 900
ANSI = re.compile(r"\x1b\[[0-9;]*m")

# (ad, hedef dosya, eski metin, yeni metin, ✕ ile düşmesi gereken test adı | None = YEŞİL kalmalı)
MUTASYONLAR = [
    ("M1", "src/seed/notification-templates.data.ts",
     "'{{symbol}} {{side}} pozisyonun açıldı.'",
     "'{{symbol}} {{side}} pozisyonun açıldı. Simülasyon.'",
     "hiçbir varyantın başlığı ya da gövdesi damga taşımaz"),
    ("M2", "src/features/leverage/activeMission/tp-sl.band.ts",
     "liquidation happens first — the stop",
     "liquidation happens first in this simulation — the stop",
     "hiçbir cümle damga taşımaz"),
    ("M3", "src/features/app/disclaimer.config.ts",
     "there is no real money, no real trades, and no deposits or withdrawals",
     "there are no deposits or withdrawals",
     "EN ilk açılış gövdesi"),
    ("M4", "src/seed/content-translation.seed.ts",
     "MARKET: 'Gerçek disiplin.'",
     "MARKET: 'Simüle piyasa. Gerçek disiplin.'",
     "GAME_TR + ITEM_TR değerlerinde damga yok"),
    ("M5", KORPUS,
     "`Direction: ${yonEN}. ${mercek.cumleEN}`;",
     "`Direction: ${yonEN}. ${mercek.cumleEN} Simulated market on public price data.`;",
     "hiçbir satırın hiçbir metin alanı (EN + TR) damga taşımaz"),
    ("M6", KORPUS,
     "`Yön: ${yonTR}. ${mercek.cumleTR}`;",
     "`Yön: ${yonTR}. ${mercek.cumleTR} Halka açık fiyat verisi üzerinde simüle piyasa.`;",
     "hiçbir satırın hiçbir metin alanı (EN + TR) damga taşımaz"),
    ("M7", KORPUS,
     "      if (damgaVarMi(metin)) hits.push({ id: s.id, alan, kalip: `damga:${DAMGA.source}` });\n",
     "",
     "üretecin kendi kapısı canlı"),
    ("M8", KORPUS,
     "    .normalize('NFKD')\n",
     "",
     "üretecin kendi kapısı canlı"),
    ("KONTROL", KORPUS,
     "// ── Sabitler (kural tablosunun kod karşılığı) ──",
     "// ── Sabitler (kural tablosunun kod karşılığı · kontrol) ──",
     None),
]


# ── Kök: git'e sorulur, tahmin edilmez ──────────────────────────────────────

def git_cikti(dizin: Path, *arg: str) -> str:
    r = subprocess.run(["git", "-C", str(dizin), *arg], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit("🔴 git %s düştü (%s): %s" % (" ".join(arg), dizin, r.stderr.strip()[:200]))
    return r.stdout


def kokleri_bul(betik: Path) -> tuple[Path, Path]:
    """(ağaç kökü, ana depo kökü) — koşucu dosyasının YERİNDEN."""
    dizin = betik.resolve().parent
    agac = Path(git_cikti(dizin, "rev-parse", "--show-toplevel").strip()).resolve()
    ortak = Path(git_cikti(dizin, "rev-parse", "--path-format=absolute", "--git-common-dir").strip()).resolve()
    return agac, ortak.parent


def _paket_oku(yol: str) -> str:
    return Path(yol).read_text(encoding="utf-8")


def kosu_koku(agac: Path, ana: Path, var_mi=os.path.exists, oku=_paket_oku) -> tuple[Path, list[str]]:
    """İzole koşunun klasörü + ek jest argümanı. Geçerli kök yoksa AÇIK HATA.

    `.env.test` yalnız VARLIĞINA bakılır (okunmaz, kopyalanmaz). `var_mi`/`oku`
    kendi sınavında dosya yazmadan kurgu bir dünya vermek için dışarıdan gelir.
    """
    if var_mi(str(agac / ".env.test")):
        cwd, ek = agac, []
    elif var_mi(str(ana / ".env.test")):
        cwd, ek = ana, ["--rootDir", str(agac)]
    else:
        raise SystemExit(
            "🔴 izole koşu kurulamaz: .env.test ne %s ne %s içinde — npm ÇAĞRILMADI "
            "(yanlış klasörde düşen npm bir mutasyonu 'öldü' gösterirdi)" % (agac, ana))
    eksik = []
    paket = cwd / "package.json"
    if not var_mi(str(paket)):
        eksik.append("package.json")
    else:
        try:
            betikler = json.loads(oku(str(paket))).get("scripts", {})
        except (ValueError, OSError):
            betikler = {}
        if "test:izole" not in betikler:
            eksik.append("package.json › scripts.test:izole")
    if not var_mi(str(cwd / "node_modules/jest/bin/jest.js")):
        eksik.append("node_modules/jest")
    if not var_mi(str(agac / SUIT)):
        eksik.append(str(agac / SUIT))
    if eksik:
        raise SystemExit("🔴 koşu klasörü geçersiz (%s): eksik %s" % (cwd, ", ".join(eksik)))
    return cwd, ek


# ── Hüküm: jest çıktısından, rc tek başına kanıt değildir ───────────────────

def dusen_testler(cikti: str) -> list[str]:
    metin = ANSI.sub("", cikti)
    adlar = []
    for satir in metin.splitlines():
        s = satir.strip()
        if s.startswith("✕"):
            adlar.append(re.sub(r"\s*\(\d+(?:\.\d+)?\s*m?s\)\s*$", "", s[1:].strip()))
        elif s.startswith("● ") and " › " in s:
            adlar.append(s[2:].split(" › ")[-1].strip())
    return list(dict.fromkeys(adlar))  # aynı test hem ✕ hem ● satırında geçer — bir kez say


def hukum(rc: int, cikti: str, beklenen: str | None) -> tuple[str, str]:
    """KIRMIZI · YESIL · DERLENMEDI · YANLIS.

    KIRMIZI    süit koştu, ≥1 test düştü, rc≠0 ve düşenlerden biri BEKLENEN test
    YESIL      süit koştu, düşen yok, rc=0
    DERLENMEDI "Tests:" satırı yok (npm/jest hiç koşmadı) · "0 total" · süit yüklenemedi
    YANLIS     başka bir test düştü / KONTROL'de düşen var / rc ile "Tests:" çelişiyor
    """
    temiz = ANSI.sub("", cikti)
    tests = [l.strip() for l in temiz.splitlines() if l.strip().startswith("Tests:")]
    if not tests or re.search(r"\b0 total\b", tests[-1]) or "Test suite failed to run" in temiz:
        return "DERLENMEDI", (tests[-1] if tests else "Tests: satırı yok — npm/jest süiti hiç koşmadı")
    son = tests[-1]
    m = re.search(r"(\d+) failed", son)
    dusen = int(m.group(1)) if m else 0
    if dusen == 0:
        return ("YESIL", son) if rc == 0 else ("YANLIS", "%s ama rc=%d" % (son, rc))
    if rc == 0:
        return "YANLIS", "%s ama rc=0" % son
    adlar = dusen_testler(temiz)
    if beklenen is not None and any(beklenen in a for a in adlar):
        return "KIRMIZI", son
    return "YANLIS", "%s · düşen: %s · beklenen: %r" % (son, adlar[:3], beklenen)


def gecti_mi(durum: str, beklenen: str | None) -> bool:
    return durum == ("YESIL" if beklenen is None else "KIRMIZI")


# ── Kaynağa dokunma: kirli hedefte başlama, geri almayı baytla yap ──────────

def kirli_hedefler(agac: Path, dosyalar) -> list[str]:
    cikti = git_cikti(agac, "status", "--porcelain", "--untracked-files=all", "--", *sorted(set(dosyalar)))
    return [l for l in cikti.splitlines() if l.strip()]


def on_kosul(agac: Path, dosyalar) -> None:
    kirli = kirli_hedefler(agac, dosyalar)
    if kirli:
        raise SystemExit(
            "🔴 hedef dosyada kaydedilmemiş değişiklik var — koşu BAŞLAMADI (iş silinmesin):\n  "
            + "\n  ".join(kirli))


def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


@contextmanager
def mutasyonlu(yol: Path, eski: str, yeni: str):
    ozgun = yol.read_bytes()
    metin = ozgun.decode("utf-8")
    adet = metin.count(eski)
    if adet != 1:
        raise SystemExit("🔴 çıpa tekil değil (%d): %s · %r" % (adet, yol.name, eski[:60]))
    yol.write_bytes(metin.replace(eski, yeni).encode("utf-8"))
    try:
        yield
    finally:
        yol.write_bytes(ozgun)  # geri alma: bellekteki özgün bayt (git checkout DEĞİL)
        if _sha(yol.read_bytes()) != _sha(ozgun):
            raise SystemExit("🔴 geri alma doğrulanamadı: %s" % yol.name)


# ── Koşu ─────────────────────────────────────────────────────────────────────

def kos(cwd: Path, ek: list[str]) -> tuple[int, str]:
    # --forceExit yalnız bu sınavda: derlenemeyen bir mutasyonda teardown kaydolmaz,
    # açık soket jest'i sonsuza dek asar. Hüküm "Tests:" satırından okunur.
    try:
        r = subprocess.run(["npm", "run", "test:izole", "--", *ek, SUIT, "--forceExit"],
                           cwd=cwd, capture_output=True, text=True, timeout=ZAMAN_ASIMI_SN)
    except subprocess.TimeoutExpired as e:
        return 124, "ZAMAN AŞIMI (%d sn)\n%s" % (ZAMAN_ASIMI_SN, (e.stdout or "")[-500:])
    return r.returncode, r.stdout + r.stderr


def tam_kosu(secili: list[str]) -> int:
    agac, ana = kokleri_bul(Path(__file__))
    cwd, ek = kosu_koku(agac, ana)
    hedefler = [m for m in MUTASYONLAR if not secili or m[0] in secili]
    if secili and len(hedefler) != len(set(secili)):
        raise SystemExit("🔴 bilinmeyen mutasyon adı: %s" % sorted(set(secili) - {m[0] for m in MUTASYONLAR}))
    dosyalar = [m[1] for m in hedefler]
    on_kosul(agac, dosyalar)

    satirlar: list[str] = []

    def yaz(*satir: str) -> None:
        satirlar.extend(satir)
        print("\n".join(satir), flush=True)

    yaz("# kök: %s · koşu: %s" % (agac.name, "ana depo + --rootDir <ağaç>" if ek else "bu ağaç"))
    rc, cikti = kos(cwd, ek)
    durum, ozet = hukum(rc, cikti, None)
    yaz("== M0 (mutasyonsuz) → %s · %s" % (durum, ozet))
    if durum != "YESIL":
        print(ANSI.sub("", cikti)[-1500:])
        print("🔴 M0 yeşil değil — mutasyon koşulmadı")
        return 1
    tamam = True
    for ad, dosya, eski, yeni, beklenen in hedefler:
        with mutasyonlu(agac / dosya, eski, yeni):
            rc, cikti = kos(cwd, ek)
        durum, ozet = hukum(rc, cikti, beklenen)
        ok = gecti_mi(durum, beklenen)
        tamam = tamam and ok
        yaz("%s %s %s → %s (beklenen %s) · %s" % (
            "✅" if ok else "🔴", ad, dosya, durum,
            "YEŞİL" if beklenen is None else "KIRMIZI: ✕ " + beklenen, ozet),
            *("    ✕ " + d for d in dusen_testler(cikti)))
    kirli = kirli_hedefler(agac, dosyalar)
    tamam = tamam and not kirli
    yaz("GERİ → hedef dosyalar temiz: %s" % ("evet" if not kirli else "HAYIR %s" % kirli),
        "SONUÇ: %s" % ("GEÇTİ" if tamam else "KALDI"))
    metin = "\n".join(satirlar)
    if not secili:
        bas = ("# Damga sökümü nöbeti — mutasyon karnesi (ham çıktı, %s)\n"
               "# Koşucu: tools/nobet/damga_sokumu_mutasyon.py · hüküm jest çıktısından:\n"
               "# KIRMIZI = beklenen testin ✕ satırı; DERLENMEDİ / YANLIŞ kanıt DEĞİLDİR.\n"
               % datetime.date.today().isoformat())
        (agac / KARNE).write_text(bas + metin + "\n", encoding="utf-8")
    return 0 if tamam else 1


# ── Koşucunun kendi sınavı (npm yok, DB yok, depoya dokunmaz) ───────────────

def oz_sinama() -> int:
    hatalar = []

    def bak(ad: str, sinama) -> None:
        try:
            ok, neden = bool(sinama()), ""
        except BaseException as e:  # SystemExit dahil: sınav çökmesi de ✗ sayılır
            ok, neden = False, " (%s: %s)" % (type(e).__name__, str(e)[:120])
        print(("  ✓ " if ok else "  ✗ ") + ad + neden)
        if not ok:
            hatalar.append(ad)

    def hata_verir(f) -> bool:
        try:
            f()
        except SystemExit:
            return True
        return False

    beklenen = "hiçbir cümle damga taşımaz"
    jest_kirmizi = "FAIL tests/x.test.ts\n    ✕ hiçbir cümle damga taşımaz (1 ms)\nTests:       1 failed, 23 passed, 24 total\n"
    jest_baska = ("FAIL tests/x.test.ts\n    ✕ vakum koruması: üç cümle ailesi de üretildi (1 ms)\n"
                  "Tests:       1 failed, 23 passed, 24 total\n")
    jest_yesil = "PASS tests/x.test.ts\nTests:       24 passed, 24 total\n"
    npm_yanlis_klasor = ("npm error code ENOENT\nnpm error syscall open\nnpm error path /kurgu/package.json\n"
                         "npm error enoent Could not read package.json\n")
    npm_betik_yok = 'npm error Missing script: "test:izole"\n'
    derlenmedi = ("FAIL tests/x.test.ts\n  ● Test suite failed to run\n    TS2304: Cannot find name 'x'.\n"
                  "Tests:       0 total\n")
    renkli = ("\x1b[31mFAIL\x1b[39m tests/x.test.ts\n    \x1b[31m✕\x1b[39m hiçbir cümle damga taşımaz (1 ms)\n"
              "\x1b[1mTests:\x1b[22m       \x1b[1m\x1b[31m1 failed\x1b[39m\x1b[22m, 23 passed, 24 total\n")
    madde = ("FAIL tests/x.test.ts\n  ● TP/SL hata cümleleri › hiçbir cümle damga taşımaz\n\n"
             "Tests:       1 failed, 23 passed, 24 total\n")

    print("H · hüküm jest çıktısından")
    bak("H1 beklenen test ✕ → KIRMIZI", lambda: hukum(1, jest_kirmizi, beklenen)[0] == "KIRMIZI")
    bak("H2 npm yanlış klasörde düştü (rc=1, Tests: yok) → KIRMIZI DEĞİL",
        lambda: hukum(1, npm_yanlis_klasor, beklenen)[0] == "DERLENMEDI")
    bak("H3 npm betiği yok (rc=1) → KIRMIZI DEĞİL", lambda: hukum(1, npm_betik_yok, beklenen)[0] == "DERLENMEDI")
    bak("H4 BAŞKA test düştü → KIRMIZI DEĞİL", lambda: hukum(1, jest_baska, beklenen)[0] == "YANLIS")
    bak("H5 derlenmeyen süit (0 total) → DERLENMEDI", lambda: hukum(1, derlenmedi, beklenen)[0] == "DERLENMEDI")
    bak("H6 yeşil süit + rc=0 → YESIL ve KONTROL geçer",
        lambda: hukum(0, jest_yesil, None)[0] == "YESIL" and gecti_mi("YESIL", None))
    bak("H7 mutasyon beklenirken yeşil → GEÇMEZ", lambda: not gecti_mi(hukum(0, jest_yesil, beklenen)[0], beklenen))
    bak("H8 ANSI renkli çıktı okunur", lambda: hukum(1, renkli, beklenen)[0] == "KIRMIZI")
    bak("H9 '● … › ad' başlığından okunur", lambda: hukum(1, madde, beklenen)[0] == "KIRMIZI")
    bak("H10 KONTROL'de düşen test → GEÇMEZ", lambda: not gecti_mi(hukum(1, jest_kirmizi, None)[0], None))

    print("K · koşu klasörü doğrulanır (kurgu dünya — dosya yazılmaz)")
    ana = Path("/kurgu/ana")
    agac = ana / ".claude/worktrees/x"
    paket_iyi = json.dumps({"scripts": {"test:izole": "bash scripts/test-izole.sh"}})
    paket_eksik = json.dumps({"scripts": {"test": "jest"}})

    def dunya(*yollar: Path, paket: str = paket_iyi):
        kume = {str(p) for p in yollar}
        return (lambda p: p in kume), (lambda p: paket)

    ana_tam = [ana / ".env.test", ana / "package.json", ana / "node_modules/jest/bin/jest.js"]
    v, o = dunya(*ana_tam, agac / SUIT)
    bak("K1 çalışma ağacı → ana depoda koşar, --rootDir <ağaç>",
        lambda: kosu_koku(agac, ana, v, o) == (ana, ["--rootDir", str(agac)]))
    v2, o2 = dunya(*ana_tam, ana / SUIT)
    bak("K2 ana depodaki koşucu → ana depoda koşar, --rootDir YOK", lambda: kosu_koku(ana, ana, v2, o2) == (ana, []))
    v3, o3 = dunya(ana / "package.json", ana / "node_modules/jest/bin/jest.js", agac / SUIT)
    bak("K3 .env.test hiçbir yerde yok → AÇIK HATA", lambda: hata_verir(lambda: kosu_koku(agac, ana, v3, o3)))
    v4, o4 = dunya(*ana_tam, agac / SUIT, paket=paket_eksik)
    bak("K4 package.json'da test:izole yok → AÇIK HATA", lambda: hata_verir(lambda: kosu_koku(agac, ana, v4, o4)))
    v5, o5 = dunya(ana / ".env.test", ana / "package.json", agac / SUIT)
    bak("K5 node_modules/jest yok → AÇIK HATA", lambda: hata_verir(lambda: kosu_koku(agac, ana, v5, o5)))
    v6, o6 = dunya(*ana_tam)
    bak("K6 süit ağaçta yok → AÇIK HATA", lambda: hata_verir(lambda: kosu_koku(agac, ana, v6, o6)))

    def git(dizin: Path, *arg: str) -> None:
        subprocess.run(["git", "-c", "user.email=kosucu@kurgu", "-c", "user.name=kosucu",
                        "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *arg],
                       cwd=dizin, check=True, capture_output=True)

    print("G · kök git'ten (eski 'üç klasör yukarısı' kusurunun birebir sınavı)")
    with tempfile.TemporaryDirectory() as t:
        depo = Path(t, "depo")
        (depo / "tools/nobet").mkdir(parents=True)
        (depo / "tools/nobet/k.py").write_text("#\n", encoding="utf-8")
        git(depo, "init", "-q")
        git(depo, "add", ".")
        git(depo, "commit", "-qm", "k")
        kopya = depo / ".claude/worktrees/x"
        git(depo, "worktree", "add", "-q", str(kopya), "-b", "x")
        bak("G1 ANA depodaki koşucu → (ana, ana)",
            lambda: kokleri_bul(depo / "tools/nobet/k.py") == (depo.resolve(), depo.resolve()))
        bak("G2 çalışma ağacındaki koşucu → (ağaç, ana)",
            lambda: kokleri_bul(kopya / "tools/nobet/k.py") == (kopya.resolve(), depo.resolve()))

    print("D · kirli ağaç ve geri alma")
    with tempfile.TemporaryDirectory() as t:
        d = Path(t)
        f = d / "a.txt"
        f.write_text("A\n", encoding="utf-8")
        git(d, "init", "-q")
        git(d, "add", ".")
        git(d, "commit", "-qm", "a")
        f.write_text("A\nkaydedilmemiş iş\n", encoding="utf-8")
        bak("D1 kirli hedefte koşu BAŞLAMAZ", lambda: hata_verir(lambda: on_kosul(d, ["a.txt"])))

        def geri_alma_korur() -> bool:
            with mutasyonlu(f, "A\n", "B\n"):
                if f.read_text(encoding="utf-8") != "B\nkaydedilmemiş iş\n":
                    return False
            return f.read_text(encoding="utf-8") == "A\nkaydedilmemiş iş\n"
        bak("D2 geri alma kaydedilmemiş işi KORUR (git checkout değil)", geri_alma_korur)
        f.write_text("A\n", encoding="utf-8")
        bak("D3 temiz hedefte koşu başlar", lambda: (on_kosul(d, ["a.txt"]) is None))
        bak("D4 tekil olmayan çıpa → AÇIK HATA, dosya değişmez",
            lambda: hata_verir(lambda: mutasyonlu(f, "Z", "Y").__enter__()) and f.read_text(encoding="utf-8") == "A\n")

    print("SONUÇ: %s" % ("GEÇTİ" if not hatalar else "KALDI — " + ", ".join(h.split(" ")[0] for h in hatalar)))
    return 0 if not hatalar else 1


if __name__ == "__main__":
    argv = sys.argv[1:]
    if argv == ["--oz-sinama"]:
        sys.exit(oz_sinama())
    sys.exit(tam_kosu(argv))
