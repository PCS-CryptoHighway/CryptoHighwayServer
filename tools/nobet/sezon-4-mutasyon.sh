#!/usr/bin/env bash
# SEZON 4 HAZIRLIĞI + BOŞ VAAT KAPISI — mutasyon koşumu (2026-12-03 · kol S-sezon).
#
# NİYE VAR: iki süit ilk koşuda yeşil yandı (20/20 · 10/10). İlk koşuda yeşil
# bir nöbet hiçbir şey kanıtlamaz; her kural BOZULUNCA en az bir testin
# KIRMIZI yandığı burada ölçülür. Derlenmeyen mutasyon kanıt DEĞİLDİR —
# `Tests: 0 total` görülürse hüküm "DERLENMEDİ" basılır.
#
# ONARIM (2026-12-03, şüpheci inceleme — `Doctrine/RAPOR-S-SEZON-…` §11): her
# kapatılan bulgu ≥2 mutasyonla: #1 N1–N3·N5–N7 (+N4 kontrol) · #2 B1–B2 · #3 S6b–S6c ·
# #4 S11–S12 · #5 V1–V4·W1–W2 · #6 L1–L2 · #7 E1–E3 · #8 Y1–Y3. K1/K4/C1 yeni koda taşındı.
#
# HEDEFLER (yalnız bu çalışma ağacı; her mutasyondan sonra KOŞULSUZ geri yükleme,
# sonda `git diff --quiet` ile doğrulama):
#   src/features/events/events.service.ts   (boş vaat süzgeci)
#   src/features/season/season.service.ts   (kesişim + açık sezon sorgusu)
#   scripts/seed-season-4.ts · scripts/open-season-4.ts
#
# TEST: ana deponun `scripts/test-izole.sh`i (yalnız localhost, kendi geçici
# DB'si) `--rootDir <bu ağaç>` ile. `.env*` KOPYALANMAZ, DATABASE_URL basılmaz.
#
# Kullanım:  bash tools/nobet/sezon-4-mutasyon.sh
#            YEDEK_DIZIN=/yol bash tools/nobet/sezon-4-mutasyon.sh   (yedekler oraya)
set -u

KOK="$(cd "$(dirname "$0")/../.." && pwd)"
ANA="$(cd "$(git -C "$KOK" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)"
KARNE="$KOK/tools/nobet/sezon-4-mutasyon-karnesi.txt"
YEDEK_DIZIN="${YEDEK_DIZIN:-$(mktemp -d)}"
mkdir -p "$YEDEK_DIZIN"

EVENTS="src/features/events/events.service.ts"
SEASON="src/features/season/season.service.ts"
SEED="scripts/seed-season-4.ts"
OPEN="scripts/open-season-4.ts"
HEDEFLER=("$EVENTS" "$SEASON" "$SEED" "$OPEN")
NOBETLER=("tests/faz4/hxp-bos-vaat-kapisi.test.ts" "tests/season/sezon-4-hazirlik.test.ts")

for h in "${HEDEFLER[@]}"; do
  mkdir -p "$YEDEK_DIZIN/$(dirname "$h")"
  cp "$KOK/$h" "$YEDEK_DIZIN/$h" || exit 1
done
geri_yukle() { for h in "${HEDEFLER[@]}"; do cp "$YEDEK_DIZIN/$h" "$KOK/$h"; done; }
trap geri_yukle EXIT

{
  echo "SEZON 4 + BOŞ VAAT KAPISI — MUTASYON KARNESİ · $(date '+%Y-%m-%d %H:%M')"
  echo "ağaç  : $KOK"
  echo "nöbet : ${NOBETLER[*]}  (izole DB: ana depo scripts/test-izole.sh --rootDir ağaç)"
  echo "─────────────────────────────────────────────────────────────────────"
} > "$KARNE"

# Birebir değiştir — eski metin dosyada TAM BİR kez geçmeli (yoksa kanıt değil).
degistir() {
  node -e '
    const fs = require("fs");
    const [f, e, y] = process.argv.slice(1);
    const s = fs.readFileSync(f, "utf8");
    const n = s.split(e).length - 1;
    if (n !== 1) { console.error("eslesme=" + n); process.exit(3); }
    fs.writeFileSync(f, s.replace(e, () => y));
  ' "$KOK/$1" "$2" "$3"
}

