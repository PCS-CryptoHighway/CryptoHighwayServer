// Likidasyon bildirimindeki YANLIŞ para cümlesini siler (iade YOK): "Enerji Memory Core'a iade edildi." / "Energy returned to Memory Core."
// Varsayılan KURU koşu (READ ONLY). UYGULA=1 yazar; beklenen 3 satır tutmazsa işlem geri alınır.
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
const UYGULA = process.env.UYGULA === '1';
const sil = (s) => s.replace(/\s*Enerji Memory Core'a iade edildi\.\s*$/, '').replace(/\s*Energy returned to Memory Core\.\s*$/, '');
(async () => {
  const r = await p.$transaction(async (tx) => {
    if (!UYGULA) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const t = await tx.notificationTemplate.findUnique({ where: { key: 'mission_failed' }, include: { variants: true } });
    if (!t) throw new Error('mission_failed YOK');
    const d = [];
    if (sil(t.body) !== t.body) d.push({ tablo: 'taban', id: t.id, dil: 'taban', eski: t.body, yeni: sil(t.body) });
    for (const v of t.variants) if (sil(v.body) !== v.body) d.push({ tablo: 'varyant', id: v.id, dil: v.locale, eski: v.body, yeni: sil(v.body) });
    if (UYGULA) {
      if (d.length !== 3) throw new Error(`beklenen 3 satır, bulunan ${d.length} — hiçbir şey yazılmadı`);
      let n = 0;
      for (const x of d) n += (x.tablo === 'taban' ? await tx.notificationTemplate.updateMany({ where: { id: x.id, body: x.eski }, data: { body: x.yeni } }) : await tx.templateVariant.updateMany({ where: { id: x.id, body: x.eski }, data: { body: x.yeni } })).count;
      if (n !== 3) throw new Error(`beklenen 3 yazım, gerçekleşen ${n} — geri alındı`);
    }
    return d;
  }, { timeout: 30000 });
  console.log(UYGULA ? '== YAZILDI ==' : '== KURU KOŞU ==', r.length, 'satır'); for (const x of r) console.log(`  [${x.dil}] − ${x.eski}\n        + ${x.yeni}`);
  await p.$disconnect();
})().catch(async (e) => { console.error('HATA', e.message.split('\n')[0]); await p.$disconnect(); process.exit(1); });
