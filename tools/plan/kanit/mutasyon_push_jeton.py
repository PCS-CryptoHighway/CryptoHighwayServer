#!/usr/bin/env python3
"""
PUSH JETONU YALNIZ KESİN ÖLÜMDE SİLİNİR — mutasyon koşusu (2026-12-03)
  kaynak: src/features/notification/push/push.service.ts  (updateDeliveryResults › isDeadToken)
  nöbet:  tests/notification/push-jeton-sessiz-kayip.test.ts

  M1   · invalid-argument listeye geri eklenir        → ① yük · ① jeton biçimi · ① kampanya · ⑤
  M2   · ölü kod listeden çıkar (not-registered)      → ② · ⑤
  M3   · ölü kod listeden çıkar (invalid-registration)→ ③
  M4   · izin listesi yerine yasak listesi            → ④ bilinmeyen · ④ parti istisnası · ⑤
  M5   · sayaç sökülür                                → ① yük · ① jeton biçimi · ① kampanya · ⑤
  M6   · sayaç jetonu basar                           → ① yük · ① jeton biçimi · ① kampanya · ⑤
  M7   · sayaç yanlış şablon anahtarı                 → ① yük · ① jeton biçimi · ① kampanya · ⑤
  M8   · belirsiz kayıt kutudan düşer (FAILED)        → ① yük · ① jeton biçimi · ① kampanya · ⑤
  M9   · mesaj metni ayrıştırılır ("registration token") → ① jeton biçimi
  M10  · şablon anahtarı güvensiz okunur (null dataJson) → ① kampanya
  ESKİ · dosya taban commit'teki hâline döner (bulgunun kendisi) → ① yük · ① jeton biçimi · ① kampanya · ⑤
  KONTROL · yalnız yorum değişir                       → yeşil

Hüküm `✕` satırlarından okunur: her mutasyonun BEKLENEN testleri kırmızı
olmak zorundadır (yalnız "bir şey kırıldı" yetmez); beklenmeyen kırmızılar
ayrıca basılır. `Tests: 0 total` = DERLENMEDİ/KÖR — kanıt değildir. HER
mutasyon önce `tsc --noEmit` ile derlenir (yalnız bu Mac'te): derlenmeyen
mutasyon koşulmaz, KÖR sayılır. Yedek DİSKTE (`.mutasyon-push-jeton/`,
.gitignore'da) göreli YOL adıyla; `finally` geri yazar, SHA her turdan sonra
ölçülür (yanlış geri yükleme koşuyu anında durdurur). Hedef dosyalar kirliyse
BAŞLAMAZ. Koşu İZOLE DB'de: ANA deponun `npm run test:izole -- <nöbet>
--rootDir <bu ağaç>` komutu — `.env*` hiçbir yere kopyalanmaz.

`--yalniz M4,M5` yalnız M0 + seçilen mutasyonları koşar (ara doğrulama);
depodaki karne TAM koşunun çıktısıdır.
"""
import hashlib
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

KOK = Path(__file__).resolve().parents[3]
PS = KOK / "src/features/notification/push/push.service.ts"
TEST = "tests/notification/push-jeton-sessiz-kayip.test.ts"
DOSYALAR = [PS]
YEDEK = KOK / "tools/plan/kanit/.mutasyon-push-jeton"
YEDEK.mkdir(parents=True, exist_ok=True)
# Bulgunun KENDİSİ: düzeltmeden önceki kod (dalın çıktığı main).
TABAN = "3a9e348"

T0 = "⓪ yük hatası ile jeton hatası"
T1A = "① yük hatası jetonu SİLMEZ"
T1B = "① jeton biçimi bozuk dese de"
T1C = "① kampanya satırı"
T2 = "② kayıtsız jeton"
T3 = "③ eski biçim-bozuk kodu"
T4A = "④ bilinmeyen kodlar"
T4B = "④ parti istisnası"
T5 = "⑤ tek partide yalnız ölü jeton gider"
TUM_DOSYA = object()  # değişiklik yerine dosyanın tamamı

IKI_KOD = ("  'messaging/registration-token-not-registered',\n"
           "  'messaging/invalid-registration-token',\n]);")
OLU_KARAR = "const isDeadToken = KESIN_OLU_JETON_KODLARI.has(errorCode);"
SAYAC_BLOK = ("      if (errorCode === BELIRSIZ_KOD) {\n"
              "        logger.warn('push.invalid_argument', {\n"
              "          templateKey: sablonAnahtari(delivery.dataJson),\n"
              "          kod: errorCode,\n"
              "        });\n"
              "      }\n")
SAYAC_ANAHTAR = "          templateKey: sablonAnahtari(delivery.dataJson),\n"
HATA_DURUMU = ("            status: DeliveryStatus.SENT,\n"
               "            sentAt: new Date(),\n"
               "            errorCode,\n")


def taban_metni() -> str:
    return subprocess.run(
        ["git", "-C", str(KOK), "show", f"{TABAN}:{PS.relative_to(KOK)}"],
        capture_output=True, text=True, check=True,
    ).stdout


