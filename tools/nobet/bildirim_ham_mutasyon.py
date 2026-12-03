#!/usr/bin/env python3
"""BİLDİRİMDE HAM DEĞER + CLASH ADI — MUTASYON SINAVI (2026-12-03, kol S-bildirim)

Soru: üç yeni nöbet ısırıyor mu?
  · tests/notification/bildirim-bicimi.test.ts  (fiyat cihaz dilinde tam rakam · sembol tabanı · 6 gönderici)
  · tests/reward/odul-kademesi.test.ts          ({{tierName}} iki göndericide aynı anlam · yedek dal)
  · tests/clash/ladder-ad.test.ts               (sıralama satırı /leaderboards şekli · misafir kod adı)
ONARIM S-bildirim (2026-12-03, şüpheci inceleme sonrası) ekledi:
  · tests/notification/bildirim-kapanis-davranis.test.ts (elle + toplu kapanış DAVRANIŞTA)
  · tests/leverage/leverage.worker-flow.test.ts "dolum bildirimi" (yükün şekli)
Her mutasyon bir kuralın BİR parçasını bozar ve en az bir iddiayı KIRMALIDIR.
KONTROL (yalnız yorum değişir) YEŞİL kalmalıdır.

Kurallar → kıran mutasyonlar (her kural ≥2):
  R-F1 ayraç dile göre (TR 1.646,74 · EN 1,646.74)        F1 · F2
  R-F2 KARAR 154 hane eşikleri                            F3 · F4
  R-F3 işaret önde, sıfır işaretsiz                        F5 · F1(işaretli TR örneği)
  R-F4 yuvarlama değişmedi (eski toFixed(2) ile eşit)      F9 · F2
  R-F5 her gönderici fiyatı fiyatYerel ile verir          F0 · F6 · F7 · F8 · F8b(davranış)
  R-S1 sembol tabanı (USD/USDT/P1X soneki)                 S1 · S2 · S5
  R-S2 her gönderici sembolü kısaltır                      F0 · S3 · S4 · S4b(davranış)
  R-T1 kademe VERİLENDEN türer (sıradan değil)             T2 · T3 · T5
  R-T2 ortak servis kademeyi gönderir (ham aralık değil)   T0 · T1
  R-T3 kayan ikiz: Basic kodları = worker listesi          T4 · T2
  R-T4 yedek dal: sınıflanamayan → '#a-b' + uyarı, yalnız o Y1 · Y2 · Y3 · Y4          (onarım)
  R-F6 değer çağrının kapanışında biter (kuyruk yok)       R1 · R2 · R3 · R4             (onarım)
  R-F7 elle/toplu kapanış + dolum DAVRANIŞTA yerel harita  R1b · R2b · R3b              (onarım)
  R-L1 /leaderboards şekli: HAM name (null olabilir)       L1 · L4 · L6                 (onarım: şef kararı)
  R-L2 username her satırda, ham                           L2 · L5                      (onarım: şef kararı)
  R-L3 geriye uyum: user nesnesi sızmaz, alanlar aynen     L3 · L2
  R-L4 misafir: name null + sunucunun kod adı              L5 · L6

⚠ DERLENMEYEN MUTASYON KANIT DEĞİLDİR: "Tests:" satırı yoksa, "0 total" ise ya da
"Test suite failed to run" görülürse sonuç DERLENMEDİ yazılır, KIRMIZI sayılmaz.
(Clash için "eski dosya" mutasyonu YOK: eski satır tipinde `name`/`username`
yok, test derlenmezdi — hedefli, DERLENEN mutasyonlar kullanıldı. Aynı sebeple
"username alanını sil" yerine L2 alanı yanlış değerle doldurur.)

⚠ `--forceExit` YALNIZ BU SINAVDA (emsal: v2_bildirim_servet_mutasyon.py) ·
`--reporters=default`: HTML raporu ana depoya yazılmasın.

Kök: `.env.test` bu ağaçta yoksa (paralel çalışma ağacı) koşu ANA depodan
`--rootDir <bu ağaç>` ile yapılır — `.env*` hiçbir yere kopyalanmaz.

Koşum:  python3 tools/nobet/bildirim_ham_mutasyon.py            # hepsi
        python3 tools/nobet/bildirim_ham_mutasyon.py F3 L6      # seçili
Karne:  tools/nobet/bildirim-ham-mutasyon-karnesi.txt (yalnız tam koşumda yazılır)
"""
import re
import subprocess
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parents[2]
TABAN_COMMIT = "989569a"  # düzeltmeden önceki main — "eski dosya" buradan okunur
KARNE = KOK / "tools/nobet/bildirim-ham-mutasyon-karnesi.txt"

