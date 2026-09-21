#!/usr/bin/env bash
#
# KANONİK PROD DEPLOY — İKİ PARÇA:
#
#   MAC'TE (build makinesi):   bash scripts/deploy.sh          # build + rsync + sunucu adımları
#   SUNUCUDA (yalnız aktivasyon): bash scripts/deploy.sh --server
#
# 2026-08-09 OLAYI — SUNUCUDA BUILD DEVRİ İKİNCİ KEZ VE SON KEZ KAPANDI:
# Bu script'in ilk sürümü (2026-08-08) `npm run build`i sunucuya geri koydu;
# oysa memory kuralı (2026-07-25 prod-down olayı) "sunucuda ASLA tsc" diyordu.
# Sonuç: SSH koptu → yetim tsc + yeniden başlatılan build = 911MB makinede
# İKİ tsc (6GB heap ister) → OOM sarmalı → ~2 saat ağ-seviyesi kilit, oyun
# offline. Bu sınıfın ÜÇÜNCÜ tekrarıydı (2026-07-20, 2026-07-25, 2026-08-09).
#
# YAPISAL KURAL: dist saf JS'tir, platform bağımsızdır — build DAİMA Mac'te,
# sunucuya yalnız rsync ile gider. Sunucu tarafı yalnız: pull + prisma
# generate (hafif) + migrate + dist takası + pm2 + health.
#
# Korunan eski kurallar (2026-08-08 kırığından):
#  1. Deploy çıktısı dışarıdan pipe'lanmaz; script kendi özetini basar.
#  2. `npx prisma generate` her deploy'da koşulsuz koşar.
#  3. Eski dist, yeni dist DOĞRULANANA kadar yaşar (takas deseni, rm önce değil).
#  - `git add -A` yasak (bu script git'e yazmaz, yalnız çeker).
#
# ═════════════════════════════════════════════════════════════════════════════
# KURTARILAN BİLGİ — `scripts/deploy-prod.sh`ten devralındı (2026-08-22)
#
# O dosya İKİNCİ bir deploy yoluydu ve komutlarını uzak kabuğa STRING olarak
# gönderiyordu (`ssh_run "… npm run build …"`). Bu kanonik script'in en pahalı
# dersini HİÇ öğrenmemişti: sunucuda build. Yol mühürlendi, ama başlığındaki
# beş tuzak GERÇEKTEN yaşanmış bilgiydi ve kaybolamazdı — buraya taşındı.
# Tam gövde git'te durur: blob 6e6b4cd (commit 2575b51).
#
#  T1. `npx prisma generate` ATLANIRSA client yeni kolonu bilmez → çalışma
#      zamanında "column does not exist". MIGRATION TEK BAŞINA YETMEZ; ikisi
#      ayrı adımdır. (Bu yüzden S2 koşulsuzdur ve S3'ten ÖNCE gelir.)
#  T2. Sunucuda ÇIPLAK `tsc` belleği tüketip derlemeyi öldürür. `npm run build`
#      heap'i 6144MB'a ayarlar — ve o heap 911MB'lık üretim makinesine SIĞMAZ.
#      Bu yüzden build DAİMA Mac'te (adım 2/6), sunucuya yalnız rsync gider.
#  T3. `dist/` silinmeden yeniden derlenirse SİLİNMİŞ dosyaların derlenmiş hâli
#      ortada kalır ve eski kod çalışmaya devam eder. Burada iki yerde birden
#      kapalı: Mac'te `rm -rf dist`, aktarımda `rsync --delete`.
#  T4. devDependencies kurulu değilse derleme SESSİZCE patlar — `typescript`
#      devDeps'tedir. `npm ci --omit=dev` ile deploy EDİLEMEZ.
#  T5. Çalışma ağacı kirliyse `git pull` çakışır ve deploy yarıda kalır. Aynı
#      sınıf 2026-08-16'da üretimde yaşandı (bkz. S1 başlığı: izlenmeyen bir
#      kopya pull'u ABORT etti, script "Updating…" bastı, deploy yarım kaldı).
#
# ÖN KOŞUL — bu script çalışmadan ÖNCE, ikisi de SALT-OKUNUR:
#   npx tsx scripts/audit-underwater-positions.ts       (kaç pozisyon likide olur?)
#   npx tsx scripts/audit-harvested-open-positions.ts   (kaç fazla ödeme var?)
# Deploy'un canlı etkisini RAKAMLA verirler. Sayıları görmeden deploy kararı
# verilmez.
# ═════════════════════════════════════════════════════════════════════════════
#
set -euo pipefail