# 🔴 YARIM DERLEME DEDEKTÖRÜ (onarım S-sezon, 2026-12-03). İlk sürüm yalnız
# `Tests: 0 total`a bakıyordu. İki süitten BİRİ derlenmezse toplam 0 olmaz —
# öbür süit koşar, çıkış kodu kırmızıdır ve mutasyon "TUTTU" sayılırdı (onarım
# turunda V4 tam böyle geçti: "Test suite failed to run", 18/49). Artık üç şart:
# toplam 0 · çıktıda "Test suite failed to run" · toplam < M0 tabanı → DERLENMEDİ.
# Dedektörün kendisi D0 kontrolüyle ölçülür (bekle=DERLENMEZ).
TABAN_TOPLAM=""

kos() { # $1=ad $2=beklenen(YESIL|KIRMIZI|DERLENMEZ) $3=kural $4=dosya ; ESKI/YENI (+ isteğe bağlı ESKI2/YENI2)
  local ad="$1" bekle="$2" kural="$3" dosya="$4"
  if [ "$ad" != "M0" ]; then
    if ! degistir "$dosya" "$ESKI" "$YENI" 2>/dev/null \
      || { [ -n "${ESKI2:-}" ] && ! degistir "$dosya" "$ESKI2" "$YENI2" 2>/dev/null; }; then
      printf '%-5s %-40s bekle=%-7s sonuc=%-11s %s\n      kural   : %s\n' \
        "$ad" "($dosya)" "$bekle" "UYGULANMADI" "!!! ESLESMEDI — KANIT DEGIL !!!" "$kural" >> "$KARNE"
      geri_yukle; ESKI2=""; YENI2=""; return
    fi
  fi
  ESKI2=""; YENI2=""
  local ham kod cikti sayim toplam kirilan sonuc hukum
  ham=$(cd "$ANA" && bash scripts/test-izole.sh "${NOBETLER[@]}" --rootDir "$KOK" 2>&1)
  kod=$?
  cikti=$(printf '%s' "$ham" | sed -E 's/'$'\x1b''\[[0-9;]*m//g')
  sayim=$(echo "$cikti" | grep -oE '^Tests:.*' | head -1)
  toplam=$(printf '%s' "$sayim" | grep -oE '[0-9]+ total' | grep -oE '^[0-9]+')
  kirilan=$(echo "$cikti" | grep -E '^\s+● ' | grep -v '● Console' | sed -E 's/^[[:space:]]+● //' | sort -u | head -6 | tr '\n' '|')
  sonuc="YESIL"; [ $kod -ne 0 ] && sonuc="KIRMIZI"
  [ "$ad" = "M0" ] && TABAN_TOPLAM="${toplam:-0}"
  local derlenmedi=""
  if [ "${toplam:-0}" -eq 0 ]; then
    derlenmedi="hiç test koşmadı"
  elif echo "$cikti" | grep -q 'Test suite failed to run'; then
    derlenmedi="bir süit koşamadı"
  elif [ -n "$TABAN_TOPLAM" ] && [ "$toplam" -lt "$TABAN_TOPLAM" ]; then
    derlenmedi="eksik test $toplam/$TABAN_TOPLAM"
  fi
  if [ "$bekle" = "DERLENMEZ" ]; then
    if [ -n "$derlenmedi" ]; then hukum="TUTTU (dedektör gördü: $derlenmedi)"; else hukum="!!! KACIRDI — dedektör kör !!!"; fi
  elif [ -n "$derlenmedi" ]; then
    hukum="!!! DERLENMEDI ($derlenmedi) — KANIT DEGIL !!!"
  else
    hukum="TUTTU"; [ "$sonuc" != "$bekle" ] && hukum="!!! KACIRDI !!!"
  fi
  printf '%-5s %-40s bekle=%-7s sonuc=%-11s %s\n      kural   : %s\n      kirilan : %s\n' \
    "$ad" "${sayim:-<sayim yok>}" "$bekle" "$sonuc" "$hukum" "$kural" "${kirilan:-—}" >> "$KARNE"
  geri_yukle
}

