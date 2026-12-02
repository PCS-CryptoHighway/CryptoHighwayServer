#!/usr/bin/env python3
"""
erteleme_kapisi.py — "ERTELEME YOK" bir hatırlatma değil, bir MANDAL (TALEP-04)

═══ READER'IN DÂİMÎ TALEBİ ══════════════════════════════════════════════════
TALEP-04 (birebir): *"sakin bir daha bir şey erteleme. üretim hattında bir
sorun çıkarsa üretimi durdur önce sorunu bir şey üretip çözelim."*
`talepler.json`da sınıf DAIMI, ağırlık **1 (sessiz kayıp)**.

Dâimî bir talep tek seferlik işle kapanmaz; onu ÖLÇEN bir kapıyla kapanır.
Bugüne kadar ölçen yoktu ([[feedback_no_defer]] yalnız bir hafıza satırıydı).

═══ HAM SAYI YANILTIR — ÖNCE SINIFLANDIRILDI ═══════════════════════════════
Kaba tarama **24** isaret buldu. Sınıflandırınca:
  · 2 YANLIŞ POZİTİF — `app.ts` bir kural adını ANIYOR ("executePrompt TODO)"),
    `well-known.test.ts` ise bir değerin TODO OLMADIĞINI iddia ediyor.
  · 1 BAYAT — `push.service.ts` *"TODO: Implement real sendEach"* diyordu ama
    `admin.messaging().sendEach(...)` ZATEN yazılmıştı; yorum kalıntıydı.
    (Bu turda silindi: kodun yapmadığını söyleyen yorum bir yalandır.)
  · **21 GERÇEK ERTELEME** — 12'si *"TESTLER YAZILACAK"*, 4'ü *"dynamic query"*
    refactor'ü, 5'i tek tek iş.
"N tane" diyen kalemin N'i ÖNCE sınıflandırılır ([[feedback_ham_sayi_yaniltir]]).

═══ DEDEKTÖR NİYE BU DESEN ═════════════════════════════════════════════════
İşaret, bir YORUM AÇICISINDAN HEMEN SONRA gelmelidir (`// TODO`, `# FIXME`,
`* HACK`). Cümlenin ortasında geçen "TODO" bir erteleme değil bir ANMADIR ve
iki yanlış pozitifin ikisi de öyleydi. Varlık sorusu kördür; rol sorulur
([[feedback_varlik_sorgusu_kordur]]).

═══ MANDAL, YASAK DEĞİL ════════════════════════════════════════════════════
Var olan 21 kalemi silmek bir temizlik projesidir ve bu kapının işi değil.
Kapının işi: **sayı ARTAMAZ.** Düşürmek serbest ve teşvik edilir; düşünce
`--mandalla` ile taban çekilir (yalnız AŞAĞI). Yeni bir erteleme eklemek
kırmızı yakar — ve yakması gereken tam olarak budur.

MUTASYON KANITI:
  ME1 yeni bir `// TODO:` eklenir            → 🔴 (taban aşıldı)
  ME2 dedektör deseni bozulur                → 🔴 vakum
  ME3 taban dosyası silinir                  → 🔴 (mandalsız kapı ölçmez)
  ME4 taban elle YÜKSELTİLİR                 → 🔴 (mandal yalnız aşağı iner)
"""
import argparse
import re
import sys
from pathlib import Path
import functools

KOK = Path(__file__).resolve().parents[2]
TABAN = KOK / "tools/plan/erteleme_tabani.txt"
ATLA = {"node_modules", ".git", "build", "dist", "reports", "coverage",
        "migrations-arsiv", "DerivedData", "Pods"}
UZANTI = {".ts", ".tsx", ".py"}
# ⚠ İşaret YORUM AÇICISINDAN HEMEN SONRA gelmeli. Cümle ortasındaki "TODO"
# bir anmadır, bir erteleme değil — iki yanlış pozitif tam olarak oradaydı.
ISARET = re.compile(r"(?://|#|\*)\s*(TODO|FIXME|HACK|XXX)\b", re.I)


# 🔴 TEK MUAFİYET — VE KAPSAMI TAM OLARAK BİR DOSYA.
# Bu kapı avladığı işaretleri ADLANDIRMAK ZORUNDA (`// TODO`, `# FIXME`);
# kendi belgesini sayarsa taban 3 fazla çıkar ve her düzenlemede kayar.
# Muafiyet DOSYAYA verildi, DİZİNE değil: dizine genişletilen bir muafiyet
# kimsenin vermediği bir aftır ([[feedback_muhur_kapsami_tiptir]]).
KENDI = "tools/plan/erteleme_kapisi.py"


