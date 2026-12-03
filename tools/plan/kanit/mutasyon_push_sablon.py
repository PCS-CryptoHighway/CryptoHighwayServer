#!/usr/bin/env python3
"""
PUSH YÜKÜ ŞABLON ANAHTARI (TH-6 sunucu kolu) — mutasyon koşusu (2026-12-03)
  kaynak: src/features/notification/notification.service.ts   (templateKey, iki dal)
          src/workers/deployment.worker.ts                   (orderId, limit dolumu)
          src/features/notification/push/push.service.ts     (teslim yolu — bu dal DEĞİŞTİRMEZ)
          src/core/firebase/push.service.ts                  (FCM mesajı — bu dal DEĞİŞTİRMEZ)
          src/features/notification/campaign/campaign.service.ts (kapsam — DEĞİŞTİRMEZ)
          src/features/notification/delivery/delivery.service.ts (kutu ucu — DEĞİŞTİRMEZ)
          src/seed/notification-templates.data.ts            (şablon metni — DEĞİŞTİRMEZ)
  nöbet:  tests/notification/push-sablon-anahtari.test.ts

  M1  · cihazlı dal anahtarsız                → ① cihazlı · ② · ③ · ④ ×2 · ⑤ · ⑥
  M2  · cihazsız dal anahtarsız               → ① cihazsız · ③ · ⑤
  M3  · anahtar başta (veri ezer)             → ③
  M4  · dolum kimliksiz                       → ⑥
  M5  · dolum yanlış kimlik (oyuncu kimliği)  → ⑥
  M6  · teslim yolu kaydın verisini düşürür   → ② · ③ · ④ ×2 · ⑥
  M7  · FCM mesajı veriyi düşürür             → ② · ③ · ④ ×2 · ⑥
  M8  · eski alanlar düşer (yalnız anahtar)   → ① cihazlı · ② · ③ · ④ ×2 · ⑤ · ⑥
  M9  · yanlış anahtar değeri (şablon id)     → ① cihazlı · ② · ③ · ④ ×2 · ⑤ · ⑥
  M10 · kampanya teslim tablosuna doğrudan yazar → ⑦
  M11 · şablon metnine orderId yuvası         → ⑧
  M12 · anahtar metin değil (dizi)            → ① cihazlı · ②
  M13 · kutu ucu ham satırı döndürür          → ⑤
  KONTROL · yalnız yorum değişir              → yeşil

Hüküm `✕` satırlarından okunur: her mutasyonun BEKLENEN testleri kırmızı
olmak zorundadır (yalnız "bir şey kırıldı" yetmez). `Tests: 0 total` =
DERLENMEDİ/KÖR — kanıt değildir. Ayrıca HER mutasyon önce `tsc --noEmit`
ile derlenir (nöbetin yüklemediği dosyalar dahil — M10): derlenmeyen
mutasyon koşulmaz, KÖR sayılır. Yedek DİSKTE (`.mutasyon-push-sablon/`,
.gitignore'da); `finally` geri yazar, SHA karşılaştırılır. Hedef dosyalar
kirliyse BAŞLAMAZ. Koşu İZOLE DB'de (`scripts/test-izole.sh`); `.env.test`
bu ağaçta yoksa ANA deponun betiği `--rootDir <bu ağaç>` ile koşar —
`.env*` hiçbir yere kopyalanmaz.

`--yalniz M4,M5` yalnız M0 + seçilen mutasyonları koşar (ara doğrulama);
depodaki karne TAM koşunun çıktısıdır.
"""
import hashlib
import re
import shutil
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[3]
NS = KOK / "src/features/notification/notification.service.ts"
WK = KOK / "src/workers/deployment.worker.ts"
PS = KOK / "src/features/notification/push/push.service.ts"
FB = KOK / "src/core/firebase/push.service.ts"
CS = KOK / "src/features/notification/campaign/campaign.service.ts"
DS = KOK / "src/features/notification/delivery/delivery.service.ts"
SD = KOK / "src/seed/notification-templates.data.ts"
TEST = "tests/notification/push-sablon-anahtari.test.ts"
DOSYALAR = [NS, WK, PS, FB, CS, DS, SD]
YEDEK = KOK / "tools/plan/kanit/.mutasyon-push-sablon"
YEDEK.mkdir(parents=True, exist_ok=True)

C1 = "① cihazlı dal"
C2 = "① cihazsız dal"
T2 = "② teslim yolu"
T3 = "③ ezilemez"
T4A = "④ eski alanlar aynı — dataJson"
T4B = "④ eski alanlar aynı — iki çapa"
T5 = "⑤ kutu kaydı aynı"
T6 = "⑥ limit dolumu uçtan uca"
T7 = "⑦ kapsam kapalı"
T8 = "⑧ çakışma yok"

CIHAZLI = "...veriyiDuzlestir(data, device.locale), templateKey },"
CIHAZSIZ = "...veriyiDuzlestir(data, defaultLocale), templateKey },"
DOLUM = "          // Sözleşme: iOS `Doctrine/G1-E0B-RAPOR.md` §6.1(b).\n          orderId: ord.id,\n"

