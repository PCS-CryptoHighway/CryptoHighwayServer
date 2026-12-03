#!/usr/bin/env bash
#
# TEST KAPISI — prod'a giden yolun tek nöbeti.
#
# ═══ NEDEN VAR ═══════════════════════════════════════════════════════════════
# 2026-08-21'de ölçüldü: bu depoda **CI YOK · precommit kancası YOK · deploy.sh
# test KOŞMUYOR**. Yani 142 test süiti ve içindeki ~40 mutasyon-kanıtlı nöbet
# yalnız biri elle `npx jest` yazdığında koşuyordu. Kırmızı bir süitle prod'a
# deploy etmek TEK KOMUTLUK bir işti ve hiçbir şey uyarmazdı.
#
# Bu, bu oturumun kendi omurgasının ihlaliydi: *"iddiasını doğrulamayan kapı
# yoktur"* — ama kapıların KENDİSİ kapıda değildi.
#
# ═══ NEDEN "SIFIR KIRMIZI" DEĞİL ═════════════════════════════════════════════
# `tests/store/` süitleri belgeli, bilinçli bir borç (HTTP sözleşmesi asenkron
# emir defterine taşındı). Sıfır dayatmak ya bu kapıyı hiç kurdurmaz ya o
# testleri sildirir — ikisi de yanlış. Bunun yerine C8/C9 dil borcuyla AYNI
# desen: **CIRCIR**. Taban artamaz; düşerse aynı commit'te tabana işlenir.
#
# ═══ VAKUM KORUMASI — bu kapının İLK işi ════════════════════════════════════
# Bir test koşucusunun BAŞARISIZLIĞI başarısıyla aynı şekle sahip olabilir:
# jest hiç koşmazsa (DB yok, config kırık, yol yanlış) çıktı "0 kırmızı"dır ve
# kapı SEVİNEREK geçirir. Bu yüzden `enAzGecen` eşiği var: yeterince test
# GEÇMEDİYSE kapı, kırmızı olmasa bile DURDURUR.
#
# Kullanım:  bash scripts/test-gate.sh
#            ALLOW_RED=1 bash scripts/test-gate.sh   # bilinçli geçiş (BAĞIRIR)
set -euo pipefail
cd "$(dirname "$0")/.."

TABAN=tools/test-baseline.json

# ═══ KANIT KALICI YAZILIR (2026-09-05, 20.20) ═══
# Eskiden JSON `mktemp` + `trap rm` ile SİLİNİYOR, log `/tmp/test-gate.log`a
# yazılıp her koşuda EZİLİYORDU: 09-04'teki iki kırmızının sebebi (bir heap
# çöküşü başlığı, bir TRUNCATE hatası) bugün OKUNAMIYOR. Kapı kanıt imha edemez.
# Her koşu `reports/test-gate/<zaman>-<HEAD>/` (sürüm kontrolü dışı) altına
# jest.json · jest.log · hukum.txt · ortam.txt bırakır; `latest` bağı; son 10 tutulur.
if [ -n "${TEST_GATE_FAKE_JSON:-}" ]; then
  # selftest koşusu gerçek kanıt rafını kirletmez (son-10 budaması gerçek kanıtı silmesin)
  KANIT_DIR=$(mktemp -d -t chw-gate-fake-XXXXXX)
else
  KANIT_DIR="reports/test-gate/$(date -u +%Y-%m-%dT%H-%M-%SZ)-$(git rev-parse --short HEAD 2>/dev/null || echo nohead)"
  mkdir -p "$KANIT_DIR"
  ln -sfn "$(basename "$KANIT_DIR")" reports/test-gate/latest
  ls -dt reports/test-gate/2* 2>/dev/null | tail -n +11 | xargs rm -rf 2>/dev/null || true
fi
CIKTI="$KANIT_DIR/jest.json"