ESKI=""; YENI=""
kos "M0" "YESIL" "mutasyonsuz taban: iki süit yeşil" "-"

# KONTROL (dedektör): yalnız açılış betiğini derlenmez kılan mutasyon — sezon-4 süiti
# koşamaz, boş vaat süiti koşar; eski karne bunu "TUTTU" sayardı.
ESKI='const tarih = (d: Date) => d.toISOString();'
YENI='const tarih = (d: Date): number => d.toISOString();'
kos "D0" "DERLENMEZ" "KONTROL (dedektör): bir süiti derlenmez kılan mutasyon yarım derleme olarak görülmeli — kanıt sayılmamalı" "$OPEN"

# ════ BOŞ VAAT KAPISI (events.service · season.service) ═══════════════════
ESKI='e => e.type !== HXP_CARPAN_ETKINLIK_TIPI || hxpEtkinligiDuyurulur(e, hxpBaglami, now),'
YENI='e => e.type !== HXP_CARPAN_ETKINLIK_TIPI || true,'
kos "K1" "KIRMIZI" "süzgeç sökülürse sezonsuz '2X HIGHWAY PASS XP' yine duyurulur" "$EVENTS"

ESKI='return sezonPencereleri.some(s => s.startsAt < etkinlik.endsAt && s.endsAt > etkinlik.startsAt);'
YENI='return sezonPencereleri.length > 0;'
kos "K2" "KIRMIZI" "pencere kesişimi sorulmazsa etkinlikten önce biten/sonra başlayan sezon vaat ettirir" "$SEASON"

ESKI=$'    where: { active: true },\n    select: { startsAt: true, endsAt: true },'
YENI=$'    where: {},\n    select: { startsAt: true, endsAt: true },'
kos "K3" "KIRMIZI" "karanlık (active:false) sezon sayılırsa açılış kararı verilmeden vaat edilir" "$SEASON"

ESKI='return flags.SEASON_ENABLED?.enabled === true ? hxpVaatBaglami(now) : HXP_VAAT_YOK;'
YENI='return hxpVaatBaglami(now);'
kos "K4" "KIRMIZI" "SEASON_ENABLED kapalı oyuncuya da vaat edilir (tickSeasonXp ona hiç yazmaz)" "$EVENTS"

ESKI='e => e.type !== HXP_CARPAN_ETKINLIK_TIPI || hxpEtkinligiDuyurulur(e, hxpBaglami, now),'
YENI='e => hxpEtkinligiDuyurulur(e, hxpBaglami, now) || e.type !== HXP_CARPAN_ETKINLIK_TIPI,'
kos "C1" "YESIL" "KONTROL: eşdeğer yeniden yazım (VEYA'nın sırası) yasayı kırmaz" "$EVENTS"

# ── ONARIM #1 (inceleme, orta): ŞİMDİ rafı kesişimle değil "ŞU AN HXP işliyor mu" ile ──
ESKI=$'    case \'ACTIVE\':\n      return baglam.suAnIsliyor && etkinlik.startsAt <= now && etkinlik.endsAt > now;\n'
YENI=''
kos "N1" "KIRMIZI" "ŞİMDİ rafı yine kesişime düşerse sezon '2X'in ortasında bitince LIVE NOW kalır (HXP 0)" "$SEASON"

ESKI='return { suAnIsliyor: aktif != null, pencereler };'
YENI='return { suAnIsliyor: pencereler.length > 0, pencereler };'
kos "N2" "KIRMIZI" "'şu an' sorusu getActiveSeason yerine 'açık sezon var mı'ya düşerse bitmiş/başlamamış sezon 2X yakar" "$SEASON"

ESKI='const kalanBaslangic = etkinlik.startsAt > now ? etkinlik.startsAt : now;'
YENI='const kalanBaslangic = etkinlik.startsAt;'
kos "N3" "KIRMIZI" "devri gecikmiş SCHEDULED '2X'te geçmişte kalan pencere vaat sayılır" "$SEASON"