SERVER=ubuntu@api.cryptohighway.app
PEM="$HOME/.ssh/cryptohighway-server.pem"
REMOTE_DIR=/home/ubuntu/CryptoHighwayServer

# ═══ HÜKÜM KİTAPLIĞI — TEK KAYNAK, SINANABİLİR ═══════════════════════════════
# ⚠ 2026-08-22'de YUKARI TAŞINDI (eskiden yalnız S6'da source ediliyordu).
# Sebep: artık MAC parçasındaki artefakt kapısı (2/6) ve SUNUCU parçasındaki
# takas kapısı (S4) da bu kitaplıktaki `deploy_artefakt_dogrula`ya muhtaç.
# Fonksiyonlar burada durur çünkü `deploy.sh` içinde inline yazılsalardı
# SINANAMAZLARDI — bu dosyanın kendi kurucu dersi (bkz. lib başlığı).
# ⚠ Dosya yoksa sessizce devam etmek en kötüsü olurdu: kapılar HİÇ koşmamış
# olur ve deploy yine de "OK" basar. Açıkça dur.
HUKUM_DOSYA="$(dirname "$0")/lib/health-verdict.sh"
hukum_yukle() {
  if [ ! -f "$HUKUM_DOSYA" ]; then
    echo "!! health-verdict.sh YOK ($HUKUM_DOSYA) — artefakt/sağlık hükümleri OKUNAMAZ."
    echo "!! Sunucuda eski sürüm olabilir; git pull'un geçtiğini doğrula."
    exit 1
  fi
  # shellcheck source=lib/health-verdict.sh
  . "$HUKUM_DOSYA"
}
hukum_yukle