echo "== TEST KAPISI =="
echo "   kanıt: $KANIT_DIR/ (jest.json · jest.log · hukum.txt · ortam.txt)"
if [ ! -f "$TABAN" ]; then
  echo "!! $TABAN YOK — kapı tabansız çalışamaz."
  exit 1
fi

# ═══ ORTAM KONTROLÜ — kirli ortamda alınan ölçüm, ölçüm değildir ═══
#
# 🔴 BU KAPI İLK GERÇEK KULLANIMINDA YANLIŞ ALARM VERDİ (2026-08-21) ve sebep
# ölçüldü: arka planda 5 eşzamanlı `jest` süreci koşuyordu (paralel ajanlar).
# Hepsi AYNI test veritabanını paylaşıyor ve `test:prepare` onu `migrate reset`
# ile sıfırlıyor → benim koşum ortasında zemin kaydı. Sonuç: **153 kırmızı, 15
# süit** — oysa tek başına koşturulunca hepsi YEŞİL.
#
# Bu ayrım kapının hayatta kalması için şart: "REGRESYON VAR" ile "ÖLÇÜM
# GÜVENİLMEZ" aynı şey değildir. Yanlış alarm veren bir kapıya kimse güvenmez;
# birkaç turda `ALLOW_RED=1` bir alışkanlığa döner ve kapı fiilen ölür.
# ⚠ `|| echo 0` BİLEREK: `pgrep` HİÇBİR süreç bulamayınca exit 1 döner ve
# `set -o pipefail` + `set -e` birleşimi script'i SESSİZCE öldürür. Yani kapı
# tam da ORTAM TEMİZKEN ölüyordu: hiçbir şey basmadan exit 1. Kirli ortamda
# sınamıştım (orada pgrep bir şey buluyor ve 0 dönüyor), temizde sınamamıştım —
# kapının kendi mutasyon turundaki boşluk buydu.
#
# ⚠ İKİNCİ TUZAK, AYNI SATIRDA: ilk düzeltme `grep -vc ... || echo 0` idi ve
# `grep -c` eşleşme bulamayınca HEM `0` basıp HEM exit 1 döndüğü için çıktı
# `"0\n0"` oluyordu → `[: integer expression expected`. Sayı üreten bir satır,
# iki sayı üretiyordu. Doğrusu: hatayı KAYNAĞINDA yut, sonra say.
# 2026-12-03: İZOLE koşular sayılmaz. `scripts/test-izole.sh` her sürece ayrı veritabanı verir (chw-test-izole-<pid>) ve
# ortak Prisma istemcisini yeniden yazmaz (--skip-generate); bu kapının koruduğu `chw-test-tmp`ye dokunmazlar. Ata
# zincirinde test-izole.sh OLMAYAN her jest eskisi gibi kapıyı kapatır.
izole_mi() {
  local p=$1 i
  for i in 1 2 3 4 5 6 7 8; do
    case "$(ps -o command= -p "$p" 2>/dev/null)" in *test-izole.sh*) return 0 ;; esac
    p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')
    case "$p" in ''|0|1) return 1 ;; esac
  done
  return 1
}
BASKA=0
for pid in $(pgrep -f "jest/bin/jest.js" 2>/dev/null || true); do
  izole_mi "$pid" || BASKA=$((BASKA + 1))
done
if [ "${BASKA:-0}" -gt 0 ]; then
  echo "!! ORTAM PAYLAŞIMLI — $BASKA adet jest süreci ZATEN koşuyor."
  echo "!! Hepsi aynı test DB'sini kullanır ve \`test:prepare\` onu SIFIRLAR;"
  echo "!! bu koşunun sonucu bir REGRESYON değil, bir YARIŞ ölçer."
  echo "!! Onlar bitince tekrar dene:  pgrep -fl jest/bin/jest.js"
  echo ""
  echo "   (ortam paylaşımını bilerek görmezden gelmek için: ALLOW_DIRTY_ENV=1)"
  if [ "${ALLOW_DIRTY_ENV:-}" != "1" ]; then exit 1; fi
  echo "⚠ ALLOW_DIRTY_ENV=1 — kirli ortamda ölçülüyor, sonuç GÜVENİLMEZ."