ESKI='const kalanBaslangic = etkinlik.startsAt > now ? etkinlik.startsAt : now;'
YENI='const kalanBaslangic = now > etkinlik.startsAt ? now : etkinlik.startsAt;'
kos "N4" "YESIL" "KONTROL: max(başlangıç, şimdi)'nin eşdeğer yazımı yasayı kırmaz" "$SEASON"

ESKI=$'    default:\n      return hxpPenceresiyleKesisir(etkinlik, baglam.pencereler);'
YENI=$'    default:\n      return baglam.suAnIsliyor;'
kos "N5" "KIRMIZI" "GEÇMİŞ rafı 'şimdi'ye bakarsa gerçekten ödemiş geçmiş '2X' RECENT'ten silinir" "$SEASON"

ESKI='      return baglam.suAnIsliyor && etkinlik.startsAt <= now && etkinlik.endsAt > now;'
YENI='      return baglam.suAnIsliyor;'
kos "N6" "KIRMIZI" "süresi dolmuş ama hâlâ ACTIVE '2X' ŞİMDİ rafında kalır — uzlaştırıcı gecikmesinde 2× vaat, 1× ödeme" "$SEASON"

ESKI='      return baglam.suAnIsliyor && etkinlik.startsAt <= now && etkinlik.endsAt > now;'
YENI='      return baglam.suAnIsliyor && etkinlik.startsAt <= now && etkinlik.endsAt >= now;'
kos "N7" "KIRMIZI" "tam bitiş anında '2X' rafta kalır (isDoubleYieldActive endsAt > now der)" "$SEASON"

# ── ONARIM #2 (inceleme, düşük): kesişimin İKİ sınırı da çivili (yarı-açık pencere) ──
ESKI='return sezonPencereleri.some(s => s.startsAt < etkinlik.endsAt && s.endsAt > etkinlik.startsAt);'
YENI='return sezonPencereleri.some(s => s.startsAt < etkinlik.endsAt && s.endsAt >= etkinlik.startsAt);'
kos "B1" "KIRMIZI" "sezon TAM etkinlik başlarken biterse yine vaat edilir (bitiş anında sezon yok)" "$SEASON"

ESKI='return sezonPencereleri.some(s => s.startsAt < etkinlik.endsAt && s.endsAt > etkinlik.startsAt);'
YENI='return sezonPencereleri.some(s => s.startsAt <= etkinlik.endsAt && s.endsAt > etkinlik.startsAt);'
kos "B2" "KIRMIZI" "sezon TAM etkinlik biterken başlarsa yine vaat edilir (karşı sınır)" "$SEASON"

# ── ONARIM #7 (inceleme, düşük): takvimde gizli "2X" detay/katılımdan da verilmez ──
ESKI=$'  await gizliHxpEtkinliginiReddet(event, flags, now);\n\n  const entry = await prisma.userLiveEventEntry.findUnique({'
YENI=$'\n  const entry = await prisma.userLiveEventEntry.findUnique({'
kos "E1" "KIRMIZI" "detay kapısı sökülürse eski listeden basılan gizli '2X' detayı açılır" "$EVENTS"

ESKI=$'  await gizliHxpEtkinliginiReddet(event, flags, now);\n  if (event.status !== \'ACTIVE\')'
YENI=$'  if (event.status !== \'ACTIVE\')'
kos "E2" "KIRMIZI" "katılım kapısı sökülürse gizli '2X'e katılım satırı boşa yazılır" "$EVENTS"

ESKI='  if (event.type !== HXP_CARPAN_ETKINLIK_TIPI) return;'
YENI='  if (false) return;'
kos "E3" "KIRMIZI" "kapı tip ayırmazsa sezonsuz turnuva/kupa detayı ve katılımı da kapanır" "$EVENTS"

# ════ SEED-SEASON-4 ═══════════════════════════════════════════════════════
ESKI=$'  if (!s.uygula) {\n    yaz(\'KURU KOŞU bitti'
YENI=$'  if (false) {\n    yaz(\'KURU KOŞU bitti'
kos "S1a" "KIRMIZI" "kuru koşu PLAN'da durmazsa (READ ONLY işlem yazımı Postgres'te düşürür)" "$SEED"