# (ad, dosya, [(eski, yeni), ...] | (TUM_DOSYA, üretici), beklenen kırmızı testler)
MUTASYONLAR = [
    ("M1 invalid-argument listeye geri", PS,
     [(IKI_KOD, IKI_KOD.replace("\n]);", "\n  'messaging/invalid-argument',\n]);"))],
     [T1A, T1B, T1C, T5]),
    ("M2 ölü kod çıkar (not-registered)", PS,
     [(IKI_KOD, "  'messaging/invalid-registration-token',\n]);")],
     [T2, T5]),
    ("M3 ölü kod çıkar (invalid-registration)", PS,
     [(IKI_KOD, "  'messaging/registration-token-not-registered',\n]);")],
     [T3]),
    ("M4 izin listesi yerine yasak listesi", PS,
     [(OLU_KARAR, "const isDeadToken = errorCode !== BELIRSIZ_KOD;")],
     [T4A, T4B, T5]),
    ("M5 sayaç sökülür", PS,
     [(SAYAC_BLOK, "")],
     [T1A, T1B, T1C, T5]),
    ("M6 sayaç jetonu basar", PS,
     [("          kod: errorCode,\n        });\n      }\n",
       "          kod: errorCode,\n          jeton: delivery.token,\n        });\n      }\n")],
     [T1A, T1B, T1C, T5]),
    ("M7 sayaç yanlış şablon anahtarı", PS,
     [(SAYAC_ANAHTAR, "          templateKey: delivery.title,\n")],
     [T1A, T1B, T1C, T5]),
    ("M8 belirsiz kayıt kutudan düşer", PS,
     [(HATA_DURUMU, HATA_DURUMU.replace(
         "status: DeliveryStatus.SENT,",
         "status: errorCode === BELIRSIZ_KOD ? DeliveryStatus.FAILED : DeliveryStatus.SENT,"))],
     [T1A, T1B, T1C, T5]),
    ("M9 mesaj metni ayrıştırılır", PS,
     [(OLU_KARAR, "const isDeadToken =\n        KESIN_OLU_JETON_KODLARI.has(errorCode) ||\n"
                  "        /registration token/i.test(result.error?.message ?? '');")],
     [T1B]),
    ("M10 şablon anahtarı güvensiz okunur", PS,
     [(SAYAC_ANAHTAR, "          templateKey: (delivery.dataJson as any).templateKey ?? null,\n")],
     [T1C]),
    ("ESKİ taban kod (" + TABAN + ")", PS,
     (TUM_DOSYA, taban_metni),
     [T1A, T1B, T1C, T5]),
    ("KONTROL yalnız yorum değişir", PS,
     [("// Token ölü mü — yalnız KESİN ölü-jeton kodu (izin listesi; bilinmeyen kod silmez).",
       "// Token ölü mü — yalnız KESİN ölü-jeton kodu (izin listesi; bilinmeyen kod silmez). (kontrol)")],
     []),
]


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def yedek(p: Path) -> Path:
    # Ad DEĞİL göreli YOL (push-sablon koşusunun dersi: iki ayrı push.service.ts var).
    return YEDEK / (str(p.relative_to(KOK)).replace("/", "__") + ".orijinal")


assert len({yedek(d) for d in DOSYALAR}) == len(DOSYALAR), "yedek adları çakışıyor"


def geri():
    for d in DOSYALAR:
        shutil.copyfile(yedek(d), d)


