#!/usr/bin/env python3
"""KAPI İDDİASI KAPISI — "denetleniyor" cümlesi kendini ölçer (PK-surec-18 · indeks:0.5).

═══ İKİ AYRI YALAN, TEK AİLE ══════════════════════════════════════════════
Külliyatta "bu kural denetleniyor" iddiası İKİ yerde yaşıyor ve ikisi de
kendi kapsamını söylemiyordu.

─── K1 · DENETİMİN KAPSAMI (PK-surec-18) ─────────────────────────────────
`piksel/kapi-dogrulama.json` 468 gereği KAPI-VAR/KAPI-YOK diye hükme
bağlıyor. Cümle doğru, KAPSAM yanıltıcı: denetlenen id aralığı
**GEREK kimlik aralığı 0003 … 1378** ve sınıf dağılımı

    ekonomi 203 · compliance 194 · guvenlik 71 · ötekiler SIFIR

Yani 9 sınıfın **6'sı** (dil · doktrin · gorsel · skill-hukmu · surec ·
teknik) denetimin hiç uğramadığı bir bantta yaşıyor. Denetim örneklemi
sınıfa göre değil **ID SIRASINA** göre alınmış; `surec` gerekleri
GEREK kimlik bandı 2932…3691 içinde olduğu için tamamı atlanmış.

Bu "eksik iş" değil, **ölçülmemiş kapsamdır**: dosya kendi sınırını
söylemediği sürece bir sonraki tur "468 denetlendi" satırını okuyup
işi bitmiş sanır ([[feedback_arac_kapsami]] — kapsamı ölçülmemiş araç
"denetleniyor" sandırır).

⇒ ÇÖZÜM SAYIYI BÜYÜTMEK DEĞİL, SINIRI YAZMAK. Dosya `kapsamSiniri` alanı
  taşır; bu kapı o alanın GERÇEKLE birebir tuttuğunu doğrular. Alan
  bayatlarsa (bir sınıf denetlenmeye başlar ya da yenisi düşerse) kapı
  kırılır. Ve eksik sınıf sayısı MANDALLIDIR: artamaz.

─── K2 · İDDİANIN ARKASI (indeks:0.5) ────────────────────────────────────
`anayasa.json`ın her kuralında `mevcutKapi` var. Ham bakışta 766 kural
"YOK demiyor" — ve ilk turumda bunu "766 iddia" sayıp %90 desteksizlik
buldum. **Sayı çürüktü**: değerleri sınıflandırınca üç kova çıktı

    VAR 181 · YOK 2925 · NOT 585

`NOT` kovası bir iddia DEĞİL, çoğu tam tersini söyleyen bir not:
`GEREK-0005` → *"strings_doctor.py (dil hattı denetçisi; **bu ifade
kuralını denetlemez**)"*. Onları iddia saymak, doğru yazılmış bir notu
ihlal ilan etmek olurdu ([[feedback_ham_sayi_yaniltir]]: N'i ÖNCE
sınıflandır).

Geriye ölçülebilir tek şart kalıyor: **`VAR` diyen bir kayıt, var olan bir
şeyi göstermelidir.** İki dal:
  · bir DOSYA ADI anıyorsa o dosya diskte bulunmalı
  · hiç dosya adı yoksa en az bir SEMBOL (`backtick`li) anmalı — "sunucu
    doğrulaması" gibi çıplak nesir bir kapı adresi değildir
Ve kendi kendini çürüten kayıt YASAK: 0697 numaralı GEREK kaydı bugün *"VAR —
feedback_lfa_locked doktrini (**otomatik kapı YOK**)"* diyor. Bir "VAR"ın
içinde "kapı YOK" yazamaz; o kayıt YOK kovasına aittir.

⚠ SINIR DÜRÜSTLÜĞÜ: bu kapı "iddia BİR ŞEYİ gösteriyor" der, "gösterdiği
şey kuralı GERÇEKTEN denetliyor" DEMEZ. Onun tek kanıtı mutasyondur ve o
ölçüm `anayasa_kapi_kaydi_guard`ın işi. Burada kapatılan yalan, adressiz
iddiadır.
"""
import json
import re
import sys
from pathlib import Path

PLANLAR = Path.home() / ".claude" / "plans" / "piksel"
ANAYASA = PLANLAR / "anayasa.json"
DOGRULAMA = PLANLAR / "kapi-dogrulama.json"
KOKLER = [
    Path("/Users/ustareader/Documents/CryptoHighwayIOS"),
    Path(__file__).resolve().parents[2],
]
UZANTI = (".py", ".ts", ".tsx", ".js", ".sh", ".swift", ".jq", ".json")
DOSYA_ADI = re.compile(r"[\w./-]+\.(?:py|ts|tsx|js|sh|jq|json|txt|swift)")
SEMBOL = re.compile(r"`[^`]+`")
# Kendi kendini çürüten kayıt: "VAR" der ama içinde kapı YOKLUĞUNU söyler.
CURUTEN = re.compile(r"kapı YOK|otomatik kapı YOK|denetlemez|kapı DEĞİL", re.I)
TABAN = Path(__file__).with_name("kapi_iddiasi_taban.json")


def diskteki_adlar() -> set:
    adlar = set()
    for kok in KOKLER:
        if not kok.exists():
            continue
        for f in kok.rglob("*"):
            if not f.is_file() or f.suffix not in UZANTI:
                continue
            if any(p in str(f) for p in ("/node_modules/", "/.git/", "/build/", "DerivedData")):
                continue
            adlar.add(f.name)
    return adlar