fi

# ═══ YETİM İŞLEM KONTROLÜ (2026-09-09, "olu-buton-7") ═══
# Yukarıdaki kontrol CANLI kardeşleri sayar; bu, ÖLMÜŞ olanların ARDINDA
# bıraktığını sayar. Ölçülen kusur: öldürülen bir jest kancasının Prisma işlemi
# iptal EDİLMİYOR, `idle in transaction` hâlinde ACCESS EXCLUSIVE kilitlerini
# tutmaya devam ediyor (canlı yakalandı: xact_age 41 sn) ve o kilit SONRAKİ
# koşumun `beforeEach`ini deviriyordu. Yani `pgrep jest` = 0 iken bile ortam
# KİRLİ olabilir — ve tam o hâlde alınan "kırmızı" bir regresyon sanılıyordu.
# Kaynak artık kesildi (`tests/utils/databaseReset.ts` → Y3), ama bu kapı ESKİ
# bir süreçten kalan yetimi de görmeli: kapı sebebi SÖYLEMELİ, sessizce düşmemeli.
YETIM=$( psql "${TEST_DB_URL:-postgresql://localhost:5432/chw-test-tmp}" -At -c \
  "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND state='idle in transaction' AND now()-state_change > interval '5 seconds'" \
  2>/dev/null || echo 0 )
if [ "${YETIM:-0}" -gt 0 ]; then
  echo "!! YETİM İŞLEM — $YETIM adet 'idle in transaction' oturum 5 sn'den uzun süredir açık."
  echo "!! Bunlar kilit tutar ve bu koşunun sıfırlamalarını düşürür; ölçeceğin şey"
  echo "!! bir REGRESYON değil, ölmüş bir sürecin ARTIĞI olur. Kim olduklarını gör:"
  echo "!!   psql \"\$DATABASE_URL\" -c \"SELECT pid,state,now()-xact_start,left(query,60) FROM pg_stat_activity WHERE state='idle in transaction'\""
  echo "   (bilerek yetimli ortamda ölçmek için: ALLOW_DIRTY_ENV=1)"
  if [ "${ALLOW_DIRTY_ENV:-}" != "1" ]; then exit 1; fi
  echo "⚠ ALLOW_DIRTY_ENV=1 — yetim işlem varken ölçülüyor, sonuç GÜVENİLMEZ."
fi

# ═══ YÜK KONTROLÜ (2026-09-05, 20.20) ═══
# 2026-09-04'te deploy iki kez bu kapıya takıldı ve ikisi de MAKİNE YÜK
# ALTINDAYKEN oldu (eş zamanlı xcodebuild + simülatör probe): bir kez jest
# süreci "Abort trap: 6" ile öldü, bir kez bir süit beforeAll'da (DB sıfırlama)
# çöktü. Tek başına koşunca 3/3 yeşildi. Yük, kirli ortam gibi bir ÖLÇÜM
# KİRLETİCİSİDİR: "regresyon" ile "makine boğuldu" aynı şey değildir.
# `pgrep -x xcodebuild` (tam ad) + `simctl launch` (geçici): boşta duran
# CoreSimulator/Simulator.app süreçleri (bugün 290 tane) SAYILMAZ — onlar yük değil.
YUK=$( { pgrep -x xcodebuild 2>/dev/null; pgrep -f "simctl launch" 2>/dev/null; true; } | wc -l | tr -d ' ')
{
  echo "başlangıç: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "HEAD: $(git rev-parse --short HEAD 2>/dev/null || echo -)"
  echo "node: $(node -v)"
  echo "yük (loadavg / çekirdek): $(sysctl -n vm.loadavg 2>/dev/null) / $(sysctl -n hw.ncpu 2>/dev/null)"
  echo "xcodebuild+simctl süreçleri: $YUK"
  echo "jest süreçleri (bu koşu hariç): $BASKA"
} > "$KANIT_DIR/ortam.txt"
if [ "${YUK:-0}" -gt 0 ]; then
  echo "!! MAKİNE YÜK ALTINDA — $YUK adet xcodebuild/simctl süreci koşuyor."
  echo "!! Bu koşuda alınan kırmızı bir REGRESYON değil, bir BOĞULMA ölçebilir"
  echo "!! (09-04: v8 çöküşü · beforeAll'da DB sıfırlama düştü). Onlar bitince tekrar dene."
  echo "   (bilerek yük altında ölçmek için: ALLOW_LOAD=1)"
  if [ "${ALLOW_LOAD:-}" != "1" ]; then exit 1; fi
  echo "⚠ ALLOW_LOAD=1 — yük altında ölçülüyor, sonuç GÜVENİLMEZ."
