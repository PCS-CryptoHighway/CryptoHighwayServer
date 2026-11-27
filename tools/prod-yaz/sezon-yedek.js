// SEZON YEDEĞİ — SALT OKUR (2026-11-27). Hiçbir satır YAZMAZ.
// Sezon 4 yazımından ÖNCE geri alma zemini: sezon zincirinin dört tablosu JSON olarak stdout'a.
// Kişisel veri YOK (kullanıcı tablosu okunmaz; ilerleme yalnız SAYI).
//   ssh ... 'cd /home/ubuntu/CryptoHighwayServer && set -a && . ./.env && set +a && node -' < tools/prod-yaz/sezon-yedek.js > yedek.json
const { PrismaClient } = require('@prisma/client');

(async () => {
  const p = new PrismaClient();
  try {
    const sezonlar = await p.seasonDefinition.findMany({ orderBy: { startsAt: 'asc' } });
    const kademeler = await p.seasonRewardTier.findMany({ orderBy: [{ seasonId: 'asc' }, { tier: 'asc' }, { track: 'asc' }] });
    const paketler = await p.packDefinition.findMany({ where: { key: { contains: 'premium_pass' } } });
    const urunler = await p.storeProduct.findMany({ where: { appleProductId: { contains: 'hpremium' } } });
    const ilerleme = {};
    for (const s of sezonlar) ilerleme[s.code] = await p.userSeasonProgress.count({ where: { seasonId: s.id } });
    process.stdout.write(JSON.stringify({
      alindi: new Date().toISOString(),
      kaynak: 'canlı Postgres (api.cryptohighway.app) — SeasonDefinition · SeasonRewardTier · PackDefinition(premium_pass) · StoreProduct(hpremium)',
      sayim: { sezon: sezonlar.length, kademe: kademeler.length, paket: paketler.length, urun: urunler.length },
      ilerlemeSayisi: ilerleme,
      sezonlar, kademeler, paketler, urunler,
    }, null, 1) + '\n');
  } finally {
    await p.$disconnect();
  }
})().catch((e) => { console.error('HATA', String(e && e.message ? e.message : e).slice(0, 300)); process.exit(1); });