ESKI=$'  if (!s.uygula) {\n    yaz(\'KURU KOŞU bitti'
YENI=$'  if (false) {\n    yaz(\'KURU KOŞU bitti'
ESKI2=$'        if (!s.uygula) await tx.$executeRawUnsafe(\'SET TRANSACTION READ ONLY\');'
YENI2=$'        // (mutasyon) salt-okur katman sökülü'
kos "S1b" "KIRMIZI" "iki katman birden sökülürse kuru koşu sezonu GERÇEKTEN yazar" "$SEED"

ESKI=$'        if (!s.uygula) await tx.$executeRawUnsafe(\'SET TRANSACTION READ ONLY\');'
YENI=$'        // (mutasyon) salt-okur katman sökülü'
kos "S1c" "YESIL" "KONTROL (iki katman): yalnız READ ONLY sökülürse PLAN dönüşü hâlâ yazmayı keser" "$SEED"

ESKI='  const startsAt = s.simdi;'
YENI='  const startsAt = kaynak.endsAt;'
kos "S2" "KIRMIZI" "S3 zincir kuralı geri gelirse S4 2026-11-17'de biter — doğmadan ölü sezon" "$SEED"

ESKI=$'  let premiumPackKey: string | null = null;\n  if (s.premiumPackKey) {'
YENI=$'  let premiumPackKey: string | null = SEZON_4_PREMIUM_ANAHTARI;\n  if (s.premiumPackKey) {'
kos "S3" "KIRMIZI" "koşulsuz premiumPackKey (S3 kalıbı) premium şeridi ölü buton olarak açar" "$SEED"

ESKI=$'    yaz(\'İkinci koşu: hiçbir şey yazılmadı (no-op). Pencere, kademeler ve bayrak olduğu gibi.\');\n    return \'ZATEN_VAR\';'
YENI=$'    await tx.seasonDefinition.update({ where: { code: mevcut.code }, data: { startsAt: s.simdi, endsAt: new Date(s.simdi.getTime() + SEZON_4_GUN * GUN_MS) } });\n    return \'ZATEN_VAR\';'
kos "S4" "KIRMIZI" "ikinci koşu pencereyi 'şimdi'ye kaydırırsa canlı sezonun süresi uzar/oynar" "$SEED"

ESKI='  if (eksikItem.length > 0) {'
YENI='  if (false) {'
kos "S5" "KIRMIZI" "katalogda olmayan item koduna ödül yazılır (claim'de sessizce hiçbir şey)" "$SEED"

ESKI='  if (acik.length > 0) {'
YENI='  if (false) {'
kos "S6" "KIRMIZI" "bitmemiş sezon varken S4 'şimdi' başlar — iki sezon aynı pencerede" "$SEED"

# ── ONARIM #3 (inceleme, düşük): "bitmemiş" = ileride başlayacak SCHEDULED sezon da ──
ESKI="    where: { status: { not: 'ENDED' }, endsAt: { gt: s.simdi } },"
YENI="    where: { status: 'ACTIVE', endsAt: { gt: s.simdi } },"
kos "S6b" "KIRMIZI" "yalnız ACTIVE sezon sayılırsa önceden seed'lenmiş SCHEDULED ardılla S4 aynı takvimde yarışır" "$SEED"

ESKI="    where: { status: { not: 'ENDED' }, endsAt: { gt: s.simdi } },"
YENI="    where: { status: { not: 'ENDED' }, endsAt: { gt: s.simdi }, startsAt: { lte: s.simdi } },"
kos "S6c" "KIRMIZI" "'bitmemiş' 'şu an pencerede'ye daralırsa ileride başlayacak sezon görünmez" "$SEED"

ESKI='  if (eksikKademe.length > 0 || yabanci.length > 0) {'
YENI='  if (false) {'
kos "S7" "KIRMIZI" "eksik kaynak merdivenden yarım sezon doğar" "$SEED"

ESKI=$'  if (!pack) return { satilabilir: false, detay: `PackDefinition \'${anahtar}\' YOK` };'
YENI=$'  if (!pack) return { satilabilir: true, detay: \'(mutasyon)\' };'
kos "S8" "KIRMIZI" "paketi olmayan premium anahtarı bağlanır (seed + sonradan bağlama)" "$SEED"