fi

# ═══ KOŞU — `test:full` ile aynı, iki farkla (lens 3, 2026-09-05) ═══
# (1) `--reporters=default`: jest.config'teki jest-html-reporters kapı koşusunda
#     KAPALI. 09-04 17:53 çöküşü (~/Library/Logs/DiagnosticReports/node-…ips)
#     `V8::FatalProcessOutOfMemory ← ReadFileUtf8` = html raporlayıcının 57,7 MB
#     result.js'i (iki-baytlık düzleştirme ≥115 MB) — 3137 testin HEPSİ koşmuştu,
#     süreç RAPORDA öldü; kapı "hiç koşmamış olabilir" dedi. Aynı imza 08-31'de üç kez.
# (2) heap 4096 → 8192 (128 GB Mac; tavan zaten sınırdaydı).
# (3) `--logHeapUsage`: süit başına heap satırı jest.log'a düşer — "bir kez koşan
#     ölçüm ölçüm değildir": her kapı koşusu kendi bellek eğrisini kanıta bırakır
#     (`grep -oE '[0-9]+ MB heap size' jest.log`); eğri tavana yaklaşınca cırcır eklenir.
# Jest'in kendi çıkış kodu karar DEĞİLDİR (belgeli kırmızılar yüzünden daima 1);
# ama SİNYAL ölümü (≥128) ayrı yakalanır — o bir test sonucu değil süreç ölümüdür.
# 🔴 HEAP TAVANI TEK YERDE (2026-09-17 · hüküm 21.287).
# 2026-09-17 yayını burada düştü: 272 süit PASS geçti, heap 5815→6026 MB
# tırmandı, süreç 8192 tavanına yaklaşırken SEGFAULT (exit 139). Testler
# kırmızı değildi; süreç öldü. Makine 128 GB (ölçüldü, %94 boş) — tavan
# gereksiz dardı.
# ⚠ Tavan ESKİDEN İKİ YERDE yazılıydı (jest bayrağı + rapor metni "/ 8192").
#   Birini değiştirip ötekini unutmak kapının YALAN raporlaması demekti.
#   Artık tek değişken; rapor onu OKUR, iddia ETMEZ.
# ⚠ BU BİR ERTELEMEDİR: `--runInBand` paylaşılan test DB'si yüzünden bilerek
#   seçili ve bellek süit başına birikiyor. Süit sayısı artınca bu tavan da
#   dolar. Kök çözüm: sızıntıyı bulmak ya da süiti parçalara bölmek (shard).
HEAP_TAVAN="${TEST_GATE_HEAP_MB:-12288}"
JEST_EXIT=0
if [ -n "${TEST_GATE_FAKE_JSON:-}" ]; then
  # SELFTEST KANCASI (scripts/test-gate-selftest.sh): jest koşmaz, verilen JSON hükme
  # girer — kapının SARMALAYICISI (exit kodu, kanıt dizini) uçtan uca sınanır.
  # 2026-09-05'te bu sarmalayıcı `|| true` + PIPESTATUS tuzağıyla KIRMIZI hükme
  # exit 0 verdi; hüküm doğruydu, kapı yine de açıktı. Sarmalayıcı da kapıdır.
  echo "⚠ SAHTE JSON (selftest): $TEST_GATE_FAKE_JSON"
  cp -f "$TEST_GATE_FAKE_JSON" "$CIKTI"
  echo "sahte jest (selftest)" > "$KANIT_DIR/jest.log"
  JEST_EXIT=1
