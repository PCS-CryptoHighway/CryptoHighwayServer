#!/usr/bin/env python3
"""GÜNLÜK SERİ P1X'İ — MUTASYON SINAVI (2026-12-03, kol S-seri)

Soru: iki yeni nöbet ısırıyor mu?
  · tests/mission/seri-odulu-ilk-yurutme.test.ts
    (günün ilk zinciri olay sırasından bağımsız · gün başına BİR ödül · misafir 0 ·
     replay ödemez ve "+N" demez)
  · tests/scripts/telafi-seri-odulu.test.ts
    (telafi betiği: kuru koşu varsayılan · aday ölçütü · o günkü seri · idempotent)
  · tests/mission/seri-odulu-gun-kurali.test.ts   (onarım 2026-12-03)
    ("o gün ödenir miydi" TEK kuralı: misafirlik ilk zincir anına göre · iki betik
     aynı kuraldan okur · eksik alan bağırır)
Her mutasyon bir kuralın BİR parçasını bozar ve en az bir iddiayı KIRMALIDIR.
KONTROL (yalnız yorum değişir) YEŞİL kalmalıdır.

Kurallar → kıran mutasyonlar (her kural ≥2):
  R1 REACTION önce gelse de günün ilk EXECUTE'u öder (S1 S1b S4 S5)   M1 · M2 · M3
  R2 aynı gün ikinci EXECUTE "ilk" değildir, ödemez (S2 S3)          M4 · M5
  R3 ertesi gün yeniden BİR kez; dünün sayacı bugünü kapatmaz (S4)    M6 · M7
  R4 misafir (rewardEligible=false) ödeme almaz (S5)                  M8 · M9
  R5 anahtar çifte ödemeyi keser; replay cevabı "0" der (S6)          M10 · M11
  ── telafi betiği (scripts/telafi-seri-odulu.ts) ──
  RT1 --uygula yoksa TEK satır yazılmaz (T1)                          T1 · T2
  RT2 o gün uygun olmayana ödenmez (T2)                               T3 · T4
  RT3 tutar O GÜNKÜ seriden; belirsizse ödenmez (T3)                  T5 · T6
  RT4 ödenmiş gün ve telafi edilmiş gün yeniden ödenmez (T2 T5)       T7 · T8
  ── onarım S-seri (2026-12-03) · tek kural src/features/mission/seri-odulu-gun-kurali.ts ──
  RT5 aynı gün önce oynayıp SONRA bağlanan o gün misafirdi (T2: M Q E)  T4 · T9 · T11 · T12
  RT6 aynı gün önce bağlanıp SONRA oynayan ödenir (T2: S)              T10 · T13
  RT7 sayım betiği kuralı dist'ten okur, kopyalamaz, alanı seçer (Z4)   J1 · J2 · J3
  RT8 kural tek ödül predikatına bağlı (Z3) + eksik alan bağırır (Z1)  U1 · U4 · U2 · U3
  RT9 dosya okuyan iki nöbet DALI sınar (yol __dirname'den; --rootDir
      altında process.cwd() ANA depodur)                              SF1 · SF2 · SK1 · SK2
  RT10 telafi penceresi 2026-08-22'den önce başlayamaz (T6)              T14 · T15
  RT11 önce canlı sonra telafi: yazım işlemi canlı anahtarı sorar (T7)   T16 · T17
  RT12 önce telafi sonra canlı: bugün telafi edilmez, varsayılan dün (T8) T18 · T19
  KÖR KANITI (beklenen YEŞİL): nöbet process.cwd()'ye geri döndürülünce
      aynı mutasyonu GÖRMEZ — onarımın neyi kapattığının ölçüsü        KR1 · KR2

⚠ DERLENMEYEN MUTASYON KANIT DEĞİLDİR: "Tests:" satırı yoksa, "0 total" ise ya da
"Test suite failed to run" görülürse sonuç DERLENMEDİ yazılır, KIRMIZI sayılmaz.

⚠ `--forceExit` YALNIZ BU SINAVDA: derlenemeyen bir mutasyonda teardown kancaları
kaydolmaz ve jest asılı kalabilir (emsal: pnl_sinyal_mutasyon.py).

Kök: `.env.test` bu ağaçta yoksa (paralel çalışma ağacı) koşu ANA depodan
`--rootDir <bu ağaç>` ile yapılır — `.env*` hiçbir yere kopyalanmaz.

Koşum:  python3 tools/nobet/seri_odulu_mutasyon.py            # hepsi
        python3 tools/nobet/seri_odulu_mutasyon.py M2 M10     # seçili
Karne:  tools/nobet/seri-odulu-mutasyon-karnesi.txt (yalnız tam koşumda yazılır)
"""
import re
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[2]
TABAN_COMMIT = "989569a"  # düzeltmeden önceki main — M3 "eski kod" buradan okunur
KARNE = KOK / "tools/nobet/seri-odulu-mutasyon-karnesi.txt"

