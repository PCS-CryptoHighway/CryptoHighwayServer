// CANLI İZLEYİCİ — SALT OKUR (2026-11-27). Hiçbir satır YAZMAZ.
// Soru (Reader): yeni oyuncu App Store'dan indirip Google / Apple / e-posta ile kayıt olabiliyor mu?
// Başladığı andan sonra düşen telemetri olaylarını, yeni kullanıcıları ve satın almaları
// birkaç saniyede bir basar. Basılmaz: userId · e-posta · ad · sid · token.
//
//   ssh ... 'cd /home/ubuntu/CryptoHighwayServer && set -a && . ./.env && set +a \
//            && DAKIKA=40 node tools/prod-yaz/canli-izleyici.js'
const { PrismaClient } = require('@prisma/client');
const fs = require('fs');
// Satır ANINDA yazılır (boruya giden console.log koşum bitene dek tamponda kalıyordu).
const yaz = (s) => fs.writeSync(1, s + '\n');

const GIZLI = new Set(['sid', 'uid', 'userId', 'email', 'mail', 'name', 'token', 'idToken', 'nonce',
  'mem_free', 'mem_used', 'online', 'platform', 'eid', 'dbg', 'sim', 'dev', 't']);
const meta = (o) => {
  try { const m = typeof o.meta === 'string' ? JSON.parse(o.meta) : (o.meta || {}); return m && typeof m === 'object' ? m : {}; }
  catch (_) { return {}; }
};
const saat = (d) => d.toISOString().slice(11, 19);

(async () => {
  const p = new PrismaClient();
  const bas = new Date();
  const bitis = Date.now() + Number(process.env.DAKIKA || 40) * 60e3;
  let sonOlay = bas, sonKullanici = bas, sonAlim = bas;
  yaz(`İZLEYİCİ AÇIK · başlangıç ${saat(bas)} UTC · ${process.env.DAKIKA || 40} dk`);
  try {
    while (Date.now() < bitis) {
      const olaylar = await p.uiErrorLog.findMany({ where: { createdAt: { gt: sonOlay } }, orderBy: { createdAt: 'asc' }, take: 500 });
      for (const o of olaylar) {
        const m = meta(o);
        const ac = Object.entries(m).filter(([k]) => !GIZLI.has(k) && k !== 'event' && k !== 'install_id' && k !== 'os')
          .map(([k, v]) => `${k}=${String(v).slice(0, 36)}`).join(' ');
        const cihaz = String(m.install_id || '?').slice(0, 4);
        yaz(`${saat(o.createdAt)} · cihaz ${cihaz} · v${o.appVersion || '?'} · ${m.event || o.message?.slice(0, 40) || '?'} · ${ac}`);
        sonOlay = o.createdAt;
      }
      const kullanicilar = await p.user.findMany({ where: { createdAt: { gt: sonKullanici } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
      for (const k of kullanicilar) { yaz(`${saat(k.createdAt)} · ★ YENİ HESAP AÇILDI`); sonKullanici = k.createdAt; }
      const alimlar = await p.purchase.findMany({ where: { createdAt: { gt: sonAlim } }, orderBy: { createdAt: 'asc' },
        select: { createdAt: true, status: true, isTest: true, type: true, priceUsd: true } });
      for (const a of alimlar) {
        yaz(`${saat(a.createdAt)} · 💳 SATIN ALMA · ${a.type} · ${a.status} · ${a.isTest ? 'TEST (sandbox)' : 'GERÇEK'} · $${a.priceUsd ?? '?'}`);
        sonAlim = a.createdAt;
      }
      await new Promise((r) => setTimeout(r, 4000));
    }
    yaz('İZLEYİCİ KAPANDI (süre doldu)');
  } finally {
    await p.$disconnect();
  }
})().catch((e) => { console.error('HATA', String(e && e.message ? e.message : e).slice(0, 300)); process.exit(1); });