else
FORCE_COLOR=0 npx dotenv -e .env.test -- node --max-old-space-size="$HEAP_TAVAN" ./node_modules/jest/bin/jest.js \
  --runInBand --verbose=false --reporters=default --logHeapUsage --json --outputFile="$CIKTI" \
  > "$KANIT_DIR/jest.log" 2>&1 || JEST_EXIT=$?
fi
TABAN="${TEST_GATE_TABAN:-$TABAN}"
# ⚠ `grep` eşleşme bulamayınca exit 1 döner; `set -e` altında BU ATAMA scripti
# hükümden ÖNCE öldürüyordu (selftest 2026-09-05: sahte logda yakalandı — kırmızı
# vaka "doğru" exit 1 verdi ama yanlış sebeple: vakum). Hata KAYNAĞINDA yutulur.
HEAP_MAX=$( { grep -a -oE '[0-9]+ MB heap size' "$KANIT_DIR/jest.log" || true; } | awk '{ if ($1+0 > m) m = $1+0 } END { print m+0 }')
echo "heap tepe (MB): $HEAP_MAX / $HEAP_TAVAN" >> "$KANIT_DIR/ortam.txt"
echo "   heap tepe: ${HEAP_MAX} MB / ${HEAP_TAVAN} (süit başına eğri jest.log'da)"
cp -f "$KANIT_DIR/jest.log" /tmp/test-gate.log 2>/dev/null || true
echo "jest exit: $JEST_EXIT" >> "$KANIT_DIR/ortam.txt"
echo "bitiş: $(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$KANIT_DIR/ortam.txt"

if grep -a -q -E "Abort trap|FATAL ERROR|Reached heap limit|Segmentation fault|Bus error|Killed: 9" "$KANIT_DIR/jest.log" || [ "$JEST_EXIT" -ge 128 ]; then
  echo "!! JEST SÜRECİ ÖLDÜ (sinyal; exit $JEST_EXIT) — bu bir test sonucu DEĞİL, süreç ölümüdür. Başlık:"
  grep -a -n -m6 -E "Abort trap|FATAL ERROR|Reached heap limit|Segmentation fault|Bus error|Killed: 9|Last few GCs|JavaScript heap" "$KANIT_DIR/jest.log" | cut -c1-200
  if grep -a -q -E "^(Test Suites|Tests):" "$KANIT_DIR/jest.log"; then
    echo "   ⚠ jest özet satırı VAR → testler koşmuş, süreç TEST SONRASI (raporlayıcı/çıkış) öldü:"
    grep -a -E "^(Test Suites|Tests):" "$KANIT_DIR/jest.log"
  fi
  # 🔴 ÇÖKME RAPORU BİR YARIŞTIR (2026-09-17 · hüküm 21.292).
  #   macOS `.ips` dosyasını çökmeden SANİYELER SONRA yazar. Eski hâl hemen
  #   bakıyordu ve o gün rapor ÜRETİLDİĞİ HÂLDE (üç dosya, 23:30:38-39)
  #   kopyalanmadı — kanıt elde vardı ve kaybedildi.
  #   ⚠ DAHA TEHLİKELİSİ: rapor henüz yokken `ls -t` BAŞKA BİR GÜNÜN raporunu
  #   döndürür ve onu bu koşumun kanıtı diye kaydederdik. Yanlış kanıt,
  #   kanıtsızlıktan kötüdür: sonraki okuyucu onu bu çökmeye ait sanar.
  #   Bu yüzden hem BEKLENİR hem TAZELİK sınanır (`jest.log`dan yeni mi —
  #   jest.log'un son yazımı ≈ çökme anıdır). Bulunamazsa SESSİZ geçilmez.
  IPS=""
  for _bekle in 1 2 3 4 5 6; do
    _aday=$(ls -t "$HOME"/Library/Logs/DiagnosticReports/node-*.ips 2>/dev/null | head -1)
    if [ -n "$_aday" ] && [ "$_aday" -nt "$KANIT_DIR/jest.log" ]; then IPS="$_aday"; break; fi
    sleep 2
  done
  if [ -n "$IPS" ]; then
    cp -f "$IPS" "$KANIT_DIR/" 2>/dev/null && echo "   çökme raporu kopyalandı: $KANIT_DIR/$(basename "$IPS")"
  else
    echo "   ⚠ ÇÖKME RAPORU BULUNAMADI (12 sn beklendi, jest.log'dan yeni bir .ips yok)."
    echo "     Sistem yazmamış olabilir; ESKİ bir rapor BİLEREK kopyalanmadı."
  fi
  echo "   tam log: $KANIT_DIR/jest.log"
  exit 1