SERVIS = "src/features/mission/mission.progress.service.ts"
SUIT = "tests/mission/seri-odulu-ilk-yurutme.test.ts"
TELAFI = "scripts/telafi-seri-odulu.ts"
SUIT_T = "tests/scripts/telafi-seri-odulu.test.ts"
KURAL_DOSYA = "src/features/mission/seri-odulu-gun-kurali.ts"
SAYIM = "tools/prod-yaz/seri-odulu-kayip-oku.js"
SUIT_K = "tests/mission/seri-odulu-gun-kurali.test.ts"
SUIT_F = "tests/mission/streak-reward-facade.test.ts"
SUIT_KART = "tests/docs/sistem-karti.test.ts"

ESKI_DOSYA = object()  # M3: dosyanın tamamı taban commit'teki hâline döner

KURAL = "const isFirstChainOfDay = type === 'EXECUTE' && !bugunZincirVardi;"
SAYAC = "const bugunZincirVardi = ayniGun && progress.dailyChainCount > 0;"
ODEME_KAPISI = "if (isFirstChainOfDay && rewardEligible) {"
ANAHTAR = "idempotencyKey: `streak-daily:${userId}:${today.toISOString().slice(0, 10)}`,"
REPLAY_SIFIR = (
    "logger.warn('streak.dailyReward.replayed', { userId, streak: newStreak });\n"
    "                  dailyP1xReward = '0';"
)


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
        ["npm", "run", "test:izole", "--", str(KOK / suit), *ek, "--forceExit"],
        cwd=ana, capture_output=True, text=True,
    )
    c = ANSI.sub("", r.stdout + r.stderr)
    satirlar = [l.strip() for l in c.splitlines() if l.startswith("Tests:")]
    if not satirlar or re.search(r"Tests:\s+0 total", satirlar[-1]) or "Test suite failed to run" in c:
        return "DERLENMEDİ", (satirlar[-1] if satirlar else c[-300:].replace("\n", " ")), []
    dusen = [l.strip()[2:].strip()[:80] for l in c.splitlines() if l.strip().startswith("✕")]
    return ("KIRMIZI" if "failed" in satirlar[-1] else "YEŞİL"), satirlar[-1], dusen