# (ad, dosya, [(eski, yeni), ...], beklenen kırmızı testler)
MUTASYONLAR = [
    ("M1 cihazlı dal anahtarsız", NS,
     [(CIHAZLI, "...veriyiDuzlestir(data, device.locale) },")],
     [C1, T2, T3, T4A, T4B, T5, T6]),
    ("M2 cihazsız dal anahtarsız", NS,
     [(CIHAZSIZ, "...veriyiDuzlestir(data, defaultLocale) },")],
     [C2, T3, T5]),
    ("M3 anahtar başta (veri ezer)", NS,
     [("dataJson: { ...(content.dataJson as object), " + CIHAZLI,
       "dataJson: { templateKey, ...(content.dataJson as object), ...veriyiDuzlestir(data, device.locale) },")],
     [T3]),
    ("M4 dolum kimliksiz", WK,
     [(DOLUM, "          // Sözleşme: iOS `Doctrine/G1-E0B-RAPOR.md` §6.1(b).\n")],
     [T6]),
    ("M5 dolum yanlış kimlik", WK,
     [(DOLUM, "          // Sözleşme: iOS `Doctrine/G1-E0B-RAPOR.md` §6.1(b).\n          orderId: ord.userId,\n")],
     [T6]),
    ("M6 teslim yolu kaydın verisini düşürür", PS,
     [("          ...((d.dataJson as { [key: string]: string }) ?? {}),\n", "")],
     [T2, T3, T4A, T4B, T6]),
    ("M7 FCM mesajı veriyi düşürür", FB,
     [("    data: msg.data || {},\n", "    data: {},\n")],
     [T2, T3, T4A, T4B, T6]),
    ("M8 eski alanlar düşer", NS,
     [("dataJson: { ...(content.dataJson as object), " + CIHAZLI, "dataJson: { templateKey },")],
     [C1, T2, T3, T4A, T4B, T5, T6]),
    ("M9 yanlış anahtar değeri", NS,
     [(CIHAZLI, "...veriyiDuzlestir(data, device.locale), templateKey: template.id },")],
     [C1, T2, T3, T4A, T4B, T5, T6]),
    ("M10 kampanya doğrudan yazar", CS,
     [("    await createManyDeliveries(deliveriesToCreate);\n",
       "    await prisma.notificationDelivery.createMany({ data: deliveriesToCreate });\n")],
     [T7]),
    ("M11 şablon metnine orderId yuvası", SD,
     [("body: '{{symbol}} {{side}} emrin {{price}} fiyattan doldu.' }",
       "body: '{{symbol}} {{side}} emrin {{price}} fiyattan doldu. #{{orderId}}' }")],
     [T8]),
    ("M12 anahtar metin değil", NS,
     [(CIHAZLI, "...veriyiDuzlestir(data, device.locale), templateKey: [templateKey] },")],
     [C1, T2]),
    ("M13 kutu ucu ham satırı döndürür", DS,
     [("    const select = isAdmin\n      ? undefined\n", "    const select = true\n      ? undefined\n"),
      ("    const mapRow = isAdmin\n      ? (row: NotificationDelivery) => row\n",
       "    const mapRow = true\n      ? (row: NotificationDelivery) => row\n")],
     [T5]),
    ("KONTROL yalnız yorum değişir", NS,
     [("// TH-6: cihazsız dal da aynı anahtarı taşır (ikiz dal ayrışmaz).",
       "// TH-6: cihazsız dal da aynı anahtarı taşır (ikiz dal ayrışmaz). (kontrol)")],
     []),
]


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def yedek(p: Path) -> Path:
    # Ad DEĞİL göreli YOL: iki ayrı `push.service.ts` var (bildirim/push ·
    # core/firebase). İlk koşu adla yedekledi → biri öbürünün yedeğini ezdi,
    # geri yükleme bildirim/push'a Firebase dosyasını yazdı ve M2–M5 derlenmeden
    # KÖR kaldı (ham çıktı: push-sablon-mutasyon-2026-12-03.ilk-kosu-KOR.txt).
    return YEDEK / (str(p.relative_to(KOK)).replace("/", "__") + ".orijinal")


assert len({yedek(d) for d in DOSYALAR}) == len(DOSYALAR), "yedek adları çakışıyor"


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


def derle():
    """Mutasyonlu ağaç derleniyor mu (`tsc --noEmit`, yalnız bu Mac'te)."""
    tsc = KOK / "node_modules/typescript/bin/tsc"
    p = subprocess.run(
        ["node", "--max-old-space-size=4096", str(tsc), "--noEmit", "-p", "tsconfig.json"],
        cwd=KOK, capture_output=True, text=True,
    )
    return p.returncode == 0, (p.stdout + p.stderr)[-800:]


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
    print(f"kod: {bas} · nöbet: {TEST}", flush=True)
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
            cipa_hatasi = None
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
            # Geri yükleme HER turda ölçülür: yanlış içerik sonraki mutasyonları
            # sessizce kör eder (ilk koşunun dersi).
            bozuk = [str(d.relative_to(KOK)) for d in DOSYALAR if sha(d) != ilk[d]]
            if bozuk:
                print(f"🔴 geri yükleme FARKLI: {bozuk} — koşu durdu", flush=True)
                return 1
            if cipa_hatasi:
                print(f"{ad:<44} → ÇIPA ✗ ({cipa_hatasi})", flush=True)
                sorun.append(ad)
                continue
            eksik = [b for b in beklenen if not any(b in k for k in kir)]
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
            print(f"{ad:<44} {tsc_iz} rc={rc} fail={f} pass={ps} total={t}  → {hukum}", flush=True)
            for k in kir:
                print(f"    {k}", flush=True)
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
