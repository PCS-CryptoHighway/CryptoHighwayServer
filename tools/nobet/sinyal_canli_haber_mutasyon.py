#!/usr/bin/env python3
"""SİNYAL CANLI HABERİ · MUTASYON SINAVI (2026-09-21 · hüküm 21.307)

Bu zincir 21.307'ye kadar SESSİZCE ölüydü: yayın vardı, abone yoktu. Böyle bir
kusur tekrar doğarsa testlerin bunu SÖYLEMESİ gerekir. Her mutasyon o ölümün
bir biçimini geri getirir ve KENDİ testini kırmalıdır (kırılan testin adı da
denetlenir; "bir şey kırıldı" yetmez).

  M1  yayıncı literale döner      → ad iki uçta ayrı yazılır (sürüklenme kapısı)
  M2  ikinci yayın yolu susar     → panelin "güncelle" düğmesi haber vermez
  M3  fanout YANLIŞ kanalı dinler → kanal yine abonesiz: 21.307 öncesi hâl
  M4  tip kapısı sökülür          → tanınmayan olay kare üretir
  M5  kimlik kapısı sökülür       → istemci neyi çekeceğini bilmeden haber alır
  M6  kare sinyali TAŞIR          → ikinci gerçek (dil/oturum çözümü baypas)

KONTROL: yalnız yorum değişir — yeşil KALMALI.

Koşum:  python3 tools/nobet/sinyal_canli_haber_mutasyon.py
Karne:  tools/nobet/sinyal-canli-haber-mutasyon-karnesi.txt
"""
import os
import re
import shutil
import signal
import subprocess
from pathlib import Path

KOK = Path(__file__).resolve().parents[2]
KANAL = KOK / "src/features/mission/signal.channel.ts"
SERVIS = KOK / "src/features/mission/mission.service.ts"
WSS = KOK / "src/sockets/wssOnline.ts"
SUIT = "tests/mission/sinyal-canli-haber.test.ts"
KARNE = Path(__file__).resolve().parent / "sinyal-canli-haber-mutasyon-karnesi.txt"
SURE_SINIRI_SN = 300


def kos() -> tuple[str, str, list[str]]:
    p = subprocess.Popen(
        ["npm", "run", "test:izole", "--", SUIT],
        cwd=KOK, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        start_new_session=True,
    )
    try:
        cikti, _ = p.communicate(timeout=SURE_SINIRI_SN)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL)
        p.communicate()
        # ⚠ Bu depoda asılmanın EN SIK sebebi mutasyonun DERLENMEMESİ: tip
        # hatasında jest çıktı vermeden bekler. Zaman aşımı bir KIRMIZI değil,
        # bir KÖRLÜKTÜR — mutasyon derlenir hâle getirilmeli.
        return "ZAMAN AŞIMI (muhtemelen DERLENMİYOR)", f"{SURE_SINIRI_SN} sn", []
    c = re.sub(r"\x1b\[[0-9;]*m", "", cikti or "")
    # 🔴 DERLENMEYEN MUTASYON KANIT DEĞİLDİR ("Tests: 0 total" bir körlüktür).
    if "Tests:" not in c:
        return "DERLENMEDİ", c[-300:].replace("\n", " "), []
    satir = [l for l in c.splitlines() if "Tests:" in l][-1].strip()
    if " 0 total" in satir or "Test suite failed to run" in c:
        return "DERLENMEDİ", satir, []
    kirilanlar = [l.strip() for l in c.splitlines()
                  if l.strip().startswith("✕") or (l.strip().startswith("● ") and "›" in l)]
    return ("KIRMIZI" if "failed" in satir else "YEŞİL"), satir, kirilanlar


