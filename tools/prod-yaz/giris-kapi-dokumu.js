// GİRİŞ KAPISI DÖKÜMÜ — SALT OKUR (2026-11-27). Hiçbir satır YAZMAZ.
// Soru (Reader): "google ile apple ile ya da mail ile organik yoldan kayit olabiliyor mu yeni
// oyuncular baslayabiliyor mu". `giris-ham-sayim` 30 günde firebase_signin 9 deneme → 1 ok · 8 fail
// (firebase.17004) dedi ama KAPIYI (Google/Apple/e-posta) ayırmıyor. Bu döküm ayırır.
// Basılmaz: userId · e-posta · sid · ad. Basılır: tarih · sürüm · adım · sonuç · kod · kapı alanları.
//
//   ssh ... 'cd /home/ubuntu/CryptoHighwayServer && set -a && . ./.env && set +a \
//            && GUN=30 node tools/prod-yaz/giris-kapi-dokumu.js'
const { PrismaClient } = require('@prisma/client');

const GIZLI = new Set(['sid', 'uid', 'userId', 'email', 'mail', 'name', 'token', 'idToken', 'nonce']);
const meta = (o) => {
  try { const m = typeof o.meta === 'string' ? JSON.parse(o.meta) : (o.meta || {}); return m && typeof m === 'object' ? m : {}; }
  catch (_) { return {}; }
};

(async () => {
  const p = new PrismaClient();
  try {
    const gun = Number(process.env.GUN || 30);
    const sinir = new Date(Date.now() - gun * 864e5);
    const olaylar = await p.uiErrorLog.findMany({ where: { createdAt: { gte: sinir } }, orderBy: { createdAt: 'asc' }, take: 40000 });
    const auth = olaylar.filter((o) => ['auth_step', 'auth_fail'].includes(String(meta(o).event || '')));

    const anahtarlar = new Map();
    for (const o of auth) for (const k of Object.keys(meta(o))) anahtarlar.set(k, (anahtarlar.get(k) || 0) + 1);
    console.log(`PENCERE ${gun} gün · giriş satırı ${auth.length}`);
    console.log('META ALANLARI:', [...anahtarlar].map(([k, n]) => `${k}${GIZLI.has(k) ? '(gizli)' : ''}=${n}`).join(' · '));

    console.log('\n── SATIRLAR (gizli alanlar çıkarıldı) ──');
    for (const o of auth) {
      const m = meta(o);
      const ac = Object.entries(m).filter(([k]) => !GIZLI.has(k) && !['event'].includes(k))
        .map(([k, v]) => `${k}=${String(v).slice(0, 40)}`).join(' ');
      console.log(`${o.createdAt.toISOString().slice(0, 16)} · v${o.appVersion || '?'} · ${m.event} · ${ac}`);
    }

    // Yeni hesaplar — kullanıcı tablosundan, sağlayıcı alanı varsa onunla.
    const yeni = await p.user.count({ where: { createdAt: { gte: sinir } } });
    console.log(`\nYENİ KULLANICI (son ${gun} gün): ${yeni}`);
  } finally {
    await p.$disconnect();
  }
})().catch((e) => { console.error('HATA', String(e && e.message ? e.message : e).slice(0, 300)); process.exit(1); });