BICIM = "src/features/notification/bildirim-bicimi.ts"
AKTIF = "src/features/leverage/activeMission/activeMission.service.ts"
ACILIS = "src/features/leverage/deployment/deployment.service.ts"
DOLUM = "src/workers/deployment.worker.ts"
OZET = "src/features/leaderboard/reward/odul-ozeti.ts"
SERVIS = "src/features/leaderboard/reward/leaderboard.reward.service.ts"
CLASH = "src/features/clash/clash.service.ts"

SUIT_F = "tests/notification/bildirim-bicimi.test.ts"
SUIT_T = "tests/reward/odul-kademesi.test.ts"
SUIT_L = "tests/clash/ladder-ad.test.ts"
SUIT_TPSL = "tests/tpsl/tpsl.economy.test.ts"
SUIT_LIK = "tests/leverage/likidasyon-push.test.ts"
SUIT_KD = "tests/notification/bildirim-kapanis-davranis.test.ts"
SUIT_WF = "tests/leverage/leverage.worker-flow.test.ts"

ESKI_DOSYA = object()  # dosyanın tamamı taban commit'teki hâline döner

SONEK = "    if (u.length > sonek.length && u.endsWith(sonek)) return u.slice(0, -sonek.length);"
SEVIYE = "            level: fiyatYerel(level ? new Decimal(level) : currentPrice!),"
LIKIDASYON = "          data: { symbol: sembolKisa(position.symbol), path: 'market' },"
KADEME_DALI = "      if (kademe) return kademe;"
YEDEK_DONUS = "      return `#${t.minRank}-${t.maxRank}`;"
YEDEK_UYARI = "      logger.warn('leaderboard.reward.kademe_siniflanamadi', {"
ELLE_FIYAT = "            price: fiyatYerel(currentPrice!),\n          },"
TOPLU_FIYAT = "      price: fiyatYerel(item.updates.closePrice),"
DOLUM_FIYAT = "          price: fiyatYerel(filled),"
AD_SATIRI = "    name: user.name ?? null,"
KULLANICI_SATIRI = "    username: user.username,"
SATIR_HARITASI = (
    "  return satirlar.map(({ user, ...satir }) => ({\n"
    "    ...satir,\n"
    "    name: user.name ?? null,\n"
    "    username: user.username,\n"
    "  }));"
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
        ["npm", "run", "test:izole", "--", *ek, str(KOK / suit), "--forceExit", "--reporters=default"],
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
    # ── R-F · fiyat biçimi ──────────────────────────────────────────────────
    ("F1", BICIM, SUIT_F, "  'tr-TR': { grup: '.', ondalik: ',' },",
     "  'tr-TR': { grup: ',', ondalik: '.' },",
     "TR ayraçları EN'inkiyle aynı (1,646.74 Türkçe gövdede)"),
    ("F2", BICIM, SUIT_F, "  return tam.replace(/\\B(?=(\\d{3})+(?!\\d))/g, grup);",
     "  return grup ? tam : tam;",
     "binlik gruplama sökülür (1646,74)"),
    ("F3", BICIM, SUIT_F, "  if (mutlak.gte(1)) return 2;", "  if (mutlak.gt(1)) return 2;",
     "KARAR 154 üst eşik kayar (1 → 5 hane)"),
    ("F4", BICIM, SUIT_F, "  if (mutlak.gte('0.01')) return 5;", "  if (mutlak.gte('0.001')) return 5;",
     "KARAR 154 alt eşik kayar (0,0099 → 5 hane)"),
    ("F5", BICIM, SUIT_F, "  const isaret = d.isNegative() && !sifir ? '-' : '';",
     "  const isaret = d.isNegative() ? '-' : '';",
     "sıfıra yuvarlanan eksi değer işaretli basılır (-0,00)"),
    ("F9", BICIM, SUIT_F, "  const ham = d.abs().toFixed(hane);", "  const ham = d.abs().toFixed(hane, 1);",
     "yuvarlama değişir (HALF_UP → aşağı): eski toFixed(2) ile ayrışır"),
    ("F0", AKTIF, SUIT_F, ESKI_DOSYA, None,
     "eski kod (taban commit): kapanış/TP-SL/likidasyon ham fiyat + ham sembol"),
    ("F6", AKTIF, SUIT_F, "      price: fiyatYerel(item.updates.closePrice),",
     "      price: item.updates.closePrice.toFixed(2),",
     "toplu kapanış ham toFixed(2)'ye döner"),
    ("F7", DOLUM, SUIT_F, "          price: fiyatYerel(filled),", "          price: filled.toFixed(2),",
     "emir dolumu (ikiz) ham toFixed(2)'ye döner"),
    ("F8", AKTIF, SUIT_F, SEVIYE,
     "            level: level ? new Decimal(level).toFixed(2) : currentPrice!.toFixed(2),",
     "TP/SL seviyesi ham toFixed(2)'ye döner"),
    ("F8b", AKTIF, SUIT_TPSL, SEVIYE,
     "            level: level ? new Decimal(level).toFixed(2) : currentPrice!.toFixed(2),",
     "TP/SL seviyesi ham — DAVRANIŞ süiti (gerçek stop kapanışı)"),
    # ── R-S · sembol ────────────────────────────────────────────────────────
    ("S1", BICIM, SUIT_F, "const CIFT_SONEKLERI = ['USDT', 'USD', 'P1X'] as const;",
     "const CIFT_SONEKLERI = ['USD', 'P1X'] as const;",
     "USDT soneki listeden düşer (BTCUSDT kalır)"),
    ("S2", BICIM, SUIT_F, SONEK,
     "    if (u.length > sonek.length && u.startsWith(sonek)) return u.slice(0, -sonek.length);",
     "sonek yerine önek aranır (ETHUSD kalır)"),
    ("S5", BICIM, SUIT_F, SONEK,
     "    if (u.length >= sonek.length && u.endsWith(sonek)) return u.slice(0, -sonek.length);",
     "boşluk koruması sökülür (USDT → boş dize)"),
    ("S3", ACILIS, SUIT_F, "          symbol: sembolKisa(position.symbol),",
     "          symbol: position.symbol,",
     "pozisyon açılışı ham çift kodu gönderir"),
    ("S4", AKTIF, SUIT_F, LIKIDASYON, "          data: { symbol: position.symbol, path: 'market' },",
     "likidasyon bildirimi ham çift kodu gönderir"),
    ("S4b", AKTIF, SUIT_LIK, LIKIDASYON, "          data: { symbol: position.symbol, path: 'market' },",
     "likidasyon ham sembol — DAVRANIŞ süiti (gerçek watcher kapanışı)"),
    # ── R-T · {{tierName}} ──────────────────────────────────────────────────
    ("T0", SERVIS, SUIT_T, ESKI_DOSYA, None,
     "eski kod (taban commit): ortak servis '#1-1' gönderir"),
    ("T1", SERVIS, SUIT_T, KADEME_DALI, "      if (kademe && t.minRank < 0) return kademe;",
     "kademe dalı hiç seçilmez (hep ham aralık yedeği)"),
    ("T5", SERVIS, SUIT_T, KADEME_DALI, "      if (kademe) return t.minRank === 1 ? 'Primal' : kademe;",
     "kademe SIRADAN türetilir (1. sıraya almadığı 'Primal' yazılır)"),
    ("T2", OZET, SUIT_T, "      else kademe = 'Normal';", "      else kademe = kademe ?? 'Basic';",
     "seviye-0 item 'Basic' sayılır"),
    ("T3", OZET, SUIT_T, "    if (o.type === 'GOLD') {\n      kademe = kademe ?? 'Basic';",
     "    if (o.type === 'GOLD') {\n      kademe = 'Basic';",
     "karışık ödülde Gold item'ı ezer (en yüksek kademe kuralı kırılır)"),
    ("T4", OZET, SUIT_T, "  'REFINEMENT_BOOST_SCROLL',\n  'REFINEMENT_COPY_SCROLL',\n];",
     "  'REFINEMENT_BOOST_SCROLL',\n];",
     "kayan ikiz: Basic kod listesi worker'dan ayrışır"),
    # ── R-T4 · yedek dal (onarım) ───────────────────────────────────────────
    ("Y1", SERVIS, SUIT_T, YEDEK_DONUS, "      return '';",
     "yedek dal boş döner (incelemenin YEŞİL kalan mutasyonu)"),
    ("Y2", SERVIS, SUIT_T, YEDEK_UYARI,
     "      logger.debug('leaderboard.reward.kademe_siniflanamadi', {",
     "yedek dal SESSİZ (uyarı debug'a iner)"),
    ("Y3", SERVIS, SUIT_T, YEDEK_DONUS, "      return 'Basic';",
     "sınıflanamayan ödüle kademe UYDURULUR"),
    ("Y4", SERVIS, SUIT_T, KADEME_DALI,
     "      if (kademe) {\n"
     "        logger.warn('leaderboard.reward.kademe_siniflanamadi', { leaderboardId, minRank: t.minRank, maxRank: t.maxRank });\n"
     "        return kademe;\n"
     "      }",
     "uyarı sınıflanan kademede de düşer (gürültü — 'yalnız sınıflanamayan' kırılır)"),
    # ── R-F6 · değer çağrının kapanışında biter (onarım) ────────────────────
    ("R1", AKTIF, SUIT_F, ELLE_FIYAT,
     "            price: fiyatYerel(currentPrice!)['en-US'],\n          },",
     "elle kapanış fiyatı tek dile iner — YAPISAL (inceleme: eski regex yeşildi)"),
    ("R2", AKTIF, SUIT_F, TOPLU_FIYAT, "      price: fiyatYerel(item.updates.closePrice)['tr-TR'],",
     "toplu kapanış fiyatı tek dile iner — YAPISAL"),
    ("R3", DOLUM, SUIT_F, DOLUM_FIYAT, "          price: fiyatYerel(filled)['en-US'],",
     "emir dolumu fiyatı tek dile iner — YAPISAL"),
    ("R4", ACILIS, SUIT_F, "          symbol: sembolKisa(position.symbol),",
     "          symbol: sembolKisa(position.symbol).toLowerCase(),",
     "sembol çağrısına kuyruk eklenir — YAPISAL (sembol çapası)"),
    # ── R-F7 · aynı mutasyonlar DAVRANIŞ süitlerinde (onarım) ───────────────
    ("R1b", AKTIF, SUIT_KD, ELLE_FIYAT,
     "            price: fiyatYerel(currentPrice!)['en-US'],\n          },",
     "elle kapanış tek dil — DAVRANIŞ (oyuncunun düğmesiyle aynı çağrı)"),
    ("R2b", AKTIF, SUIT_KD, TOPLU_FIYAT, "      price: fiyatYerel(item.updates.closePrice)['tr-TR'],",
     "toplu kapanış tek dil — DAVRANIŞ (sendNotificationEventBulk)"),
    ("R3b", DOLUM, SUIT_WF, DOLUM_FIYAT, "          price: fiyatYerel(filled)['en-US'],",
     "emir dolumu tek dil — DAVRANIŞ (gerçek worker tick'i)"),
    # ── R-L · clash sıralama satırı — /leaderboards şekli (onarım: şef kararı) ─
    ("L1", CLASH, SUIT_L, AD_SATIRI, "    name: user.name?.trim() || user.username,",
     "name HESAPLANMIŞ görünen ad olur (ilk sürümün şekli — şef kararına aykırı)"),
    ("L2", CLASH, SUIT_L, KULLANICI_SATIRI, "    username: user.name ?? user.username,",
     "username ham değil, görünen ad taşır"),
    ("L3", CLASH, SUIT_L, SATIR_HARITASI,
     "  return satirlar.map(s => ({ ...s, name: s.user.name ?? null, username: s.user.username }));",
     "user ilişkisi yanıta sızar (anahtar kümesi bozulur)"),
    ("L4", CLASH, SUIT_L, AD_SATIRI, "    name: user.name?.trim() || null,",
     "boşluk ad normalize edilir (ham değil — /leaderboards kırpmaz)"),
    ("L5", CLASH, SUIT_L, KULLANICI_SATIRI, "    username: user.username.slice(0, 8),",
     "username kısaltılır (kimlik öneki gibi basılır)"),
    ("L6", CLASH, SUIT_L, AD_SATIRI,
     "    name: user.name ?? (/^[a-z]+_[a-z]+_\\d{2}$/.test(user.username) ? 'Misafir' : null),",
     "misafire sabit ad yazılır (yalnız misafir kırılır)"),
]