ESKI='  if (premiumPackKey !== null && premiumPackKey !== SEZON_4_PREMIUM_ANAHTARI) {'
YENI='  if (false) {'
kos "S9" "KIRMIZI" "başka sezonun premium anahtarı (season_3__premium_pass) kabul edilir" "$SEED"

# ── ONARIM #4 (inceleme, düşük): premium yalnız AÇIK sezona bağlanır ──
ESKI="  if (mevcut.status === 'ENDED' || mevcut.endsAt <= s.simdi) {"
YENI="  if (mevcut.endsAt <= s.simdi) {"
kos "S11" "KIRMIZI" "elle erken bitirilmiş (ENDED, penceresi açık) sezona premium bağlanır — arşivde kilitli şerit" "$SEED"

ESKI="  if (mevcut.status === 'ENDED' || mevcut.endsAt <= s.simdi) {"
YENI="  if (mevcut.status === 'ENDED') {"
kos "S12" "KIRMIZI" "devir tiki gecikince bitişi geçmiş (hâlâ ACTIVE) sezona premium bağlanır" "$SEED"

ESKI='    return { hata: `bilinmeyen argüman: ${a}` };'
YENI='    continue;'
kos "S10" "KIRMIZI" "yanlış yazılmış bayrak sessizce yutulur (ör. --uyguIa → fark ettirmeden kuru koşu)" "$SEED"

# ── ONARIM #6 (inceleme, düşük): etiket kaynaktan kopyalanmaz, Gold + eşyadan türetilir ──
ESKI='      label: kademeEtiketi(k.track, k.deltaGold, odulleri(k.itemsJson)),'
YENI='      label: k.label,'
kos "L1" "KIRMIZI" "etiket yine kopyalanırsa S3'ün bayat 28 etiketi S4'e taşınır (eşya veren kademe 'yalnız Gold' der)" "$SEED"

ESKI='  if (oduller.length === 0) return bas;'
YENI='  if (oduller.length >= 0) return bas;'
kos "L2" "KIRMIZI" "türetme eşyayı düşürürse kalıp S3 kalıbından sapar (tutarlı 72 etiket bozulur)" "$SEED"

# ════ OPEN-SEASON-4 ═══════════════════════════════════════════════════════
ESKI=$'      ad: \'premium\',\n      gecti: true,'
YENI=$'      ad: \'premium\',\n      gecti: false,'
kos "A1" "KIRMIZI" "S3'ün 'premium satılabilir ŞART' kuralı geri gelirse Free-only S4 hiç açılamaz" "$OPEN"

ESKI="    kontroller.push({ ad: 'premium satılabilir', gecti: zincir.satilabilir, detay: zincir.detay });"
YENI="    kontroller.push({ ad: 'premium satılabilir', gecti: true, detay: zincir.detay });"
kos "A2" "KIRMIZI" "anahtar varken zincir kırık sezon açılır — premium ölü buton" "$OPEN"

ESKI='    gecti: cakisan.length === 0,'
YENI='    gecti: true,'
kos "A3" "KIRMIZI" "penceresi kesişen ikinci açık sezonla açılır — ilerleme el değiştirir" "$OPEN"

ESKI=$'  if (!s.uygula) {\n    yaz(\'== ÖN KONTROL TEMİZ'
YENI=$'  if (false) {\n    yaz(\'== ÖN KONTROL TEMİZ'
kos "A4" "KIRMIZI" "ön kontrol HAZIR'da durmazsa (READ ONLY işlem yazımı düşürür)" "$OPEN"

# ── ONARIM #5 (inceleme, düşük): doğrulama getActiveSeason'dan; geciken açılış görünür ──
ESKI='  if (gorunen === SEZON_4_KODU) {'
YENI="  if (gorunen === SEZON_4_KODU || sezon.status === 'ACTIVE') {"
kos "V1" "KIRMIZI" "doğrulama status'e düşerse (/health gibi) açılış koşmadan 'OYUNCUYA GÖRÜNÜR' der" "$OPEN"

