// SİNYAL METNİNDE İNGİLİZCE YÜZDE — CANLI SAYIM · SALT OKUR (2026-12-03). Hiçbir satır YAZMAZ.
//
// Soru: canlıdaki Türkçe sinyal metinlerinin kaçı yüzdeyi İngilizce yazıyor ("1 saat -0.19%")?
// Oyunun biçimi "-%0,19". Üreteç düzeldi (scripts/uret-mission-korpusu.ts › yuzdeTR); canlı satırlar
// eski metinle duruyor. Ölçüt: rakamın hemen ardından gelen % ("clamp(1h% / 1)" formülü sayılmaz).
// `ekrandaki` = oyuncunun bugün gördüğü sinyal (getCurrentSignal: createdAt desc).
// Metin ve kimlik BASILMAZ, yalnız sayı. İşlem salt-okurdur: yazım denemesi Postgres'te düşer.
//
// Koşum (Mac'ten):
//   ssh -i ~/.ssh/cryptohighway-server.pem ubuntu@api.cryptohighway.app \
//     "cd /home/ubuntu/CryptoHighwayServer && node -" < tools/prod-yaz/sinyal-yuzde-oku.js
const olc = prisma =>
  prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const [kip] = await tx.$queryRawUnsafe('SHOW transaction_read_only');
    const satirlar = await tx.contentTranslation.findMany({
      where: { entityType: 'MISSION', locale: 'tr' },
      select: { entityId: true, field: true, value: true },
    });
    const guncel = await tx.mission.findFirst({ orderBy: { createdAt: 'desc' }, select: { id: true } });
    const say = kosul => {
      const l = satirlar.filter(kosul);
      return { satir: l.length, ingilizceYuzde: l.filter(s => /\d%/.test(s.value)).length };
    };
    return {
      saltOkur: kip.transaction_read_only,
      aciklama: say(s => s.field === 'description'),
      gerekce: say(s => s.field === 'reasoning'),
      ekrandaki: say(s => s.field === 'description' && s.entityId === guncel?.id),
    };
  });

module.exports = { olc };

// `node -` (stdin) koşumunda require.main yoktur; kimlik '[stdin]'dir.
if (require.main === module || module.id === '[stdin]') {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  olc(prisma)
    .then(r => {
      console.log(JSON.stringify(r));
      if (r.aciklama.satir === 0) throw new Error('Türkçe sinyal satırı YOK — ölçülemedi (yanlış kutu?)');
    })
    .catch(e => {
      console.error('HATA', String(e.message).replace(/postgres(ql)?:\/\/\S+/gi, '<url>').slice(0, 300));
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