def k1_kapsam(anayasa: dict, dogrulama: dict) -> tuple[int, list[str]]:
    sinif = {k["id"]: k.get("sinif") for k in anayasa["kurallar"]}
    tum = {s for s in sinif.values() if s}
    denetlenen = {sinif.get(r.get("id")) for r in dogrulama.get("sonuclar", [])}
    eksik = sorted(tum - {d for d in denetlenen if d})

    hata = []
    beyan = dogrulama.get("kapsamSiniri")
    if not isinstance(beyan, dict):
        hata.append("🔴 `kapsamSiniri` alanı YOK — dosya kendi sınırını söylemiyor. "
                    f"Ölçülen: {len(eksik)} sınıf hiç denetlenmemiş ({', '.join(eksik)}).")
        return len(eksik), hata

    beyan_eksik = sorted(beyan.get("temsilEdilmeyen") or [])
    if beyan_eksik != eksik:
        hata.append("🔴 `kapsamSiniri.temsilEdilmeyen` BAYAT — beyan ile ölçüm ayrışıyor.\n"
                    f"     beyan : {beyan_eksik}\n"
                    f"     ölçüm : {eksik}")
    return len(eksik), hata


def k2_iddia(anayasa: dict, adlar: set) -> list[str]:
    hata = []
    for k in anayasa["kurallar"]:
        v = (k.get("mevcutKapi") or "").strip()
        if not v.upper().startswith("VAR"):
            continue
        if CURUTEN.search(v):
            hata.append(f"🔴 KENDİNİ ÇÜRÜTEN İDDİA · {k['id']} — \"VAR\" diyor ama içinde "
                        f"kapı YOKLUĞU yazıyor: {v[:96]!r}")
            continue
        dosyalar = [a.split("/")[-1] for a in DOSYA_ADI.findall(v)]
        if dosyalar:
            if not any(a in adlar for a in dosyalar):
                hata.append(f"🔴 ADRESSİZ İDDİA · {k['id']} — andığı dosya diskte YOK "
                            f"{dosyalar[:3]}: {v[:90]!r}")
        elif not SEMBOL.search(v):
            hata.append(f"🔴 ADRESSİZ İDDİA · {k['id']} — ne dosya ne sembol anıyor: {v[:90]!r}")
    return hata


def main() -> int:
    for p in (ANAYASA, DOGRULAMA):
        if not p.exists():
            print(f"🔴 VAKUM: {p} YOK — kapsam ölçülemedi.")
            return 1
    anayasa = json.loads(ANAYASA.read_text(encoding="utf-8"))
    dogrulama = json.loads(DOGRULAMA.read_text(encoding="utf-8"))

    # VAKUM: külliyat okunamazsa "0 ihlal" bir başarı değil bir körlüktür.
    if len(anayasa.get("kurallar", [])) < 3000:
        print(f"🔴 VAKUM: anayasa yalnız {len(anayasa.get('kurallar', []))} kural okundu.")
        return 1
    adlar = diskteki_adlar()
    if len(adlar) < 500:
        print(f"🔴 VAKUM: diskte yalnız {len(adlar)} kaynak dosyası bulundu — "
              "'her iddia adresli' burada ÖLÇÜLMEMEKTİR.")
        return 1

    kirmizi = 0
    eksik_n, k1 = k1_kapsam(anayasa, dogrulama)
    for h in k1:
        print(h)
        kirmizi = 1

    # MANDAL: temsil edilmeyen sınıf sayısı ARTAMAZ.
    taban = json.loads(TABAN.read_text(encoding="utf-8")) if TABAN.exists() else None
    if taban is None:
        TABAN.write_text(json.dumps({"temsilEdilmeyenSayisi": eksik_n}, ensure_ascii=False,
                                    indent=1) + "\n", encoding="utf-8")
        print(f"ⓘ TABAN DOĞDU: temsil edilmeyen sınıf {eksik_n}")
    else:
        t = taban["temsilEdilmeyenSayisi"]
        if eksik_n > t:
            print(f"🔴 KAPSAM MANDALI KIRILDI — taban {t}, şimdi {eksik_n}")
            kirmizi = 1
        elif eksik_n < t:
            TABAN.write_text(json.dumps({"temsilEdilmeyenSayisi": eksik_n}, ensure_ascii=False,
                                        indent=1) + "\n", encoding="utf-8")
            print(f"✅ MANDAL DÜŞTÜ: {t} → {eksik_n} [kilitlendi]")

    k2 = k2_iddia(anayasa, adlar)
    for h in k2[:15]:
        print(h)
    if k2:
        print(f"   … toplam {len(k2)} adressiz/çürüten iddia")
        kirmizi = 1

    if not kirmizi:
        var = sum(1 for k in anayasa["kurallar"]
                  if (k.get("mevcutKapi") or "").strip().upper().startswith("VAR"))
        print(f"✅ KAPI İDDİASI TEMİZ — {var} «VAR» iddiasının hepsi adresli · "
              f"denetim kapsamı beyan edilmiş (temsil edilmeyen {eksik_n} sınıf, mandallı) · "
              f"disk {len(adlar)} dosya")
    return kirmizi


if __name__ == "__main__":
    sys.exit(main())
