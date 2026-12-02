#!/usr/bin/env python3
"""
defter_kapisi.py — MOTORUN NÖBETİ: defter çürürse motor yanlış iş seçer (2026-09-07).

Bir seçici script ancak beslendiği veri kadar iyidir. Bu kapı olmadan
`is-defteri.jsonl` sessizce çürür ve `sirada.py` "kafana göre" seçmeye
teknik olarak geri döner — yalnız bu kez suçlu bir script olur.

═══ ALTI KURAL ══════════════════════════════════════════════════════════════
  K1 SÖZLÜK      `durum` KAPALI kümede mi (8 değer). İndeksin bugünkü 18
                 yazımlı serbest metni bir daha oluşamaz. 8. değer `DAIMI`:
                 biten bir İŞ değil her tur uygulanan bir KURAL; kuyruktan
                 çıkar ama `sirada.py`nin TEPESİNDE banner olarak durur.
  K2 GEREKÇE     `YAPILMAYACAK` GEREKÇESİZ yazılamaz — sessizce düşürme yok.
  K3 KAPSAM      Her kaynak ≥ beklenen sayıda kayıt vermiş mi. **CIRCIR:**
                 sayı DÜŞEMEZ; düşerse bir kaynak sessizce kırılmıştır.
  K4 BAĞ CIRCIRI `indekse bağlı` oranı düşemez (`defter-circir.json` mandalı).
  K5 DENGE       oyuncu-görünür / atölye oranı — atölyeye kaçış ölçülür.
  K6 VAKUM       kural kümelerinin kendisi boşaltılmış mı; ve defter boş mu.
  K8 KAPI ALANI   `kapi` taşıyan iş kalemi sayısı DÜŞEMEZ (durumdan BAĞIMSIZ:
                 kapanmak alanı silmez, kopan ingest kolu siler) — bu alan bugün
                 İKİ KEZ sessizce düşmüş bulundu (piksel-plani ve
                 kapi-dogrulama); düşerse hayalet süzgeci körleşir.
  K9 MÜKERRER ID  indekste aynı alt-faz kimliği İKİ satırda yaşayamaz —
                 hüküm KİMLİĞE bindiği için biri ötekini SESSİZCE kapatır.
  K7 YETİM HÜKÜM her hüküm bir kaleme ÇARPMIŞ mı — çarpmayan karar
                 KAYBOLMUŞ karardır (eskiden `continue` ile sessizce
                 düşüyordu ve yorumu bunu meşru gösteriyordu).
                 **Boş kümede her iddia doğrudur** ([[feedback_vakum_basari]]).

═══ NİYE K6 VAR ════════════════════════════════════════════════════════════
Bu projede en pahalı yanılgı "aracın başarısızlığı başarısıyla aynı şekle
sahip olabilir"dir: `exit 0` · boş liste · `all([])`. Bir nöbet kendi
susturulmasını göremiyorsa nöbet değildir. K6 tam olarak bunu sınar ve
MD5 mutasyonunun hedefidir.

MUTASYON KANITI (`defter_kapisi_mutasyon.py`):
  MD1 sözlük dışı `durum` yazılır          → 🔴 K1
  MD2 gerekçesiz `YAPILMAYACAK`            → 🔴 K2
  MD3 bir kaynağın kayıtları düşürülür     → 🔴 K3
  MD4 bağ cırcırı düşürülür                → 🔴 K4
  MD5 kural kümesi boşaltılır (dedektör)   → 🔴 K6  ← vakum
  MD6 defter tamamen boşaltılır            → 🔴 K6
  MD7 hükme uydurma bir kimlik yazılır     → 🔴 K7
  MD7b hükme uydurma `motor:` kimlik        → ✅ (meşru: motor kendi işini yazar)
  MD9 bir kaynağın `kapi` alanı ingest'ten düşürülür → 🔴 K8
  MD12 indekse mükerrer bir alt-faz kimliği eklenir  → 🔴 K9
  MD8 `MOTOR_ONEKI` boşaltılır (herkes muaf)→ 🔴 K4 MUAFİYET SIZDI + ŞİŞTİ
"""
import argparse, json, os, subprocess, sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

PLANS = Path(os.environ.get("PLANS_DIR", Path.home() / ".claude/plans"))
DEFTER = PLANS / "is-defteri.jsonl"
CIRCIR = PLANS / "defter-circir.json"
HUKUMLER = PLANS / "defter-hukumleri.jsonl"
# Motorun KENDİ kaleminin tek meşru öneki (bkz. defter_kur.MOTOR_ONEKI).
MOTOR_ONEKI = "motor:"