# (ad, hedef dosya, süit, eski metin, yeni metin, bozulan kural)
MUTASYONLAR = [
    # ── R1 · REACTION önce gelse de günün ilk EXECUTE'u öder ────────────────
    ("M1", SERVIS, SUIT, KURAL,
     "const isFirstChainOfDay = type === 'EXECUTE' && !(lastActive && lastActive.getTime() === today.getTime());",
     "R1 eski kural: 'ilk zincir' lastActiveDate'ten okunur (REACTION günü kapatır)"),
    ("M2", SERVIS, SUIT, SAYAC, "const bugunZincirVardi = ayniGun;",
     "R1 sayaç sökülür: bugüne ait HERHANGİ bir kayıt (REACTION dahil) günü kapatır"),
    ("M3", SERVIS, SUIT, ESKI_DOSYA, None,
     "R1 eski kod (taban commit): dosyanın tamamı düzeltmeden önceki hâli"),
    # ── R2 · aynı gün ikinci EXECUTE "ilk" değildir ─────────────────────────
    ("M4", SERVIS, SUIT, KURAL, "const isFirstChainOfDay = type === 'EXECUTE';",
     "R2 sayaç kapısı sökülür: her EXECUTE 'ilk' sayılır"),
    ("M5", SERVIS, SUIT, SAYAC, "const bugunZincirVardi = ayniGun && progress.dailyChainCount > 1;",
     "R2 eşik kayar: ikinci zincir de 'ilk' sayılır"),
    # ── R3 · ertesi gün yeniden BİR kez ─────────────────────────────────────
    ("M6", SERVIS, SUIT, SAYAC, "const bugunZincirVardi = progress.dailyChainCount > 0;",
     "R3 tarih sökülür: dünün sayacı bugünü kapatır"),
    ("M7", SERVIS, SUIT, ANAHTAR, "idempotencyKey: `streak-daily:${userId}`,",
     "R3 anahtar günü kaybeder: ömürde bir ödül"),
    # ── R4 · misafir ödeme almaz ─────────────────────────────────────────────
    ("M8", SERVIS, SUIT, ODEME_KAPISI, "if (isFirstChainOfDay) {",
     "R4 uygunluk kapısı sökülür: misafire de ödenir"),
    ("M9", SERVIS, SUIT, ODEME_KAPISI, "if (isFirstChainOfDay && !rewardEligible) {",
     "R4 uygunluk ters: misafire ödenir, bağlı hesaba ödenmez"),
    # ── R5 · anahtar çifte ödemeyi keser, replay "0" der ────────────────────
    ("M10", SERVIS, SUIT, REPLAY_SIFIR,
     "logger.warn('streak.dailyReward.replayed', { userId, streak: newStreak });",
     "R5 replay sıfırlaması sökülür: ödenmeyen para '+N' diye söylenir"),
    ("M11", SERVIS, SUIT, ANAHTAR,
     "idempotencyKey: `streak-daily-v2:${userId}:${today.toISOString().slice(0, 10)}`,",
     "R5 anahtar biçimi kayar: önceki ödeme tanınmaz, ikinci kez ödenir"),
    # ── RT1 · telafi: --uygula yoksa yazmaz ──────────────────────────────────
    ("T1", TELAFI, SUIT_T, "const uygula = argv.includes('--uygula');", "const uygula = true;",
     "RT1 kuru koşu kapısı sökülür: her koşu yazar"),
    ("T2", TELAFI, SUIT_T, "const uygula = argv.includes('--uygula');",
     "const uygula = !argv.includes('--kuru');",
     "RT1 kapı ters kurulur: yazmamak için bayrak gerekir"),
    # ── RT2 · telafi: o gün uygun olmayana ödenmez ───────────────────────────
    ("T3", TELAFI, SUIT_T, "const uygunluk = seriGunuUygunlugu(kullanicilar.get(z.userId), ilkZincirAni(z));",
     "const uygunluk = null as AtlamaSebebi | null;",
     "RT2 uygunluk süzgeci sökülür: misafir/bot/sonradan bağlanan da ödenir"),
    ("T4", KURAL_DOSYA, SUIT_T,
     "if (kullanici.linkedAt && zincirAni.getTime() <= kullanici.linkedAt.getTime()) return 'o-gun-misafirdi';",
     "",
     "RT2+RT5 'o gün misafirdi' sökülür: bağlanmadan önceki zincirlere de ödenir"),
    # ── RT3 · telafi: tutar o günkü seriden ──────────────────────────────────
    ("T5", TELAFI, SUIT_T, "const seri = oGunkuSeri(ilerlemeler.get(z.userId), gun);",
     "const seri = ilerlemeler.get(z.userId)?.currentStreak ?? null;",
     "RT3 tutar BUGÜNKÜ seriden: geçmiş gün fazla ödenir"),
    ("T6", TELAFI, SUIT_T, "return seri >= 1 ? seri : null;", "return Math.max(1, seri);",
     "RT3 belirsiz tutar 1'e yuvarlanır: kırık serili güne uydurma ödeme"),
    # ── RT4 · telafi: ödenmiş/telafi edilmiş gün yeniden ödenmez ─────────────
    ("T7", TELAFI, SUIT_T, "if (mevcutAnahtarlar.has(asilAnahtar(z.userId, g))) { atla('odenmis'); continue; }",
     "",
     "RT4 asıl ödül kontrolü sökülür: zaten ödenmiş gün telafi edilir"),
    ("T8", TELAFI, SUIT_T,
     "export const telafiAnahtari = (userId: string, gun: string): string => `streak-daily-telafi:${userId}:${gun}`;",
     "export const telafiAnahtari = (userId: string, gun: string): string => `streak-daily-telafi:${userId}`;",
     "RT4 telafi anahtarı günü kaybeder: ikinci gün replay sayılır, ödenmez"),
    # ── RT5 · aynı gün önce oynayıp sonra bağlanan o gün misafirdi ───────────
    ("T9", TELAFI, SUIT_T, "seriGunuUygunlugu(kullanicilar.get(z.userId), ilkZincirAni(z))",
     "seriGunuUygunlugu(kullanicilar.get(z.userId), new Date(gun.getTime() + GUN_MS))",
     "RT5 ESKİ KURAL geri gelir: misafirlik gün sonuna göre (aynı gün sonra bağlanan ödenir)"),
    ("T11", KURAL_DOSYA, SUIT_T,
     "  return satir.bestScoredAt && satir.bestScoredAt.getTime() < satir.createdAt.getTime()\n"
     "    ? satir.bestScoredAt\n"
     "    : satir.createdAt;",
     "  return satir.createdAt;",
     "RT5 zincir anı yalnız satırın doğuşu: kuyruk gecikmesinde bağlanan misafir ödenir"),
    ("T12", KURAL_DOSYA, SUIT_T,
     "zincirAni.getTime() <= kullanici.linkedAt.getTime()",
     "zincirAni.getTime() < kullanici.linkedAt.getTime()",
     "RT5 eşitlik ödenir: belirsiz an 'bağlıydı' sayılır"),
    # ── RT6 · aynı gün önce bağlanıp sonra oynayan ödenir ────────────────────
    ("T10", TELAFI, SUIT_T, "seriGunuUygunlugu(kullanicilar.get(z.userId), ilkZincirAni(z))",
     "seriGunuUygunlugu(kullanicilar.get(z.userId), gun)",
     "RT6 misafirlik gün BAŞINA göre: aynı gün önce bağlanıp sonra oynayanın hakkı kesilir"),
    ("T13", KURAL_DOSYA, SUIT_T,
     "zincirAni.getTime() <= kullanici.linkedAt.getTime()",
     "zincirAni.getTime() <= kullanici.linkedAt.getTime() + 86_400_000",
     "RT6 ihtiyat payı bir gün: bağlandığı günün sonraki zinciri de ödenmez"),
    # ── RT7 · sayım betiği kuralı dist'ten okur, kopyalamaz, alanı seçer ─────
    ("J1", SAYIM, SUIT_K,
     "    const sebep = seriGunuUygunlugu(kullanicilar.get(r.userId), zincirAni);",
     "    const u0 = kullanicilar.get(r.userId);\n"
     "    const sebep = !u0 ? 'kullanici-yok' : u0.isGuest ? 'misafir' :\n"
     "      (u0.linkedAt != null && u0.linkedAt.getTime() >= gun.getTime() + GUN) ? 'o-gun-misafirdi' : null;",
     "RT7 sayım kendi kopyasına döner (eski gün-sonu kuralı)"),
    ("J2", SAYIM, SUIT_K,
     "    select: { userId: true, periodStart: true, createdAt: true, bestScoredAt: true },",
     "    select: { userId: true, periodStart: true, createdAt: true },",
     "RT7 sayım bestScoredAt'i seçmez: zincir anı sessizce satırın doğuşuna kayar"),
    ("J3", SAYIM, SUIT_K,
     "dist/features/mission/seri-odulu-gun-kurali')",
     "dist/features/mission/seri-odulu-kurali')",
     "RT7 sayımın require yolu kayar: kaynağı olmayan bir modüle bakar"),
    # ── RT8 · kural tek ödül predikatına bağlı + eksik alan bağırır ──────────
    ("U1", KURAL_DOSYA, SUIT_K, "isVerified: kullanici.isVerified,", "isVerified: true,",
     "RT8 predikata doğrulanmışlık gitmez: bağlı-doğrulanmamış 'uygun' sayılır"),
    ("U4", KURAL_DOSYA, SUIT_K, "isGuest: kullanici.isGuest,", "isGuest: false,",
     "RT8 predikata misafirlik gitmez: misafir 'uygun' sayılır"),
    ("U2", KURAL_DOSYA, SUIT_K, "  alanVar(satir, ['createdAt', 'bestScoredAt'], 'ilkZincirAni');\n", "",
     "RT8 zincir satırının alan denetimi sökülür: eksik bestScoredAt sessiz geçer"),
    ("U3", KURAL_DOSYA, SUIT_K,
     "  alanVar(kullanici, ['id', 'isBot', 'isGuest', 'linkedAt', 'isVerified'], 'seriGunuUygunlugu');\n", "",
     "RT8 kullanıcının alan denetimi sökülür: eksik isBot sessiz geçer"),
    # ── RT10 · telafi penceresi alt sınırı ───────────────────────────────────
    ("T14", TELAFI, SUIT_T, "if (bas.getTime() < Date.parse(`${ALT_SINIR}T00:00:00.000Z`)) {",
     "if (bas.getTime() < Date.parse('2000-01-01T00:00:00.000Z')) {",
     "RT10 alt sınır sökülür: anahtarsız eski günler 'ödenmemiş' sayılıp ödenir"),
    ("T15", TELAFI, SUIT_T, "export const ALT_SINIR = '2026-08-22';", "export const ALT_SINIR = '2026-08-21';",
     "RT10 alt sınır bir gün kayar: anahtarın doğduğu YARIM gün açılır"),
    # ── RT11 · önce canlı sonra telafi: yazımda canlı anahtar yeniden sorulur ──
    # (İlk hâli satırı silmekti: dönüş birliği daralınca `sonuc === 'canli-odendi'`
    #  TS2367 ile DERLENMEDİ — sayılmadı. Soru yerinde, cevabı hiç dinlenmez.)
    ("T16", TELAFI, SUIT_T, "if (canli) return 'canli-odendi' as const;",
     "if (canli && canli.id === '') return 'canli-odendi' as const;",
     "RT11 canlı anahtarın cevabı dinlenmez: canlının ödediği güne telafi de öder"),
    ("T17", TELAFI, SUIT_T, "where: { idempotencyKey: asilAnahtar(a.userId, a.gun) },",
     "where: { idempotencyKey: telafiAnahtari(a.userId, a.gun) },",
     "RT11 yanlış anahtar sorulur (telafininki): canlı ödeme görünmez"),
    # ── RT12 · önce telafi sonra canlı: bugün telafi edilmez ─────────────────
    ("T18", TELAFI, SUIT_T, "if (bit.getTime() > bugun.getTime()) {",
     "if (bit.getTime() > bugun.getTime() + 7 * GUN_MS) {",
     "RT12 bugün kapısı sökülür: canlı hat sonra öderse aynı gün iki kez ödenir"),
    ("T19", TELAFI, SUIT_T, "?? gunMetni(bugun)", "?? gunMetni(new Date(bugun.getTime() + GUN_MS))",
     "RT12 varsayılan bit yarın (eski hâl): varsayılan koşu bugünü kapsar"),
    # ── RT9 · dosya okuyan nöbetler DALI sınar ───────────────────────────────
    ("SF1", SERVIS, SUIT_F,
     "logger.warn('streak.dailyReward.memoryCoreMissing', { userId });\n                dailyP1xReward = '0';",
     "logger.warn('streak.dailyReward.memoryCoreMissing', { userId });",
     "RT9 dalda eksik-çekirdek sıfırlaması sökülür (ödenmeyen '+N' der) — fasad nöbeti dalı okur"),
    ("SF2", SERVIS, SUIT_F, "pool: 'MAIN',", "pool: 'ACTIVITY',",
     "RT9 dalda ödül başka cebe yazılır — fasad nöbeti dalı okur"),
    ("SK1", SERVIS, SUIT_KART, "const bugunZincirVardi = ", "const bugunZincirVar = ",
     "RT9 dalda kartın çapası (#bugunZincirVardi) silinir — kart nöbeti dalı okur"),
    ("SK2", KURAL_DOSYA, SUIT_KART, "export function ilkZincirAni(", "export function ilkZincirAniV2(",
     "RT9 dalda kartın çapası (#ilkZincirAni) silinir — kart nöbeti dalı okur"),
]