if [ "${1:-}" != "--server" ]; then
  # ---------- MAC PARÇASI ----------
  cd "$(dirname "$0")/.."

  echo "== 1/6 push kontrolü =="
  if [ -n "$(git status --porcelain -- src prisma package.json)" ]; then
    echo "!! Commit'lenmemiş src/prisma değişikliği var — önce commit+push."
    exit 1
  fi
  # ⚠ 2026-08-30'da ÖLÇÜLDÜ: bu satır `git push origin main` idi ve YEREL `main`
  # dalını itiyordu. Deploy bir WORKTREE'den (özellik dalından) koşulduğunda o ref
  # bayat olur — kapı, dağıtılacak KODA değil orada unutulmuş bir işaretçiye bakar
  # ve non-fast-forward ile ölür. Bu turda birebir yaşandı: origin/main zaten
  # `4e6c25b` iken yerel main `04c9deb`de duruyordu; kapı gerçek bir sorunu değil
  # KENDİ VARSAYIMINI yakaladı ("deploy daima main'den koşulur").
  # Kapının NİYETİ: "origin/main, birazdan dağıtacağım kodu taşısın." O niyet
  # HEAD ile yazılır, dal adıyla değil. Rakip ilerlemişse `HEAD:main` de reddedilir
  # — koruma AYNEN durur, yalnız doğru şeyi ölçer.
  git push origin HEAD:main 2>&1 | tail -1

  # ⚠ 2026-08-21'de ÖLÇÜLDÜ: bu adım yıllardır YOKTU. CI yok, precommit kancası
  # yok, ve deploy testleri hiç koşturmuyordu — yani kırmızı bir süitle prod'a
  # çıkmak tek komutluk bir işti ve hiçbir şey uyarmazdı. Kapıların kendisi
  # kapıda değildi. Kırmızı CIRCIRI: taban `tools/test-baseline.json`, artamaz.
  echo "== 1.5/6 test kapısı (kırmızı cırcırı — taban ARTAMAZ) =="
  bash scripts/test-gate.sh

  # 1.6/6 — bu script'in KAPILARININ KENDİSİ sınanır. Kapı sınanmıyorsa
  # "kapı var" bir iddiadır: eski `curl -sf` hâli `db:"error"` taşıyan bir
  # HTTP 200 gövdesini sessizce geçiriyordu ve bunu kimse ölçmüyordu.
  # 2026-08-22'de kapsam genişledi — nöbet artık ÜÇ hükmü de sınıyor:
  # sağlık gövdesi (S6) · artefakt türetmesi (2/6 + S4) · pm2 kanıtı (S5.5+S6b).
  echo "== 1.6/6 deploy hüküm nöbeti (2/6 · S4 · S6 kapılarının kendisi) =="
  bash scripts/health-verdict-selftest.sh
  # 2026-09-05 (20.20): test kapısının HÜKMÜ de sınanır — kırmızının sebebini
  # basıyor mu, süit başındaki çökmeyi ayırıyor mu, vakumu yakalıyor mu.
  echo "== 1.6b/6 test kapısı hüküm nöbeti (scripts/test-gate-judge.js) =="
  bash scripts/test-gate-selftest.sh

  # 1.7/6 — 🔴 `scripts/` YILLARDIR TİP DENETİMİNİN DIŞINDAYDI (ölçüldü 2026-08-24).
  # Kök `tsconfig.json` `include: ["src"]` taşıyor; `npm run build` de onu
  # okuyor. Yani 85 script'in HİÇBİRİ derlenmiyordu. Ölçüm: 53 hata / 14 dosya
  # — 11'i ÇALIŞMAZ hâldeydi (şema göçünde geride kalmışlar), ve biri
  # Reader'ın ASC'ye kopyalayacağı vitrin metnini SESSİZCE yanlış basıyordu
  # (`Decimal.toLocaleString` locale argümanını yok sayar: EN de TR de "7500").
  #
  # Ders bu deponun kayıtlı desenidir: kapı YOKTU değil — kapı VARDI (tsc) ve
  # bu dizinde KOŞTURULMUYORDU. Buraya bağlanmazsa aynı boşluk yarın geri gelir.
  echo "== 1.7/6 scripts tip kapısı (prod'a dokunan 11 komut burada yaşıyor) =="
  npx tsc -p tsconfig.scripts.json || { echo "!! scripts/ TİP HATASI — yukarıyı oku."; exit 1; }

  echo "== 2/6 lokal build (Mac, 6GB heap burada güvenli) =="
  rm -rf dist
  # 🔴 GÜNLÜK YOLU SABİTKEN KAPI YALAN SÖYLER (2026-09-21).
  # Sabit `/tmp/build.log` iki ayrı arıza üretiyordu:
  #   1) /tmp yazıma kapalıysa yönlendirme başarısız olur ve `npm run build`
  #      BAŞARILI olsa bile satır sıfırdan farklı döner → "BUILD KIRIK" basılır.
  #      Yayın, var olmayan bir kusurla durur (yalancı kırmızı; 21.304'te oldu).
  #   2) Aynı anda iki yayın koşarsa ikisi AYNI dosyaya yazar; `tail` ÖTEKİ
  #      koşumun hatasını basabilir — yanlış iz sürülür.
  # `mktemp` TMPDIR'i dinler ve her koşuma kendi dosyasını verir.
  BUILD_LOG="$(mktemp -t chw-build 2>/dev/null || echo "${TMPDIR:-/tmp}/chw-build.$$.log")"
  npm run build > "$BUILD_LOG" 2>&1 || { echo "!! BUILD KIRIK:"; tail -30 "$BUILD_LOG"; exit 1; }
  test -f dist/app.js
  # 🔴 KAPI, DENETLEMEDİĞİ ŞEYİ DENETLİYOR SANIYORDU (2026-08-22).
  # Yıllardır tek satır vardı: `test -f dist/app.js`. Ama `app.js` yalnız
  # Express uygulamasını export eder; pm2'nin koştuğu giriş noktaları
  # `dist/server.js` (start:api) ve `dist/workers/run-worker.js` (start:worker).
  # `run-worker.js` hiç üretilmemiş olsa bile bu kapı YEŞİLDİ — ve `/health`in
  # worker OR mantığı sessizliği tamamlıyordu (bkz. lib'deki worker beyaz-listesi).
  # Liste package.json'un `start:*` satırlarından TÜRETİLİR; buraya elle
  # yazılsaydı kapı kendi kurulumunu ölçerdi. `app.js` kontrolü KALDI.
  deploy_artefakt_dogrula dist . || { echo "!! BUILD EKSİK ARTEFAKT ÜRETTİ — rsync YAPILMIYOR."; exit 1; }

  echo "== 3/6 dist.new rsync =="
  rsync -az --delete -e "ssh -i $PEM -o ConnectTimeout=20" dist/ "$SERVER:$REMOTE_DIR/dist.new/"

  echo "== 4-6/6 sunucu aktivasyonu =="
  # Pull AKTİVASYONDAN ÖNCE ve AYRI: bash script'i satır satır okur — pull
  # script'in İÇİNDE olursa sunucu güncellenene kadar ESKİ sürüm koşar
  # (2026-08-09'daki ikinci tsc tam böyle doğdu: eski script --server'ı
  # tanımayıp build'e girdi).
  ssh -i "$PEM" -o ConnectTimeout=20 -o ServerAliveInterval=15 "$SERVER" \
    "cd $REMOTE_DIR && git pull --ff-only && bash scripts/deploy.sh --server"
  exit 0