ESKI='  const sebep = !sezon.active'
YENI='  const sebep = false'
kos "V2" "KIRMIZI" "eksik kapı adı düşerse 'active=false (açılış koşmadı)' yerine yanlış sebep basılır" "$OPEN"

ESKI='  if (!sezon.active && karanliktaGecenMs > KARANLIK_UYARI_MS) {'
YENI='  if (!sezon.active && karanliktaGecenMs > Infinity) {'
kos "W1" "KIRMIZI" "geciken açılışın karanlıkta yediği gün sessiz kalır" "$OPEN"

ESKI='  if (!sezon.active && karanliktaGecenMs > KARANLIK_UYARI_MS) {'
YENI='  if (karanliktaGecenMs > KARANLIK_UYARI_MS) {'
kos "W2" "KIRMIZI" "açılmış (oyuncunun gördüğü) sezonda da 'karanlık' uyarısı basılır — gürültü sinyali boğar" "$OPEN"

ESKI=$'  const devirBekleniyor =\n    sezon.active && sezon.status === \'SCHEDULED\' && sezon.startsAt <= simdi && sezon.endsAt > simdi;'
YENI=$'  const devirBekleniyor =\n    sezon.active;'
kos "V3" "KIRMIZI" "bitmiş sezona da '≤1 dk sonra görünür' sözü verilir — tutulamayacak doğrulama" "$OPEN"

ESKI=$'    : sezon.endsAt <= simdi\n      ? `pencere bitti'
YENI=$'    : sezon.endsAt <= simdi && sezon.status === \'ACTIVE\'\n      ? `pencere bitti'
kos "V4" "KIRMIZI" "pencere kontrolü status'e bağlanırsa bitmiş (ENDED) sezon 'pencere bitti' yerine yanlış sebep alır" "$OPEN"

# ── ONARIM #8 (inceleme, düşük — yarısı): ALLOW_WRITE=1 tek başına kuru koşar ve SÖYLER ──
ESKI="  if (uygula || env.ALLOW_WRITE !== '1') return null;"
YENI="  if (uygula || env.ALLOW_WRITE !== '1' || env.ALLOW_WRITE === '1') return null;"
kos "Y1" "KIRMIZI" "uyarı kuralı susarsa S3 alışkanlığıyla koşan operatör kuru koşuyu yazım sanır" "$SEED"

ESKI='  if (seedUyarisi) console.log(`\n${seedUyarisi}`);'
YENI=''
kos "Y2" "KIRMIZI" "seed main() uyarıyı basmazsa kural var ama ekrana ulaşmaz" "$SEED"

ESKI='  if (acilisUyarisi) console.log(`\n${acilisUyarisi}`);'
YENI=''
kos "Y3" "KIRMIZI" "açılış main() uyarıyı basmazsa (ikiz betik) kural yarım kalır" "$OPEN"

geri_yukle
trap - EXIT
echo "─────────────────────────────────────────────────────────────────────" >> "$KARNE"
{
  # Yalnız SONUÇ satırları sayılır (`bekle=` taşıyanlar): kural metni bir hüküm
  # kelimesi içerirse (ör. D0'ınki) sayaç şişmesin.
  sonuclar=$(grep 'bekle=' "$KARNE")
  echo "TUTTU     : $(printf '%s\n' "$sonuclar" | grep -c 'TUTTU')"
  echo "KACIRDI   : $(printf '%s\n' "$sonuclar" | grep -c 'KACIRDI')"
  echo "ESLESMEDI : $(printf '%s\n' "$sonuclar" | grep -c 'ESLESMEDI')"
  echo "DERLENMEDI: $(printf '%s\n' "$sonuclar" | grep -c 'DERLENMEDI')"
  echo "SONUÇ SATIRI: $(printf '%s\n' "$sonuclar" | grep -c .)"
  if git -C "$KOK" diff --quiet -- "${HEDEFLER[@]}"; then
    echo "GERİ YÜKLEME: hedef dosyalar commit'le birebir (git diff boş)"
  else
    echo "GERİ YÜKLEME: !!! hedeflerde fark var — elle bak !!!"
  fi
} >> "$KARNE"
cat "$KARNE"