KONTROLLER = [
    ("K1", SERVIS, SUIT, "const DAY_MS = 86_400_000;",
     "const DAY_MS = 86_400_000; // kontrol: yalnız yorum"),
    ("K2", TELAFI, SUIT_T, "const GUN_MS = 86_400_000;",
     "const GUN_MS = 86_400_000; // kontrol: yalnız yorum"),
    ("K3", KURAL_DOSYA, SUIT_K, "export type SeriGunuSebebi =",
     "// kontrol: yalnız yorum\nexport type SeriGunuSebebi ="),
    ("K4", SAYIM, SUIT_K, "const GUN = 86_400_000;",
     "const GUN = 86_400_000; // kontrol: yalnız yorum"),
]

# KÖR KANITI — beklenen YEŞİL. Nöbet eski hâline (process.cwd()) döndürülür VE dalda
# aynı mutasyon yapılır: nöbet ana deponun dosyasını okuduğu için GÖRMEZ. Bu, onarımın
# kapattığı kör noktanın yeniden üretilmesidir; YEŞİL değilse ölçüm yanlıştır.
# (ad, süit, [(hedef, eski, yeni), …], açıklama)
NOBET_KOK = "const KOK = path.join(__dirname, '../..');"
KOR_KANITLARI = [
    ("KR1", SUIT_F, [
        (SUIT_F, NOBET_KOK, "const KOK = process.cwd();"),
        (SERVIS,
         "logger.warn('streak.dailyReward.memoryCoreMissing', { userId });\n                dailyP1xReward = '0';",
         "logger.warn('streak.dailyReward.memoryCoreMissing', { userId });"),
     ], "fasad nöbeti cwd'den okursa SF1'i görmez"),
    ("KR2", SUIT_KART, [
        (SUIT_KART, NOBET_KOK, "const KOK = process.cwd();"),
        (KURAL_DOSYA, "export function ilkZincirAni(", "export function ilkZincirAniV2("),
     ], "kart nöbeti cwd'den okursa SK2'yi görmez"),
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
        "GÜNLÜK SERİ P1X'İ — MUTASYON KARNESİ (2026-12-03, kol S-seri)",
        f"Süitler: {SUIT} · {SUIT_T} · {SUIT_K} · {SUIT_F} · {SUIT_KART}",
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
    for ad, suit, duzenlemeler, aciklama in KOR_KANITLARI:
        if secili and ad not in secili:
            continue
        asillar = []
        try:
            for hedef, eski, yeni in duzenlemeler:
                asillar.append((hedef, uygula(hedef, eski, yeni)))
            sonuc, satir, _ = kos(suit)
        finally:
            for hedef, asil in reversed(asillar):
                (KOK / hedef).write_text(asil, encoding="utf-8")
        tamam = sonuc == "YEŞİL"
        kontrol_tamam &= tamam
        satir_metni = f"{'✅' if tamam else '❌'} {ad} · KÖR KANITI: {aciklama} → {sonuc} (beklenen YEŞİL) · {satir}"
        print(satir_metni, flush=True)
        karne.append(satir_metni)
    ozet = f"KARNE: {kirilan}/{toplam} mutasyon en az bir iddiayı kırdı · kontrol + kör kanıtı {'✅' if kontrol_tamam else '❌'}"
    print(ozet, flush=True)
    karne.append(ozet)
    if not secili:
        KARNE.write_text("\n".join(karne) + "\n", encoding="utf-8")
    return 0 if (kirilan == toplam and kontrol_tamam) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