# 🔴 İÇ İÇE CHECKOUT BU AĞAÇ DEĞİLDİR (2026-12-02). `.claude/worktrees/<ad>` gibi
# kendi `.git` girişi olan bir alt dizin BAŞKA bir checkout'tur; taranırsa onun
# işaretleri İKİNCİ KEZ sayılır (ölçüm: ana klasörde 22 → 74, iki worktree yüzünden;
# worktree'nin içinden koşunca 22). Muafiyet TÜRE verilir (kendi `.git`i olan dizin),
# bir dizin ADINA değil — `.claude` diye bir af yoktur.
@functools.lru_cache(maxsize=None)
def _ic_ice_checkout(d: Path) -> bool:
    if d == KOK or KOK not in d.parents:
        return False
    return (d / ".git").exists() or _ic_ice_checkout(d.parent)


def say():
    bulgular = []
    for p in sorted(KOK.rglob("*")):
        if any(a in p.parts for a in ATLA):
            continue
        if _ic_ice_checkout(p.parent):
            continue
        if p.suffix not in UZANTI or not p.is_file():
            continue
        if str(p.relative_to(KOK)) == KENDI:
            continue
        try:
            t = p.read_text(encoding="utf-8", errors="replace")
        except Exception:
            continue
        for i, l in enumerate(t.split("\n"), 1):
            if ISARET.search(l):
                bulgular.append((str(p.relative_to(KOK)), i, l.strip()[:88]))
    return bulgular


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mandalla", action="store_true",
                    help="tabanı BUGÜNKÜ sayıya çeker — yalnız AŞAĞI iner")
    ap.add_argument("--liste", action="store_true")
    a = ap.parse_args()

    # 🔴 VAKUM — dedektör deseni bozulursa kapı HER ŞEYE temiz der (ME2).
    if not ISARET.pattern or "TODO" not in ISARET.pattern or "FIXME" not in ISARET.pattern:
        print("🔴 VAKUM: dedektör deseni bozulmuş — bu kapı ÖLÇMÜYOR")
        return 1

    bulgular = say()
    n = len(bulgular)

    if a.liste:
        for yol, satir, metin in bulgular:
            print(f"  {yol}:{satir}  {metin}")

    if a.mandalla:
        eski = int(TABAN.read_text(encoding="utf-8").split()[0]) if TABAN.exists() else n
        if n > eski:
            print(f"🔴 MANDAL YÜKSELTİLEMEZ: bugün {n}, taban {eski}. "
                  "Mandal yalnız AŞAĞI iner — erteleme eklemek bir ayar değil "
                  "bir KUSURDUR.")
            return 1
        TABAN.write_text(
            f"{n}\n"
            "# ERTELEME TABANI — TALEP-04. Bu sayı ARTAMAZ.\n"
            "# Düşürmek serbest ve teşvik edilir; düşünce `--mandalla` ile çekilir.\n"
            "# Ölçüm: yorum açıcısından HEMEN SONRA gelen TODO/FIXME/HACK/XXX.\n",
            encoding="utf-8")
        print(f"🔩 MANDAL → {eski} → {n}")
        return 0

    if not TABAN.exists():
        # 🔴 ME3: mandalsız kapı bir şey ÖLÇMEZ — "temiz" diyemez.
        print(f"🔴 TABAN YOK ({TABAN.name}) — kapı ölçemez. "
              "`--mandalla` ile taban kurulur.")
        return 1
    taban = int(TABAN.read_text(encoding="utf-8").split()[0])

    if n > taban:
        print(f"🔴 ERTELEME ARTTI — {n} > taban {taban}")
        print("   TALEP-04 (Reader): \"sakin bir daha bir şey erteleme. üretim")
        print("   hattında bir sorun çıkarsa üretimi durdur önce sorunu çözelim.\"")
        print("\n   Yeni işaretler (tabandan fazlası):")
        for yol, satir, metin in bulgular[taban:]:
            print(f"     {yol}:{satir}  {metin}")
        print("\n   ⇒ Ya erteleme kaldırılır ya iş BİTİRİLİR. Taban yükseltilemez.")
        return 1

    if n < taban:
        print(f"✅ erteleme {n} < taban {taban} — DÜŞTÜ. "
              f"`--mandalla` ile tabanı çek (yoksa kazanç kilitlenmez).")
        return 0

    print(f"✅ erteleme {n} = taban {taban} — artmadı")
    return 0


if __name__ == "__main__":
    sys.exit(main())
