#!/usr/bin/env python3
"""BOSS FAZI BAYRAĞI + KIRIK SERİ + TÜRKÇE YÜZDE — MUTASYON SINAVI (2026-12-03, kol lfa-faz)

Soru: üç düzeltmenin testleri ısırıyor mu? Her mutasyon bir kuralı bozar ve kendi süitini KIRMALIDIR;
KONTROL (yalnız yorum değişir) YEŞİL kalmalıdır. Derlenmeyen mutasyon kanıt sayılmaz.
Koşucu (`kos` · `uygula`) emsalden gelir: v2_bildirim_servet_mutasyon.py — izole DB, `.env*` kopyalanmaz.

Koşum:  python3 tools/nobet/lfa_faz_mutasyon.py            # hepsi → lfa-faz-mutasyon-karnesi.txt
        python3 tools/nobet/lfa_faz_mutasyon.py F1 S2      # seçili
"""
import sys

from v2_bildirim_servet_mutasyon import KOK, kos, uygula

FAZ, SERI, YUZDE = (
    "tests/lfa/boss-fazi-bayragi.test.ts",
    "tests/mission/seri-odulu-ilk-yurutme.test.ts",
    "tests/mission/mission-korpusu-uretec.test.ts",
)
WSS = "src/sockets/wssOnline.ts"
YARDIMCI = "src/features/lfa/omegatsu-fazi.ts"
ATES = "src/workers/lfa-fire.worker.ts"
DUSUS = "src/workers/lfa-decay.worker.ts"
ILERLEME = "src/features/mission/mission.progress.service.ts"
URETEC = "scripts/uret-mission-korpusu.ts"
SAYIM = "tools/prod-yaz/sinyal-yuzde-oku.js"
ILET = "isOmegatsuActive: omegatsuFaziAcikMi(evt.omegatsuEndTs, Date.now()),"
TABAN = "const zincirTabani = streakBroken ? 0 : progress.currentChainCount;"

# (ad, hedef, süit, eski, yeni, bozulan kural) — yeni = None → KONTROL
MUTASYONLAR = [
    ("F1", WSS, FAZ, ILET, "isOmegatsuActive: false,", "eski kod: iletici hep 'faz kapalı' der"),
    ("F2", WSS, FAZ, ILET, "isOmegatsuActive: Number(evt.omegatsuEndTs) > Date.now(),",
     "iletici bayrağı kendi hesabıyla üretir (sınırda bağlantı anından ayrışır)"),
    ("F3", ATES, FAZ, "omegatsuEndTs: data.omegatsu_end_ts,", "", "ateş turu alanı yayınlamaz"),
    ("F4", ATES, FAZ, "omegatsuEndTs: data.omegatsu_end_ts,",
     "omegatsuEndTs: (await redisClient.hmGet(key, ['omegatsu_end_ts']))[0] ?? undefined,", "ek Redis turu açılır"),
    ("F5", ATES, FAZ, 'omegatsuEndTs: stale[2] ?? "0",', "", "'yük söndü' yayını fazı kapatır"),
    ("F6", DUSUS, FAZ, 'omegatsuEndTs: combo > 0n ? data.omegatsu_end_ts : "0",', "", "combo düşüşü fazı kapatır"),
    ("F7", DUSUS, FAZ, 'combo > 0n ? data.omegatsu_end_ts : "0"', "data.omegatsu_end_ts",
     "combo 0 olan son yayın bayrağı açık bırakır"),
    ("F8", YARDIMCI, FAZ, "return bitis > 0 && simdi <= bitis;", "return bitis > 0;", "faz hiç bitmez"),
    ("F9", YARDIMCI, FAZ, "bitisTs ?? '0'", "bitisTs ?? '9999999999999'", "alanı olmayan eski yayın 'açık' sayılır"),
    ("S1", ILERLEME, SERI, TABAN,
     "const zincirTabani = streakBroken && type === 'EXECUTE' ? 0 : progress.currentChainCount;",
     "eski kod: önce sinyal gelince 46 → 47"),
    ("S2", ILERLEME, SERI, TABAN, "const zincirTabani = progress.currentChainCount;", "kırılma sayacı hiç sıfırlamaz"),
    ("S3", ILERLEME, SERI, TABAN,
     "const zincirTabani = streakBroken || type === 'REACTION' ? 0 : progress.currentChainCount;",
     "sinyal KIRILMAMIŞ serinin sayacını da siler"),
    ("S4", ILERLEME, SERI, "type === 'EXECUTE' ? zincirTabani + 1 : zincirTabani;", "zincirTabani + 1;",
     "sinyal zincir sayılır"),
    ("S5", ILERLEME, SERI, "Math.max(progress.longestChainCount, newChainCount)", "newChainCount", "rekor da silinir"),
    ("Y1", URETEC, YUZDE, "1 saat ${yuzdeTR(yuzde1s)}", "1 saat ${isaretli(yuzde1s)}%", "eski kod: açıklama '-0.19%'"),
    ("Y2", URETEC, YUZDE, "(1 saat ${yuzdeTR(s.yuzde1s)}", "(1 saat ${isaretli(s.yuzde1s)}%", "eski kod: gerekçe '-0.19%'"),
    ("Y3", URETEC, YUZDE, "`${isaret}%${sayi", "`%${isaret}${sayi", "işaret yanlış yerde: '%-0,19'"),
    ("Y4", URETEC, YUZDE, "Number(sayi) === 0 ? '' : x < 0", "x < 0", "eksi sıfır: '-%0,00'"),
    ("Y5", SAYIM, YUZDE, "/\\d%/", "/%\\d/", "sayım betiği ters biçimi sayar"),
    ("Y6", SAYIM, YUZDE, "SET TRANSACTION READ ONLY", "SELECT 1", "sayım işlemi yazılabilir"),
    ("K1", YARDIMCI, FAZ, "return bitis > 0 && simdi <= bitis;", "return bitis > 0 && simdi <= bitis; // kontrol", None),
    ("K2", ILERLEME, SERI, TABAN, TABAN + " // kontrol", None),
    ("K3", URETEC, YUZDE, "const sayi = Math.abs(x).toFixed(2);", "const sayi = Math.abs(x).toFixed(2); // kontrol", None),
]


def main(secili: list[str]) -> int:
    karne, hata = [], 0
    for ad, hedef, suit, eski, yeni, kural in MUTASYONLAR:
        if secili and ad not in secili:
            continue
        asil = uygula(hedef, eski, yeni)
        try:
            sonuc, satir, dusen = kos(suit)
        finally:
            (KOK / hedef).write_text(asil, encoding="utf-8")
        tamam = sonuc == ("KIRMIZI" if kural else "YEŞİL")
        hata += not tamam
        karne += [f"{'✅' if tamam else '❌'} {ad} · {kural or 'KONTROL (yalnız yorum)'} → {sonuc} · {satir}"]
        karne += [f"      ✕ {d}" for d in dusen]
        print(karne[-1 - len(dusen)], flush=True)
    ozet = f"KARNE: {len([k for k in karne if not k.startswith(' ')]) - hata} beklenen · {hata} beklenmeyen"
    print(ozet, flush=True)
    if not secili:
        (KOK / "tools/nobet/lfa-faz-mutasyon-karnesi.txt").write_text("\n".join([*karne, ozet]) + "\n", encoding="utf-8")
    return 1 if hata else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
