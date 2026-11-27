// SEZON DURUMU — SALT OKUR (2026-11-27). Hiçbir satır YAZMAZ.
// Soru: canlıda hangi sezonlar var, hangisi ACTIVE, Sezon 4 açılmaya hazır mı
// (open-season-3.ts'in dört ön koşulu: şerit · premium satılabilir · takvim · bayrak).
//   ssh ... 'cd /home/ubuntu/CryptoHighwayServer && set -a && . ./.env && set +a && node -' < tools/prod-yaz/sezon-durumu.js
const { PrismaClient } = require('@prisma/client');

(async () => {
  const p = new PrismaClient();
  try {
    const simdi = new Date();
    console.log(`ŞİMDİ ${simdi.toISOString()}`);
    const sezonlar = await p.seasonDefinition.findMany({ orderBy: { startsAt: 'asc' } });
    for (const s of sezonlar) {
      const tiers = await p.seasonRewardTier.findMany({ where: { seasonId: s.id }, select: { track: true } });
      const free = tiers.filter((t) => t.track === 'FREE').length;
      const prem = tiers.filter((t) => t.track === 'PREMIUM').length;
      let paket = 'premiumPackKey YOK';
      if (s.premiumPackKey) {
        const pack = await p.packDefinition.findUnique({ where: { key: s.premiumPackKey } });
        if (!pack) paket = `pack '${s.premiumPackKey}' YOK`;
        else {
          const sku = await p.storeProduct.findFirst({ where: { appleProductId: pack.appleProductId } });
          paket = `pack ${pack.key} active=${pack.active} → SKU ${pack.appleProductId} ${sku ? `${sku.status} ${sku.productType} $${sku.defaultPrice}` : 'YOK'}`;
        }
      }
      const ilerleme = await p.userSeasonProgress?.count?.({ where: { seasonId: s.id } }).catch(() => '?');
      const pencere = s.startsAt <= simdi && s.endsAt > simdi ? 'PENCERE İÇİNDE' : s.endsAt <= simdi ? 'bitti' : 'gelecek';
      console.log(`\n${s.code} · status=${s.status} active=${s.active} · ${s.startsAt.toISOString()} → ${s.endsAt.toISOString()} (${pencere})`);
      console.log(`  şerit FREE ${free}/${s.maxTier} · PREMIUM ${prem}/${s.maxTier} · ${paket} · ilerleme satırı ${ilerleme ?? '?'}`);
    }
    const gorunen = sezonlar.filter((s) => s.status === 'ACTIVE' && s.active && s.startsAt <= simdi && s.endsAt > simdi);
    console.log(`\nOYUNCUYA GÖRÜNEN SEZON (dört kapı): ${gorunen.map((s) => s.code).join(', ') || 'YOK'}`);
  } finally {
    await p.$disconnect();
  }
})().catch((e) => { console.error('HATA', String(e && e.message ? e.message : e).slice(0, 300)); process.exit(1); });