def ana_depo() -> Path:
    """Kök TAHMİN edilmez: git'e sorulur, `.env.test` + betik varlığıyla doğrulanır."""
    ortak = subprocess.run(
        ["git", "-C", str(KOK), "rev-parse", "--path-format=absolute", "--git-common-dir"],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    ana = Path(ortak).parent
    if not (ana / ".env.test").exists() or not (ana / "scripts/test-izole.sh").exists():
        sys.exit("🔴 izole koşu kurulamaz: ana depoda .env.test / test-izole.sh yok (" + str(ana) + ")")
    return ana


ANA = ana_depo()


def derle():
    """Mutasyonlu ağaç derleniyor mu (`tsc --noEmit`, yalnız bu Mac'te)."""
    tsc = ANA / "node_modules/typescript/bin/tsc"
    p = subprocess.run(
        ["node", "--max-old-space-size=4096", str(tsc), "--noEmit", "-p", "tsconfig.json"],
        cwd=KOK, capture_output=True, text=True,
    )
    return p.returncode == 0, (p.stdout + p.stderr)[-800:]


def kos():
    p = subprocess.run(
        ["npm", "run", "test:izole", "--", TEST, "--rootDir", str(KOK)],
        cwd=ANA, capture_output=True, text=True,
    )
    out = re.sub(r"\x1b\[[0-9;]*m", "", p.stdout + p.stderr)
    m = re.search(r"Tests:\s+(?:(\d+) failed, )?(?:(\d+) passed, )?(\d+) total", out)
    kirmizi = [s.strip() for s in out.splitlines() if s.strip().startswith("✕")]
    if not m:
        return p.returncode, (0, 0, 0), kirmizi, out[-1200:]
    return p.returncode, (int(m.group(1) or 0), int(m.group(2) or 0), int(m.group(3))), kirmizi, ""


def uygula(metin: str, degisiklikler, ad: str) -> str:
    if isinstance(degisiklikler, tuple) and degisiklikler[0] is TUM_DOSYA:
        yeni = degisiklikler[1]()
        assert yeni != metin, f"tam dosya değişikliği AYNI içerik: {ad}"
        return yeni
    for eski, yeni in degisiklikler:
        n = metin.count(eski)
        assert n == 1, f"çıpa tekil değil ({n}): {ad} · {eski[:60]!r}"
        metin = metin.replace(eski, yeni, 1)
    return metin


def secim():
    """`--yalniz M4,M5` → {"M4", "M5"}; yoksa None (tam koşu)."""
    if "--yalniz" not in sys.argv:
        return None
    i = sys.argv.index("--yalniz")
    if i + 1 >= len(sys.argv):
        sys.exit("kullanım: --yalniz M4,M5")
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
    bas = subprocess.run(["git", "-C", str(KOK), "rev-parse", "--short", "HEAD"],
                         capture_output=True, text=True, check=True).stdout.strip()
    print(f"kod: {bas} · taban (ESKİ): {TABAN} · nöbet: {TEST}", flush=True)
    for d in DOSYALAR:
        shutil.copyfile(d, yedek(d))
    ilk = {d: sha(d) for d in DOSYALAR}
    sorun = []
    try:
        t0 = time.time()
        rc, (f, ps, t), kir, ham = kos()
        print(f"M0 (temiz){'':<38} rc={rc} fail={f} pass={ps} total={t}  ({time.time() - t0:.0f} sn)", flush=True)
        if t == 0 or f:
            print("🔴 M0 yeşil değil ya da 0 test\n" + ham)
            return 1
        for ad, dosya, degisiklikler, beklenen in koslacak:
            s = dosya.read_text(encoding="utf-8")
            cipa_hatasi = None
            derlendi = False
            t0 = time.time()
            try:
                dosya.write_text(uygula(s, degisiklikler, ad), encoding="utf-8")
                derlendi, tsc_ham = derle()
                if derlendi:
                    rc, (f, ps, t), kir, ham = kos()
                else:
                    rc, (f, ps, t), kir, ham = -1, (0, 0, 0), [], tsc_ham
            except AssertionError as e:
                cipa_hatasi = str(e)
            finally:
                geri()
            bozuk = [str(d.relative_to(KOK)) for d in DOSYALAR if sha(d) != ilk[d]]
            if bozuk:
                print(f"🔴 geri yükleme FARKLI: {bozuk} — koşu durdu", flush=True)
                return 1
            if cipa_hatasi:
                print(f"{ad:<48} → ÇIPA ✗ ({cipa_hatasi})", flush=True)
                sorun.append(ad)
                continue
            eksik = [b for b in beklenen if not any(b in k for k in kir)]
            fazla = [k for k in kir if not any(b in k for b in beklenen)]
            if not derlendi:
                hukum = "KÖR ✗ (tsc: derlenmedi)"
            elif t == 0:
                hukum = "KÖR ✗ (0 test — derlenmedi?)"
            elif not beklenen:
                hukum = "YEŞİL ✓" if f == 0 else "KIRMIZI ✗ (kontrol yeşil kalmalıydı)"
            elif eksik:
                hukum = f"✗ beklenen kırmızı YOK: {eksik}"
            else:
                hukum = "KIRMIZI ✓ (beklenen testler)"
            tsc_iz = "tsc=ok" if derlendi else "tsc=HATA"
            sure = f"({time.time() - t0:.0f} sn)"
            print(f"{ad:<48} {tsc_iz} rc={rc} fail={f} pass={ps} total={t} {sure} → {hukum}", flush=True)
            for k in kir:
                print(f"    {k}", flush=True)
            if beklenen and fazla:
                print(f"    (beklenmeyen ek kırmızı: {len(fazla)})", flush=True)
            if (t == 0 or not derlendi) and ham:
                print(ham, flush=True)
            if "✗" in hukum:
                sorun.append(ad)
    finally:
        geri()
    son = {d: sha(d) for d in DOSYALAR}
    print("SHA geri dönüş:", "AYNI ✓" if son == ilk else "FARKLI ✗")
    n = sum(1 for m in koslacak if m[3])
    kontrol = any(not m[3] for m in koslacak)
    ozet = f"{n}/{n} MUTASYON BEKLENEN YERDE KIRMIZI (hepsi derlendi)" + (" · KONTROL YEŞİL" if kontrol else "")
    if secilen is not None:
        ozet = "KISMİ KOŞU (" + ",".join(sorted(secilen)) + ") · " + ozet
    print("SONUÇ:", ozet if not sorun else f"SORUN: {sorun}")
    return 0 if not sorun and son == ilk else 1


if __name__ == "__main__":
    sys.exit(main())