fi

# ---------- SUNUCU PARÇASI (yalnız aktivasyon — build YOK, tsc YASAK) ----------
cd "$(dirname "$0")/.."

echo "== S1 git pull (ff-only) =="
# ⚠ `| tail -1` BURADAN SÖKÜLDÜ (2026-08-16, canlı olay). git, "Updating
# X..Y" satırını stdout'a, "error: … Aborting"ı stderr'e yazar; `2>&1 | tail -1`
# ikisini karıştırıp SON satır olarak "Updating"i gösterebiliyor — yani
# BAŞARISIZ bir pull EKRANDA BAŞARILI görünüyordu. Bugün tam bu oldu:
# sunucuda `scripts/open-season-2.ts` izlenmeyen bir kopya olarak duruyordu
# (önceki turda elle scp edilmiş, sonra repo'ya girmiş), pull "would be
# overwritten by merge" diye ABORT etti, script "Updating…" bastı ve deploy
# sessizce yarım kaldı — üstelik `pipefail` de `tail` yüzünden tetiklenmedi.
# Kural: KAPININ ÇIKTISI KISALTILMAZ. Hata görünür olmalı.
git pull --ff-only
# Hüküm kitaplığı pull'dan ÖNCE yüklendi (script başı). Pull yeni bir sürüm
# getirdiyse TAZE olanı geçerli olsun diye yeniden yüklenir — fonksiyon
# yeniden tanımı idempotenttir. (deploy.sh'ın kendisi için aynı şey yapılamaz:
# bash script'i satır satır okur; bu yüzden pull ssh komutunda, script'in
# DIŞINDA da bir kez koşar — bkz. 4-6/6.)
hukum_yukle

echo "== S2 prisma generate (hafif, koşulsuz — client/şema uyumu) =="
NODE_OPTIONS=--max-old-space-size=512 nice -n 19 npx prisma generate 2>&1 | tail -1

echo "== S3 prisma migrate deploy =="
npx prisma migrate deploy 2>&1 | tail -2

echo "== S4 dist takası (rollback'li) =="
if [ ! -d dist.new ] || [ ! -f dist.new/app.js ]; then
  echo "!! dist.new YOK — build Mac'te yapılır: bash scripts/deploy.sh (argümansız)."
  echo "!! Sunucuda tsc ÇALIŞTIRILMAZ (2026-07-25 + 2026-08-09 olayları)."
  exit 1
fi
# 🔴 `app.js` YETMEZ — pm2 onu koşmuyor (2026-08-22). Aynı kusurun ikinci
# yüzü: rsync yarıda kesilse ya da Mac'te eksik build çıksa `dist.new/app.js`
# var olabilir ama `dist.new/workers/run-worker.js` OLMAYABİLİR. O hâlde takas
# yapılır, pm2 restart edilir, worker süreci ölür ve `/health` HTTP 200 der.
# Kontrol TAKASTAN ÖNCE: burada durursak eski dist yerinde ve prod ayakta.
if ! deploy_artefakt_dogrula dist.new .; then
  echo "!! YENİ DIST EKSİK GİRİŞ NOKTASI TAŞIYOR — TAKAS YAPILMADI."
  echo "!! Eski dist yerinde, prod ayakta. Mac'te build'i tekrarla ve rsync'i doğrula."
  exit 1
fi
rm -rf dist.old
[ -d dist ] && mv dist dist.old
mv dist.new dist

echo "== S5 pm2 restart =="
pm2 restart all --update-env > /dev/null