DURUMLAR = {"ACIK", "YAPILDI", "PARK-READER", "PARK-PROD", "PARK-ARAC",
            "YAPILMAYACAK", "YINELENEN", "DAIMI"}
TURLER = {"is", "ilke"}
# Her kaynağın beklenen kayıt sayısı — ÖLÇÜLDÜ (2026-09-07), tahmin değil.
BEKLENEN = {"pk": 256, "talep": 75, "gerek": 3691, "kapi": 468, "env": 966,
            "gerekham": 3742, "derinlik": 228, "yuzey": 131, "ryu": 22,
            "icerik": 16, "pnueli": 626, "indeks": 375}


def oku():
    if not DEFTER.exists():
        return None
    return [json.loads(l) for l in DEFTER.read_text(encoding="utf-8").splitlines()
            if l.strip()]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mandalla", action="store_true",
                    help="cırcır tabanını BUGÜNKÜ değere çeker (yalnız YÜKSELTİR)")
    a = ap.parse_args()
    hata = []

    # ── K6a · VAKUM: kural kümelerinin KENDİSİ sağlam mı ──────────────────
    # Bu blok EN BAŞTA durur çünkü aşağıdaki her döngü boş kümede sessizce
    # "kusur yok" der. Nöbet önce KENDİNİ sınar.
    if len(DURUMLAR) != 8 or len(TURLER) != 2 or len(BEKLENEN) != 12:
        print(f"🔴 K6 VAKUM: kural kümeleri bozulmuş "
              f"(durum {len(DURUMLAR)}/8 · tür {len(TURLER)}/2 · kaynak {len(BEKLENEN)}/12)"
              f"\n   Boş/eksik kümede her iddia doğrudur — bu kapı ÖLÇMÜYOR.")
        return 1
    if sum(BEKLENEN.values()) < 10000:
        print(f"🔴 K6 VAKUM: beklenen toplam {sum(BEKLENEN.values())} < 10.000 — "
              "kaynak listesi budanmış")
        return 1

    kayitlar = oku()
    if not kayitlar:
        print(f"🔴 K6 VAKUM: defter yok ya da BOŞ ({DEFTER})")
        return 1
    if len(kayitlar) < 10000:
        print(f"🔴 K6 VAKUM: defter {len(kayitlar)} satır — 10.000'in altında, "
              "bir kaynak sessizce düşmüş")
        return 1

    # ── K1 · KAPALI SÖZLÜK ────────────────────────────────────────────────
    disi = Counter(k["durum"] for k in kayitlar if k["durum"] not in DURUMLAR)
    if disi:
        hata.append(f"K1 SÖZLÜK: {sum(disi.values())} kayıt sözlük dışı durum "
                    f"taşıyor → {dict(disi.most_common(5))}")
    tdisi = Counter(k.get("tur") for k in kayitlar if k.get("tur") not in TURLER)
    if tdisi:
        hata.append(f"K1 SÖZLÜK: {sum(tdisi.values())} kayıt sözlük dışı tür → {dict(tdisi)}")

    # ── K2 · GEREKÇESİZ DÜŞÜRME YOK ───────────────────────────────────────
    ysz = [k["id"] for k in kayitlar
           if k["durum"] == "YAPILMAYACAK" and not (k.get("gerekce") or "").strip()]
    if ysz:
        hata.append(f"K2 GEREKÇE: {len(ysz)} kalem GEREKÇESİZ 'YAPILMAYACAK' — "
                    f"sessizce düşürme yasak → {ysz[:4]}")

    # ── K3 · KAYNAK KAPSAMI (cırcır: DÜŞEMEZ) ─────────────────────────────
    say = Counter(k["id"].split(":")[0] for k in kayitlar)
    for kay, bek in sorted(BEKLENEN.items()):
        n = say.get(kay, 0)
        if n == 0:
            hata.append(f"K3 KAPSAM: `{kay}` 0 kayıt — ingest KIRIK "
                        "(0 'kaynak boş' değil 'okuma kırık' demektir)")
        elif n < bek:
            hata.append(f"K3 KAPSAM: `{kay}` {n} < {bek} — kaynak sessizce daralmış")

    # ── K4/K5 · CIRCIRLAR ─────────────────────────────────────────────────
    isler = [k for k in kayitlar if k["tur"] == "is" and k["durum"] != "YINELENEN"]
    # 🔴 MUAFİYET, VE KAPSAMI TEK BİR ÖNEKTİR — dosyaya, dizine, TİPE değil.
    # `motor:` kalemleri motorun KENDİ işidir; kaynakları bu defterin kendisidir
    # ve indekste karşılıkları YOKTUR (olamaz da). Bağ oranının paydasında
    # durmaları cırcırı motoru KENDİ kaydını tuttuğu için cezalandırır hâle
    # getirirdi — ilk `motor:` satırı yazıldığı an kapı kırmızı yandı.
    # ⚠ Muafiyet SAYILIR ve BASILIR: sessizce büyüyemez
    # ([[feedback_muhur_kapsami_tiptir]] — kimsenin vermediği af).
    motor = [k for k in isler if k["id"].startswith(MOTOR_ONEKI)]
    olculen = [k for k in isler if not k["id"].startswith(MOTOR_ONEKI)]

    # 🔴 MANDAL KÜMESİ `isler`DEN AYRIDIR — VE K8'İN KENDİ YASASI BUNU
    #    ZATEN SÖYLÜYORDU (2026-09-08'de fark edildi):
    #      "K8 KAPI ALANI: `kapi` taşıyan iş kalemi sayısı DÜŞEMEZ
    #       (durumdan BAĞIMSIZ: kapanmak alanı silmez, kopan ingest kolu siler)"
    #    Ama `isler` satırı `YINELENEN`i DIŞLIYORDU, dolayısıyla bir kalemi
    #    "yinelenen" diye kapatmak K4 ve K8 mandallarının İKİSİNİ birden
    #    düşürüyor ve bir RUPTUR gibi görünüyordu. Ölçüldü: tek bir
    #    `YINELENEN` hükmü bağlı sayıyı 608→607, kapı alanını 3593→3592
    #    yaptı. Hiçbir kaynak kopmamıştı — bir kalem KAPANMIŞTI.
    #
    #    ⇒ Mandallar TÜM iş kalemleri üzerinden sayılır (durum ne olursa
    #      olsun): `kapi` alanı kapanmakla SİLİNMEZ, yalnız ingest kolu
    #      koparsa silinir. `isler` denge/muafiyet ölçümlerinde AYNEN kalır —
    #      orada yinelenen bir kalemi saymak gerçekten yanlış olurdu.
    mandal_kumesi = [k for k in kayitlar if k["tur"] == "is"
                     and not k["id"].startswith(MOTOR_ONEKI)]
    bagli = sum(1 for k in mandal_kumesi if k.get("indeks"))
    oran_bag = bagli / max(1, len(olculen))
    # Muaf kalem indekse bağlıysa muafiyet YANLIŞ kuruldu — sessiz geçmez.
    kacak = [k["id"] for k in motor if k.get("indeks")]
    if kacak:
        hata.append(f"K4 MUAFİYET: {len(kacak)} `motor:` kalemi indekse BAĞLI "
                    f"→ {kacak[:3]}; muafiyet gereksiz ve payda yanlış daralıyor")
    # 🔴 MUAFİYET KENDİNİ SINAR — bir muafiyetin en tehlikeli hâli SESSİZCE
    # BÜYÜMESİDİR. İki kilit: (a) muaf kalemin kaynağı hüküm defteri OLMALI,
    # (b) muafiyet iş kaleminin %1'ini geçemez. Öneki "" yapan bir düzenleme
    # her kalemi affederdi ve cırcır anlamsızlaşırdı — o düzenleme artık
    # ikisine birden çarpar ([[feedback_muhur_kapsami_tiptir]]).
    yabanci = [k["id"] for k in motor if not (k.get("kaynak") or "").startswith(HUKUMLER.name)]
    if yabanci:
        hata.append(f"K4 MUAFİYET SIZDI: {len(yabanci)} muaf kalemin kaynağı "
                    f"{HUKUMLER.name} DEĞİL → {yabanci[:3]} "
                    "(önek genişletilmiş olabilir — muafiyet af değildir)")
    if len(motor) > max(5, len(isler) // 100):
        hata.append(f"K4 MUAFİYET ŞİŞTİ: {len(motor)} muaf kalem, "
                    f"{len(isler)} iş kaleminin %1'ini aşıyor — bu bir muafiyet "
                    "değil bir AF")
    oyun = sum(1 for k in isler
               if k.get("sinif") in {"gorsel", "dil", "doktrin", "ekonomi"})
    atolye = sum(1 for k in isler if k.get("sinif") in {"surec", "teknik"})
    oran_denge = oyun / max(1, oyun + atolye)

    taban = {}
    if CIRCIR.exists():
        taban = json.loads(CIRCIR.read_text(encoding="utf-8"))
    if a.mandalla:
        kapili_simdi = sum(1 for k in mandal_kumesi if (k.get("kapi") or "").strip())
        yeni = {"bagliSayi": max(taban.get("bagliSayi", 0), bagli),
                "bag": max(taban.get("bag", 0), round(oran_bag, 4)),
                "denge": max(taban.get("denge", 0), round(oran_denge, 4)),
                "satir": max(taban.get("satir", 0), len(kayitlar)),
                "kapili": max(taban.get("kapili", 0), kapili_simdi),
                "not": "MANDAL: yalnız yükselir. Düşürmek bir KUSURDUR, bir ayar değil."}
        CIRCIR.write_text(json.dumps(yeni, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"🔩 MANDAL → bağ {yeni['bag']:.4f} · denge {yeni['denge']:.4f} · "
              f"satır {yeni['satir']}")
        taban = yeni
    if taban:
        # 🔴 K4 KOPMAYI ÖLÇER, PAYDA BÜYÜMESİNİ DEĞİL (2026-09-08, indeks:0.3).
        #    Kuralın kendi cümlesi "bir kaynak indeksten KOPTU" diyor — yani
        #    bir RUPTUR dedektörü. Ama ölçtüğü şey ORANDI ve oran, indekse
        #    bağlanması BEKLENMEYEN kayıtlar eklendiğinde de düşer.
        #    Ölçüldü: `surec`+`doktrin` örneklemi (133 kayıt) girince bağlı
        #    sayı 608'de SABİT kaldı, payda 5671 → 5801 büyüdü ve oran
        #    0.1072 → 0.1048'e indi. Hiçbir kaynak kopmamıştı.
        #    ⇒ MANDAL artık MUTLAK SAYIDA. Gerçek kopma (bağlı sayının
        #      düşmesi) hâlâ kırmızı yanar; oran BASILIR ama tek başına
        #      hüküm vermez — "nüfus büyüdü" ile "kaynak koptu" aynı şekle
        #      sahip olamaz ([[feedback_vakum_basari]] tersinden).
        if bagli < taban.get("bagliSayi", 0):
            hata.append(f"K4 BAĞ CIRCIRI: indekse bağlı {bagli} < taban "
                        f"{taban['bagliSayi']} — bir kaynak indeksten KOPTU")
        elif oran_bag < taban.get("bag", 0) - 1e-9:
            print(f"   ⓘ bağ ORANI düştü ({oran_bag:.4f} < {taban.get('bag', 0):.4f}) ama "
                  f"bağlı SAYI korundu ({bagli} ≥ {taban.get('bagliSayi', 0)}) — "
                  "payda büyüdü, kaynak kopmadı.")
        if len(kayitlar) < taban.get("satir", 0):
            hata.append(f"K3 SATIR CIRCIRI: {len(kayitlar)} < taban {taban['satir']} — "
                        "defterden kayıt DÜŞMÜŞ ('kaybolmadan' ihlali)")
        if oran_denge < taban.get("denge", 0) - 0.02:
            hata.append(f"K5 DENGE: oyuncu-görünür oranı {oran_denge:.4f} < "
                        f"taban {taban['denge']:.4f} — atölyeye kayış")

    # ── K9 · MÜKERRER ALT-FAZ KİMLİĞİ ─────────────────────────────────────
    # 🔴 CANLI BULUNDU (2026-09-07): `3.13` ve `3.14` İKİŞER satırda yaşıyordu.
    # `3.14`ün biri "KANITLI·KOD İNMİŞ", öteki "ÖLÇÜLMEDİ" idi — yani tek bir
    # kimlik iki FARKLI gerçeği taşıyordu ve defter ikisinden birini seçmek
    # zorundaydı. Daha kötüsü: `defter-hukumleri.jsonl` kalemi KİMLİĞE göre
    # kapatır; birine yazılan hüküm ÖTEKİNİ DE kapatırdı ve ikinci kalem HİÇ
    # ÖLÇÜLMEDEN "YAPILDI" görünürdü. O gün hiçbir hüküm o kimliklere binmiyordu
    # (ölçüldü: 0) — tuzak KURULU ama patlamamıştı. Bu kapı onu kurulmaz yapar.
    # ⚠ Kimlikler ayrıştırıldı (3.16 · 3.17) ve TAŞINAN taraf KANITI OLMAYAN
    #   satırlardı: hiçbir kanıt bağı kopmadı.
    try:
        from indeks_kapisi import oku_indeks
        _f, _altfaz, _a, _b = oku_indeks(PLANS / "fazlar/00-INDEKS.md")
        _say = Counter(r["id"] for r in _altfaz)
        _mukerrer = sorted(k for k, v in _say.items() if v > 1)
        if len(_altfaz) < 300:          # VAKUM: indeks okunamadıysa kapı kör
            hata.append(f"K9 VAKUM: indeksten yalnız {len(_altfaz)} alt-faz "
                        "okundu (≥300 bekleniyordu) — kapı KÖR koştu")
        elif _mukerrer:
            hata.append(f"K9 MÜKERRER ID: {len(_mukerrer)} alt-faz kimliği İKİ "
                        f"satırda → {_mukerrer[:5]}; hüküm kimliğe bindiği için "
                        "biri ötekini SESSİZCE kapatır")
    except BaseException as e:            # ölçemiyorsak SUSMA — söyle
        # 🔴 `BaseException` ve sebebi ÖLÇÜLDÜ: `oku_indeks` dosya yoksa
        # `sys.exit(...)` çağırıyor, yani `SystemExit` fırlatıyor — ve
        # `SystemExit` `Exception`ın ALTINDA DEĞİL. `except Exception` onu
        # KAÇIRIR, süreç K9'da ÖLÜR ve ARDINDAN GELEN K7/K8 HİÇ KOŞMAZ.
        # Kapı düşünce sebep basılmalı ve SÜREÇ ÖLÜMÜ 'süit koştu' sayılmamalı
        # ([[feedback_kapi_kanit_imha]]). Artık yakalanır, ADIYLA yazılır ve
        # kalan kapılar koşmaya DEVAM eder.
        hata.append(f"K9 OKUNAMADI: indeks ayrıştırılamadı ({type(e).__name__}: "
                    f"{e}) — bu bir körlüktür, başarı değil")

    # ── K8 · KAPI ALANI CIRCIRI ───────────────────────────────────────────
    # 🔴 BU KAPI İKİ KEZ ISIRDIKTAN SONRA DOĞDU (aynı gün):
    #   · `piksel-plani` kolu `kapi`yi hiç almıyordu → süzgeç okuyacak veriyi
    #     defterde BULAMIYORDU.
    #   · `kapi-dogrulama` kolu `onerilenKapi` + `kanit` alanlarını atıyordu →
    #     468 kaydın kapı tarifi çöpe gidiyordu.
    # Ölçüm: alan bağlandığında yol adı taşıyan açık kalem 71 → 478 (%1.6 →
    # %11.1) ve hayalet-şüphelisi 60 → 460 çıktı. Yani bu alan düştüğünde
    # süzgeç ÖLMEZ, SESSİZCE KÖRLEŞİR — en pahalı arıza türü.
    # ⇒ Sayı yalnız YÜKSELEBİLİR; düşerse bir ingest kolu sessizce kopmuştur.
    # 🔴 ÖLÇÜT DÜZELTİLDİ (ilk hâl İLERLEMEYİ kusur sayıyordu).
    # Önce "AÇIK ve `kapi` taşıyan" sayılıyordu; iki kalem KAPANINCA sayı
    # 2729 → 2727 düştü ve kapı KIRMIZI yandı — oysa hiçbir ingest kolu
    # kopmamıştı, sadece İŞ BİTMİŞTİ. Bir mandal, koruduğu şeyi ölçmelidir:
    # burada korunan şey INGEST KAPSAMIDIR, açık kalem sayısı değil.
    # ⇒ Durum FARK ETMEKSİZİN `kapi` taşıyan iş kalemi sayılır. Kapanmak bir
    #   kaydın `kapi` alanını silmez; ingest kolu kopmak siler.
    kapili = sum(1 for k in mandal_kumesi if (k.get("kapi") or "").strip())
    if taban:
        kapili_taban = taban.get("kapili", 0)
        if kapili < kapili_taban:
            hata.append(
                f"K8 KAPI ALANI: `kapi` taşıyan iş kalemi {kapili} < taban "
                f"{kapili_taban} — bir ingest kolu alanı DÜŞÜRMÜŞ; hayalet "
                "süzgeci o kaynakta körleşir (ölü değil, KÖR)")

    # ── K7 · YETİM HÜKÜM (kaybolmuş karar) ────────────────────────────────
    # 🔴 Bu kapı BUGÜN doğdu ve ilk kurbanı BENİM hükmümdü: `surec:hayalet-suzgeci`
    # diye yazdım, defterde hiçbir şeye çarpmadı, `hukumleri_uygula` onu
    # `continue` ile attı ve yorumu "bayat hüküm … sessiz geçilir" diyordu.
    # Yani ölçüm yapılmış, gerekçe yazılmış, kalem AÇIK kalmıştı — ve bir
    # sonraki tur onu yeniden getirecekti. Motor kendi hayalet işini üretiyordu.
    # 🔴 İKİ ŞEMA (2026-12-02). Bu dosyada İKİ tür kayıt yaşıyor: KALEM KARARI
    # (`id: "indeks:7.21"` — bir kaleme çarpmak ZORUNDA) ve 2026-09-11'den beri
    # yazılan HÜKÜM GÜNLÜĞÜ (`tarih` + `indeks: "21.305"` + `hukum` — Reader
    # hükümlerinin KENDİ sıra numarası; bir kaleme bağlanmak için yazılmadı).
    # Kapı günlüğü de kalem kararı sanıyordu: 262 satırın hepsi `""` kimliğiyle
    # TEK bir "yetim" olarak sayıldı (ölçüm: `indeks:` önekiyle eşlense bile 260'ı
    # hiçbir kaleme çarpmaz — çünkü kalem değiller). Günlük ayrı sayılır; İKİ
    # şemaya da uymayan satır hâlâ YETİMDİR (bozuk kayıt sessiz geçmez).
    kimlikler = {k["id"] for k in kayitlar}
    yetim = []
    gunluk = 0
    if HUKUMLER.exists():
        for l in HUKUMLER.read_text(encoding="utf-8").splitlines():
            if not l.strip():
                continue
            d = json.loads(l)
            hid = d.get("id") or ""
            if not hid and d.get("tarih") and d.get("indeks") and d.get("hukum"):
                gunluk += 1
                continue
            if hid not in kimlikler:
                yetim.append(hid)
    if yetim:
        hata.append(f"K7 YETİM HÜKÜM: {len(set(yetim))} karar hiçbir kaleme "
                    f"çarpmıyor → {sorted(set(yetim))[:5]} "
                    "(yazım hatası mı, yoksa `motor:` öneki mi eksik?)")
    # VAKUM: hüküm dosyası hiç okunmadıysa K7 boş kümede "temiz" der.
    elif not HUKUMLER.exists():
        hata.append(f"K7 VAKUM: hüküm dosyası YOK ({HUKUMLER}) — bu kapı KÖR koştu")

    if hata:
        print(f"🔴 DEFTER KAPISI — {len(hata)} KUSUR")
        for h in hata:
            print(f"   · {h}")
        return 1

    n_h = sum(1 for l in HUKUMLER.read_text(encoding="utf-8").splitlines() if l.strip())
    print(f"✅ DEFTER KAPISI TEMİZ — {len(kayitlar)} kayıt · 12/12 kaynak · "
          # Sayı SABİT YAZILMAZ: sözlük büyüdüğünde metin sessizce yalan
          # söylerdi (bugün 7→8 oldu ve tam bunu yaptı).
          f"sözlük kapalı ({len(DURUMLAR)} durum) · {n_h} hüküm, YETİM 0 · günlük {gunluk}")
    print(f"   bağ {oran_bag:.3f} ({bagli}/{len(olculen)}) · "
          f"denge {oran_denge:.3f} (oyun {oyun} / atölye {atolye})")
    print(f"   muaf `{MOTOR_ONEKI}` kalemi: {len(motor)}  "
          "(motorun kendi işi — indekse bağlanamaz, payda DIŞI)")
    print(f"   `kapi` taşıyan iş kalemi: {kapili}"
          f"{' (taban ' + str(taban.get('kapili')) + ')' if taban.get('kapili') else ''}"
          "  ← hayalet süzgecinin GÖREBİLDİĞİ küme")
    return 0


if __name__ == "__main__":
    sys.exit(main())
