// Bildirim kalıplarının SONUNDAKİ "Simulated." / "Simülasyon." damgasını siler — 5 kalıp × (taban + 2 dil) = 15 satır.
// Varsayılan KURU koşu (READ ONLY işlem). UYGULA=1 yazar; beklenen 15 satır tutmazsa işlem geri alınır (throw).
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
const UYGULA = process.env.UYGULA === '1';
const ANAHTARLAR = ['trade_order_filled', 'trade_position_closed', 'trade_position_opened', 'trade_sl_hit', 'trade_tp_hit'];
const sil = (s) => s.replace(/\s*(Simulated|Simülasyon)\.\s*$/, '');
(async () => {
  const r = await p.$transaction(async (tx) => {
    if (!UYGULA) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const t = await tx.notificationTemplate.findMany({ where: { key: { in: ANAHTARLAR } }, include: { variants: true }, orderBy: { key: 'asc' } });
    if (t.length !== ANAHTARLAR.length) throw new Error(`beklenen ${ANAHTARLAR.length} kalıp, bulunan ${t.length}`);
    const d = [];
    for (const x of t) {
      if (sil(x.body) !== x.body) d.push({ tablo: 'taban', id: x.id, key: x.key, dil: 'taban', eski: x.body, yeni: sil(x.body) });
      for (const v of x.variants) if (sil(v.body) !== v.body) d.push({ tablo: 'varyant', id: v.id, key: x.key, dil: v.locale, eski: v.body, yeni: sil(v.body) });
    }
    if (UYGULA) {
      if (d.length !== 15) throw new Error(`beklenen 15 satır, bulunan ${d.length} — hiçbir şey yazılmadı`);
      let n = 0;
      for (const x of d) {
        // karşılaştır-ve-yaz: bu arada metin değiştiyse o satır sayılmaz → sayı tutmaz → geri alınır
        const u = x.tablo === 'taban'
          ? await tx.notificationTemplate.updateMany({ where: { id: x.id, body: x.eski }, data: { body: x.yeni } })
          : await tx.templateVariant.updateMany({ where: { id: x.id, body: x.eski }, data: { body: x.yeni } });
        n += u.count;
      }
      if (n !== 15) throw new Error(`beklenen 15 yazım, gerçekleşen ${n} — işlem geri alındı`);
    }
    return { adet: d.length, d };
  }, { timeout: 30000 });
  console.log(UYGULA ? '== YAZILDI ==' : '== KURU KOŞU — hiçbir şey yazılmadı ==', '· satır:', r.adet);
  for (const x of r.d) console.log(`  ${x.key} [${x.dil}]\n     − ${x.eski}\n     + ${x.yeni}`);
  await p.$disconnect();
})().catch(async (e) => { console.error('HATA', e.message.split('\n')[0]); await p.$disconnect(); process.exit(1); });
