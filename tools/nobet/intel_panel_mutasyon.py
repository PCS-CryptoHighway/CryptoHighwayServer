#!/usr/bin/env python3
"""SİNYAL PANELİ · MUTASYON SINAVI (2026-09-21 · hüküm 21.304)

Panel, sinyali her gün ELLE yazan tek yüzey. Testleri yeşil olması sınadığını
KANITLAMAZ — bu sınav onu sorar. Her mutasyon gerçek bir kusur sınıfını geri
getirir ve KENDİ testini kırmalıdır (yalnız "bir şey kırıldı" yetmez; kırılan
testin adı da denetlenir):

  M1  yönetim kapısı sökülür        → anahtarsız yazım (panel herkese açılır)
  M2  toplam-100 kapısı sökülür     → sheet kalıcı kapalı sinyal yayınlanır
  M3  ölçek kapısı sökülür          → halka dolu ama yazı "3.70" (grafik yalanı)
  M4  görünmez zorunlu alan kapısı  → iOS kartı komple "UNKNOWN"a düşer
  M5  yasak dil taraması sökülür    → "Guaranteed profit" oyuncuya gider
  M6  TR yazımı sökülür             → panelde yazılan Türkçe hiçbir yere düşmez
  M7  kurulum arızası 401'e saklanır→ anahtar TANIMSIZKEN yazım açılır (kapı yok)

KONTROL: yalnız yorum değişir — yeşil KALMALI.

Koşum:  python3 tools/nobet/intel_panel_mutasyon.py
Karne:  tools/nobet/intel-panel-mutasyon-karnesi.txt
"""
import os
import re
import shutil
import signal
import subprocess
from pathlib import Path

KOK = Path(__file__).resolve().parents[2]
ROTA = KOK / "src/features/mission/intel-panel.route.ts"
DOGRULA = KOK / "src/features/mission/intel-panel.dogrula.ts"
SUIT = "tests/mission/intel-panel.test.ts"
KARNE = Path(__file__).resolve().parent / "intel-panel-mutasyon-karnesi.txt"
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
        return "ZAMAN AŞIMI", f"{SURE_SINIRI_SN} sn", []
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
        "M1 · YÖNETİM KAPISI SÖKÜLÜR: anahtarsız yazım",
        ROTA,
        "  if (req.headers['x-admin-secret'] !== beklenen) {",
        "  if (req.headers['x-admin-secret'] !== beklenen && Boolean(0)) {",
        "anahtarsız istek 401",
    ),
    (
        "M7 · KURULUM ARIZASI 401'İN ARKASINA SAKLANIR: anahtar YOKKEN yazıma izin",
        ROTA,
        "  if (!beklenen) {",
        "  if (!beklenen && Boolean(0)) {",
        "sunucuda anahtar YOKSA 503",
    ),
    (
        "M2 · TOPLAM-100 KAPISI SÖKÜLÜR",
        DOGRULA,
        "      if (Math.abs(toplam - 100) >= 0.1) hatalar.push(`assets: toplam %${toplam} — tam 100 olmalı`);",
        "      if (Math.abs(toplam - 100) >= 1e9) hatalar.push(`assets: toplam %${toplam} — tam 100 olmalı`);",
        "toplam 100 değilse",
    ),
    (
        "M3 · ÖLÇEK KAPISI SÖKÜLÜR: [-1,+1] dışına izin",
        DOGRULA,
        "  if (v < OLCEK_ALT || v > OLCEK_UST) {",
        "  if (v < OLCEK_ALT * 1e9 || v > OLCEK_UST * 1e9) {",
        "ölçek dışı MTPI",
    ),
    (
        "M4 · GÖRÜNMEZ ZORUNLU ALAN KAPISI SÖKÜLÜR",
        DOGRULA,
        "    doluMu('mediumTermProbability (ekranda görünmez, zorunlu)', girdi.mediumTermProbability, hatalar);",
        "    void girdi.mediumTermProbability;",
        "GÖRÜNMEYEN zorunlu alan",
    ),
    (
        "M5 · YASAK DİL TARAMASI SÖKÜLÜR",
        DOGRULA,
        "  for (const h of isabetler) hatalar.push(`YASAK DİL — ${h.alan}: /${h.kalip}/ (para vaadi · sahte aciliyet)`);",
        "  void isabetler;",
        "yasak dil yazılamaz",
    ),
    (
        "M6 · TR YAZIMI SÖKÜLÜR: panelde yazılan Türkçe hiçbir yere düşmez",
        ROTA,
        "  for (const alan of ['description', 'reasoning'] as const) {",
        "  for (const alan of [] as Array<'description' | 'reasoning'>) {",
        "TR metin GERÇEKTEN yazılır",
    ),
    (
        "KONTROL · yalnız yorum (yeşil KALMALI)",
        ROTA,
        "/** Panelin kimliğiyle yazılan satırların denetim izi. */",
        "/** Panelin kimliğiyle yazılan satırların denetim izi [kontrol mutasyonu]. */",
        None,
    ),
]


def main() -> int:
    yedekler = {}
    for d in (ROTA, DOGRULA):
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
        "SİNYAL PANELİ · MUTASYON KARNESİ (21.304)\n\n" + "\n".join(satirlar)
        + f"\n\nSONUÇ: {'✓ tüm mutasyonlar kendi testini kırdı, kontrol yeşil' if kotu == 0 else f'🔴 {kotu} sorunlu satır'}\n",
        encoding="utf-8",
    )
    return 0 if kotu == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