# (ad, dosya, eski, yeni, kırılması beklenen testin adından bir parça)
MUTASYONLAR = [
    (
        "M1 · YAYINCI LİTERALE DÖNER: ad iki uçta ayrı yazılır",
        SERVIS,
        "    publisher.publish(SIGNAL_UPDATE_CHANNEL, JSON.stringify({\n      type: 'CREATED',",
        "    publisher.publish('signal:update', JSON.stringify({\n      type: 'CREATED',",
        "KANAL ADI TEK KAYNAKTAN",
    ),
    (
        "M2 · İKİNCİ YAYIN YOLU SUSAR: panelin 'güncelle' düğmesi haber vermez",
        SERVIS,
        # ⚠ İLK DENEME `void 0 &&` İDİ — TypeScript onu REDDEDİYOR (TS2873
        # "This kind of expression is always falsy") ⇒ süit derlenmiyor, jest
        # ASILIYOR ve sonuç ZAMAN AŞIMI oluyor. Derlenmeyen mutasyon kanıt
        # değildir. Bunun yerine haber ÖLÜ bir kanala gider: derlenir, çalışır,
        # ve haber hiçbir aboneye ulaşmaz — 21.307 öncesi hâlin ta kendisi.
        "    publisher.publish(SIGNAL_UPDATE_CHANNEL, JSON.stringify({\n      type: 'UPDATED',",
        "    publisher.publish(`${SIGNAL_UPDATE_CHANNEL}-olu`, JSON.stringify({\n      type: 'UPDATED',",
        "GÜNCELLEME yazılınca da HABER GİDER",
    ),
    (
        "M3 · FANOUT YANLIŞ KANALI DİNLER: kanal yine abonesiz kalır",
        WSS,
        "    await subscriber.subscribe(SIGNAL_UPDATE_CHANNEL, message => {",
        "    await subscriber.subscribe(LEADERBOARD_UPDATE_CHANNEL, message => {",
        "FANOUT",
    ),
    (
        "M4 · TİP KAPISI SÖKÜLÜR: tanınmayan olay kare üretir",
        KANAL,
        "  if (typeof y.type !== 'string' || !GECERLI_TIPLER.has(y.type)) return null;",
        "  if (typeof y.type !== 'string') return null;",
        "TANINMAYAN TİP",
    ),
    (
        "M5 · KİMLİK KAPISI SÖKÜLÜR: kimliksiz haber geçer",
        KANAL,
        "  if (typeof y.signalId !== 'string' || y.signalId.trim() === '') return null;",
        "  if (typeof y.signalId !== 'string' && Boolean(0)) return null;",
        "KİMLİKSİZ HABER",
    ),
    (
        "M6 · KARE SİNYALİ TAŞIR: ikinci gerçek doğar",
        KANAL,
        "    payload: {\n      kind: y.type,",
        "    payload: {\n      ...(govde as Record<string, unknown>),\n      kind: y.type,",
        "KARE SATIR TAŞIMAZ",
    ),
    (
        "KONTROL · yalnız yorum (yeşil KALMALI)",
        KANAL,
        "/** Redis kanalı — yayıncı (`mission.service`) ve fanout (`wssOnline`) ortak. */",
        "/** Redis kanalı — yayıncı ve fanout ortak [kontrol mutasyonu]. */",
        None,
    ),
]


def main() -> int:
    yedekler = {}
    for d in (KANAL, SERVIS, WSS):
        y = d.with_suffix(d.suffix + ".MUTASYON_YEDEK")
        shutil.copy2(d, y)
        yedekler[d] = y
    satirlar, kotu = [], 0
    try:
        durum, ozet, _ = kos()
        satirlar.append(f"M0 · dokunulmamış ağaç → {durum}  ({ozet})")
        print(satirlar[-1])
        if durum != "YEŞİL":
            satirlar.append("🔴 M0 YEŞİL DEĞİL — mutasyonlar anlamsız, sınav durduruldu.")
            print(satirlar[-1])
            return 1

        for ad, dosya, eski, yeni, beklenen in MUTASYONLAR:
            for d, y in yedekler.items():
                shutil.copy2(y, d)
            metin = yedekler[dosya].read_text(encoding="utf-8")
            if metin.count(eski) != 1:
                satirlar.append(f"{ad}\n    🔴 ÇAPA TUTMADI ({metin.count(eski)} eşleşme) — UYGULANMADI")
                print(satirlar[-1]); kotu += 1
                continue
            dosya.write_text(metin.replace(eski, yeni, 1), encoding="utf-8")
            durum, ozet, kirilanlar = kos()
            if beklenen is None:
                iyi, ek = durum == "YEŞİL", ""
            else:
                kendi = any(beklenen in k for k in kirilanlar)
                iyi = durum == "KIRMIZI" and kendi
                ek = f"\n    kendi testi kırıldı mı ('{beklenen}'): {'EVET' if kendi else 'HAYIR'}"
                ek += "".join(f"\n      {k}" for k in kirilanlar[:4])
            kotu += 0 if iyi else 1
            satirlar.append(f"{ad}\n    {'✓' if iyi else '🔴'} {durum} — {ozet}{ek}")
            print(satirlar[-1])
    finally:
        for d, y in yedekler.items():
            shutil.copy2(y, d)
            y.unlink()

    KARNE.write_text(
        "SİNYAL CANLI HABERİ · MUTASYON KARNESİ (21.307)\n\n" + "\n".join(satirlar)
        + f"\n\nSONUÇ: {'✓ tüm mutasyonlar kendi testini kırdı, kontrol yeşil' if kotu == 0 else f'🔴 {kotu} sorunlu satır'}\n",
        encoding="utf-8",
    )
    return 0 if kotu == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