fi

if [ ! -s "$CIKTI" ]; then
  echo "!! JEST JSON ÜRETMEDİ — süit hiç koşmamış olabilir. Son 25 satır:"
  tail -25 "$KANIT_DIR/jest.log"
  echo "   tam log: $KANIT_DIR/jest.log"
  exit 1
fi

# ⚠ `set -e` TUZAĞI — bu satır BİLEREK `|| DURUM=$?` ile yazıldı ve bir
# mutasyon turunda kanıtlandı: düz `node ... <<NODE` yazıldığında node exit 1
# verince `set -e` script'i ANINDA öldürüyor, aşağıdaki `DURUM=$?` satırına
# HİÇ GELİNMİYOR → `ALLOW_RED=1` kaçış kapısı sessizce ÖLÜ oluyordu (yazılmış
# ama çalışmayan kod: bu oturumun kovaladığı sınıfın ta kendisi).
# Hüküm AYRI DOSYADA (scripts/test-gate-judge.js) — sınanabilir olsun diye
# (scripts/test-gate-selftest.sh, 8 vaka) ve SEBEP bassın diye: tabanda olmayan
# her kırmızı süitin süit-seviyesi mesajı + ilk düşen iddianın hata başı kapının
# çıktısına girer; "süit başında çöktü" ile "iddia düştü" ayrılır.
# ⚠ ÜÇÜNCÜ TUZAK, AYNI SINIF (2026-09-05, selftest yakaladı): `node judge | tee || true;
# DURUM=${PIPESTATUS[0]}` KIRMIZI hükümde 0 verdi — `|| true` koşunca PIPESTATUS
# `true`nun oldu. Hüküm doğruydu, kapı yine de açıktı. `if` gövdesi `set -e`den
# muaftır ve çıkış kodunu kaybetmez; çıktı dosyaya, sonra ekrana.
DURUM=0
if node scripts/test-gate-judge.js "$CIKTI" "$TABAN" > "$KANIT_DIR/hukum.txt" 2>&1; then
  DURUM=0
else
  DURUM=$?
fi
cat "$KANIT_DIR/hukum.txt"

if [ "$DURUM" -ne 0 ]; then
  if [ "${ALLOW_RED:-}" = "1" ]; then
    echo ""
    echo "⚠⚠⚠ ALLOW_RED=1 — KAPI BİLEREK GEÇİLDİ. Bu bir karardır ve kayda geçer."
    echo "⚠⚠⚠ Deploy sonrası tabanı düzeltmek ya da regresyonu kapatmak ZORUNLU."
    exit 0
  fi
  echo ""
  echo "   (bilinçli geçiş gerekiyorsa: ALLOW_RED=1 bash scripts/deploy.sh)"
  exit 1
fi