echo "== S5.5 pm2 süreç kanıtı (taban ölçümü) =="
# 🔴 HEARTBEAT TEK BAŞINA YETMEZ (2026-08-22).
# `/health` worker sorusunu `activeMissionWorker.ok || liquidationWatcher.ok`
# ile cevaplıyor (health.controller.ts) ve watcher API sürecinde koşuyor —
# yani worker SÜRECİ hiç ayağa kalkmasa bile o OR true kalabilir. Heartbeat
# DOLAYLI kanıttır; pm2 süreç tablosu DOĞRUDAN kanıttır. İkisi de sorulur.
# ⚠ Süreç ADI buraya YAZILMAZ: package.json `start:worker`ından türetilen
# script yoluyla pm2'nin kendi listesinde eşleştirilir. Sabit bir ad
# yazılsaydı (ör. "cryptohighway-worker") ad değiştiğinde kapı susardı —
# kapı kendi kurulumunu ölçerdi.
SAGLIK_KOTU=0
WORKER_JS=""
WORKER_TABAN="-"
WORKER_DURUM=""
if ! WORKER_JS="$(deploy_giris_noktasi start:worker .)"; then
  echo "!! package.json'da start:worker giriş noktası TÜRETİLEMEDİ — worker kanıtı YOK."
  SAGLIK_KOTU=1
else
  echo "   · worker giriş noktası (package.json'dan): $WORKER_JS"
  PM2_JLIST="$(pm2 jlist 2>/dev/null || true)"
  PM2_OZET=""
  if PM2_OZET="$(pm2_surec_ozeti "$PM2_JLIST" "$WORKER_JS")"; then
    # Taban `restart_time` RESTART SONRASI alınır: `pm2 restart` sayacı zaten
    # bir artırır, o artış BEKLENEN. Ölçtüğümüz şey PENCEREDEKİ ek artış —
    # yani "ayağa kalktı ama sonra tekrar öldü" (çökme döngüsü).
    read -r _ WORKER_DURUM WORKER_TABAN <<< "$PM2_OZET" || true
    echo "   · pm2 taban: durum=$WORKER_DURUM restart_time=$WORKER_TABAN"
  else
    WORKER_TABAN="-"
    echo "   · pm2 taban okunamadı — hüküm S6'da verilecek"
  fi
fi

