#!/usr/bin/env bash
#
# İZOLE TEST KOŞUSU — süreç başına ayrı veritabanı, DİSKE SIR YAZMADAN.
#
# ═══ NEDEN VAR (2026-09-10) ══════════════════════════════════════════════════
# Dört paralel ajan hattı tek bir yerel test DB'sini (`chw-test-tmp`) paylaştı
# ve birbirinin `beforeAll` tohumunu imha etti: 40 kırmızı testin 29'u ÜRÜN
# KUSURU DEĞİLDİ, ortam kusuruydu (izole DB'de 7/7 ve 22/22 yeşil, üç koşum).
# `scripts/test-gate.sh` bunu biliyor ama cevabı "bekle" (başka jest varsa
# durur) — izole ETMİYOR.
#
# Ajanlar bunu KENDİ BAŞLARINA çözdü: `.env.test`'i /tmp'ye kopyalayıp
# DATABASE_URL'i değiştirdiler. Yedi kopya, beşi herkese okunur, içinde
# gerçek FIREBASE_API_KEY. Anayasa: *"Secret DEĞERİ hiçbir yere yazılmaz."*
# Yani izolasyon ihtiyacı bir sır sızıntısı ÜRETTİ. Bu betik ikisini birden
# kapatır: izole DB verir, diske hiçbir şey yazmaz.
#
# ═══ MEKANİZMA ═══════════════════════════════════════════════════════════════
# `dotenv-cli` önceden set edilmiş bir değişkeni EZMEZ (ölçüldü:
# `DATABASE_URL=x npx dotenv -e .env.test -- node -e '…'` → x korunur).
# Dolayısıyla DATABASE_URL süreç ortamına verilir, `.env.test` geri kalanı
# yükler, DOSYA KOPYALANMAZ. `sir_kopyasi_guard` (iOS) /tmp'yi tarar.
#
# ═══ YIKICI KOMUT KAPISI ═════════════════════════════════════════════════════
# `prisma migrate reset --force` yıkıcıdır. Bu betik onu YALNIZ `chw-test-`
# önekli bir ada karşı koşar; başka ada `exit 1`. Prod'a giden yol yapısal
# olarak KAPALI — kural hatırlanmaz, betik izin vermez.
#
# Kullanım:
#   bash scripts/test-izole.sh tests/store/store.item.bid.test.ts
#   bash scripts/test-izole.sh tests/marketplace --runInBand
#   TUT=1 bash scripts/test-izole.sh …      # DB'yi koşu sonunda düşürme (teşhis)
set -euo pipefail
cd "$(dirname "$0")/.."

if [ $# -lt 1 ]; then
  echo "kullanım: bash scripts/test-izole.sh <jest yolu/argümanları>" >&2
  exit 2
fi
if [ ! -f .env.test ]; then
  echo "🔴 .env.test yok — izole koşu kurulamaz." >&2
  exit 1
fi

# ── Taban URL'yi OKU, adını değiştir, DEĞERİ BASMA ──────────────────────────
TABAN_URL=$(grep -E '^DATABASE_URL=' .env.test | head -1 | sed -E 's/^DATABASE_URL="?([^"]*)"?$/\1/')
if [ -z "$TABAN_URL" ]; then
  echo "🔴 .env.test içinde DATABASE_URL yok." >&2
  exit 1
fi
DB_ADI="chw-test-izole-$$"
# yol kısmındaki son bileşeni (db adı) değiştir; sorgu dizesi korunur
IZOLE_URL=$(printf '%s' "$TABAN_URL" | sed -E "s#/[A-Za-z0-9_-]+(\?|\$)#/${DB_ADI}\1#")

# ── YIKICI KAPI: yalnız chw-test- önekine izin ───────────────────────────────
case "$IZOLE_URL" in
  */chw-test-*) ;;
  *) echo "🔴 İZOLE URL 'chw-test-' öneki taşımıyor — migrate reset REDDEDİLDİ." >&2; exit 1 ;;
esac
case "$IZOLE_URL" in
  *localhost*|*127.0.0.1*) ;;
  *) echo "🔴 İZOLE URL yerel değil — bu betik yalnız localhost'a koşar." >&2; exit 1 ;;
esac

echo "== İZOLE TEST · db=${DB_ADI} · pid=$$ (URL basılmadı)"

# ── DB'yi kur (env üzerinden, dosya YOK) ─────────────────────────────────────
# 🔴 `--skip-generate` ŞART (2026-12-03): `migrate reset` varsayılan olarak ORTAK `node_modules/.prisma/client`ı yeniden
# yazar. Paralel izole koşu, o an koşan başka bir süitin (deploy kapısının da) elinden Prisma istemcisini çekiyordu:
# `TypeError: PrismaClient is not a constructor` — 5.465 yeşil testin yanında tek süit "koşamadı" ve yayın durdu.
# PRISMA_USER_CONSENT…: bu betiğin KENDİSİ kapıdır — yalnız chw-test-izole-<pid>
# adına ve yalnız localhost'a koşabildiği yukarıda iki case ile zorlanır.
DATABASE_URL="$IZOLE_URL" \
PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION="test-izole.sh yalnız chw-test-izole-<pid> yerel db" \
  npx dotenv -e .env.test -- npx prisma migrate reset --force --skip-seed --skip-generate > /tmp/test-izole-$$.migrate.log 2>&1 \
  || { echo "🔴 migrate reset düştü — /tmp/test-izole-$$.migrate.log"; exit 1; }

# ── Testi koş ────────────────────────────────────────────────────────────────
set +e
DATABASE_URL="$IZOLE_URL" \
  npx dotenv -e .env.test -- node --max-old-space-size=4096 ./node_modules/jest/bin/jest.js "$@"
RC=$?
set -e

# ── DB'yi DÜŞÜR (TUT=1 değilse) ──────────────────────────────────────────────
if [ "${TUT:-0}" != "1" ]; then
  # 🔴 İLK SÜRÜM `require("pg")` KULLANIYORDU VE pg KURULU DEĞİL — düşürme her
  # koşuda sessizce düşüyor, izole DB YETİM kalıyordu (ilk duman testi:
  # chw-test-izole-24185 geride kaldı). Prisma `pg` taşımaz; Homebrew Postgres
  # `dropdb` taşır. Bağlantı bilgileri URL'den PG* ortam değişkenlerine
  # SÜREÇ İÇİNDE aktarılır — diske de ekrana da çıkmaz.
  DATABASE_URL="$IZOLE_URL" node -e '
    const u = new URL(process.env.DATABASE_URL);
    const db = u.pathname.replace(/^\//, "");
    if (!db.startsWith("chw-test-")) { console.error("   düşürme reddedildi:", db); process.exit(1); }
    const env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || "5432",
                  PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password) };
    const { execFileSync } = require("child_process");
    try {
      execFileSync("dropdb", ["--if-exists", db], { env, stdio: ["ignore", "ignore", "pipe"] });
      console.log("   db düşürüldü:", db);
    } catch (e) {
      console.error("   düşürme hatası:", String(e.stderr || e.message).trim().split("\n")[0]);
      process.exit(1);
    }
  ' || echo "   ⚠ db düşürülemedi — elle: dropdb \"${DB_ADI}\""
else
  echo "   TUT=1 — db bırakıldı: ${DB_ADI}"
fi
rm -f "/tmp/test-izole-$$.migrate.log"
exit $RC