KONTROLLER = [
    ("K-F", BICIM, SUIT_F, "export const BILINMEYEN = '—';",
     "export const BILINMEYEN = '—'; // kontrol: yalnız yorum"),
    ("K-T", OZET, SUIT_T, "export type OdulKademesi = 'Normal' | 'Basic';",
     "export type OdulKademesi = 'Normal' | 'Basic'; // kontrol: yalnız yorum"),
    ("K-L", CLASH, SUIT_L, AD_SATIRI, "    name: user.name ?? null, // kontrol: yalnız yorum"),
    ("K-S", SERVIS, SUIT_T, YEDEK_DONUS, "      return `#${t.minRank}-${t.maxRank}`; // kontrol: yalnız yorum"),
    ("K-A", AKTIF, SUIT_KD, TOPLU_FIYAT,
     "      price: fiyatYerel(item.updates.closePrice), // kontrol: yalnız yorum"),
    ("K-A2", AKTIF, SUIT_F, TOPLU_FIYAT,
     "      price: fiyatYerel(item.updates.closePrice), // kontrol: yalnız yorum"),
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
        "BİLDİRİMDE HAM DEĞER + CLASH ADI — MUTASYON KARNESİ (2026-12-03, kol S-bildirim)",
        f"Süitler: {SUIT_F} · {SUIT_T} · {SUIT_L} (+ davranış: {SUIT_TPSL} · {SUIT_LIK} · {SUIT_KD} · {SUIT_WF})",
        "Onarım S-bildirim (2026-12-03): Y1–Y4 · R1–R4 · R1b–R3b · L1–L6 (şef kararı şekli) · K-S · K-A · K-A2",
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