echo "== S6 health (başarısızsa eski dist geri konur) =="
# 🔴 KAPI GÖVDEYİ OKUR — 2026-08-21'de ölçüldü ve kapatıldı.
#
# ESKİ HÂLİ: `curl -sf … /health` — `-f` YALNIZ HTTP kodu >= 400 olunca
# başarısız olur. Ama `/health` `degraded` iken **bilerek HTTP 200** döner
# (kalkanın kayıtlı tasarımı: sinyal ver, servisi düşürme). Sonuç:
# `storefront: violations` ya da `db: error` taşıyan bir gövde deploy'u
# SESSİZCE geçiyordu. Aracın BAŞARISIZLIĞI başarısıyla aynı şekle sahipti.
#
# ⚠ AMA "degraded → rollback" DA YANLIŞ OLURDU, ve ayrım burada yazılı:
#   · ALTYAPI (db/firebase/redis/workers) kırmızıysa → yeni dist suçlanabilir
#     → ROLLBACK. Eski kod bu makinede ayaktaydı, geri koymak anlamlı.
#   · VERİ denetimleri (storefront/mail/season) kırmızıysa → bunlar VERİ
#     durumudur, kodun değil. Rollback onları DÜZELTMEZ; eski kod da aynı
#     ihlali görürdü. Bu yüzden: YÜKSEK SESLE UYAR, deploy'u düşürme.
#   · `unknown` = "denetim henüz koşmadı" (soğuk boot) → ne kırmızı ne yeşil.
#     Bu yüzden aşağıda İKİNCİ, TAZE bir okuma alınır — ilk okuma soğuktur ve
#     onu "temiz" saymak `unknown`ı iyi habere çevirmek olurdu.
#
# ⚠ TEK ANLIK GÖRÜNTÜ YETMEZ — ÖLÇÜLMÜŞ ISINMA SÜRESİ (2026-08-22):
#   · activeMission heartbeat'i `setInterval(pollPrices, 5000)` ile yazılır →
#     ilk yazım süreç ayağa kalktıktan ~5sn SONRA (öncesinde anahtar YOK).
#   · liquidationWatcher heartbeat'i `market:price_update` pub/sub mesajında
#     yazılır → Binance akışı yeniden bağlanana kadar hiç yazılmaz.
#   · `checkHeartbeat` eşiği 15sn, redis TTL 10sn.
# Yani `pm2 restart` + `sleep 4` anında worker'lar SAĞLIKLIYKEN bile
# `missing` görünür. Worker beyaz-listesi yeni geldiğine göre tek atışlık
# okuma HER DEPLOY'U rollback'e sokardı — kapıyı zamanlamaya bırakmak
# yanlış-yeşil kadar zararlı bir yanlış-kırmızı üretirdi.
# Bu yüzden: SINIRLI bekleme. Yeşile dönene kadar oku, dönmezse SON gövdenin
# hükmü geçerlidir (gerçek `db:error` 66sn sonra da kırmızıdır).
SAGLIK_MAX_DENEME=11
SAGLIK_BEKLE_SN=6
sleep 4
SAGLIK=""
SAGLIK_CIKTI=""
DENEME=0
while true; do
  DENEME=$((DENEME + 1))
  SAGLIK="$(curl -s -m 10 http://localhost:3000/health || true)"
  SAGLIK_KOTU_TUR=0
  # Ara turların çıktısı BASTIRILMAZ, BİRİKTİRİLİR: her turda uyarı basmak
  # ekranı doldurup son hükmü gizlerdi. Yalnız SON turun hükmü basılır.
  SAGLIK_CIKTI="$(saglik_hukmu "$SAGLIK" 2>&1)" || SAGLIK_KOTU_TUR=1
  # Soğuk gövde ("denetim henüz koşmadı") ne kırmızı ne yeşildir — taze oku.
  if [ "$SAGLIK_KOTU_TUR" -eq 0 ] && ! saglik_soguk_mu "$SAGLIK"; then
    break
  fi
  if [ "$DENEME" -ge "$SAGLIK_MAX_DENEME" ]; then
    break
  fi
  echo "   · sağlık henüz yeşil değil (tur $DENEME/$SAGLIK_MAX_DENEME) — ${SAGLIK_BEKLE_SN}sn bekleniyor"
  sleep "$SAGLIK_BEKLE_SN"
done
echo "$SAGLIK"
if [ -n "$SAGLIK_CIKTI" ]; then echo "$SAGLIK_CIKTI"; fi
if [ "$SAGLIK_KOTU_TUR" -ne 0 ]; then
  echo "!! Sağlık $DENEME turda yeşile dönmedi (~$((DENEME * SAGLIK_BEKLE_SN))sn)."
  SAGLIK_KOTU=1
fi

# ── S6b: pm2 SÜREÇ KANITI (pencere) ──────────────────────────────────────────
# Heartbeat yeşil olsa BİLE sorulur: `/health`in OR mantığı worker sürecinin
# ölümünü HTTP 200'de saklayabiliyor. Burada iki şey ölçülür:
#   1. süreç `online` mu (hiç ayağa kalkmadıysa yakalanır),
#   2. taban `restart_time` ARTMIŞ mı (kalktı ama pencerede tekrar öldü —
#      ecosystem.config.js `min_uptime`/`restart_delay` ile bu 5-15sn'de görünür).
if [ -n "$WORKER_JS" ]; then
  echo "== S6b pm2 süreç kanıtı (pencere) =="
  PM2_JLIST_SON="$(pm2 jlist 2>/dev/null || true)"
  pm2_worker_hukmu "$PM2_JLIST_SON" "$WORKER_JS" "$WORKER_TABAN" || SAGLIK_KOTU=1
fi

if [ "$SAGLIK_KOTU" -ne 0 ]; then
  echo ""
  echo "!! HEALTH KIRMIZI (ALTYAPI) — eski dist geri konuyor"
  if [ -d dist.old ]; then
    rm -rf dist && mv dist.old dist
    pm2 restart all --update-env > /dev/null
    sleep 4
    curl -s -m 10 http://localhost:3000/health || true
    echo ""
    echo "!! Rollback yapıldı — prod eski kodla ayakta, yeni dist incelenmeli."
  fi
  exit 1
fi
echo ""
rm -rf dist.old

echo "== DEPLOY OK =="
