// 2 Aralık 2026 sinyal kaydı: açıklama BTC/ETH/SOL 50/30/20 anlatıyor, sepet %100 BTC. Metni sepete uydurur (rakam UYDURULMAZ: yanlış sepetin yüzde cümlesi çıkar).
// KURU varsayılan; UYGULA=1 yazar (2 satır: Mission.description + MISSION/tr/description). "updatedAt"e dokunulmaz.
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
const UYGULA = process.env.UYGULA === '1';
const ID = '4f4e34d5';
const ESKI_EN = 'BLEND lens on BTC/ETH/SOL 50/30/20. Basket-weighted change: 1h -0.19%, 24h -0.91%, 7d -4.20%. Direction: SHORT. 1h, 24h and 7d weigh equally.';
const YENI_EN = 'BLEND lens on BTC. Direction: SHORT. 1h, 24h and 7d weigh equally.';
const ESKI_TR = 'BTC/ETH/SOL 50/30/20 üzerinde HARMAN merceği. Sepet ağırlıklı değişim: 1 saat -0.19%, 24 saat -0.91%, 7 gün -4.20%. Yön: SHORT. 1 saat, 24 saat ve 7 gün eşit ağırlıkta.';
const YENI_TR = 'BTC üzerinde HARMAN merceği. Yön: SHORT. 1 saat, 24 saat ve 7 gün eşit ağırlıkta.';
(async () => {
  const r = await p.$transaction(async (tx) => {
    if (!UYGULA) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const m = await tx.mission.findMany({ where: { id: { startsWith: ID } }, select: { id: true, description: true } });
    if (m.length !== 1 || m[0].description !== ESKI_EN) throw new Error('kayıt beklenen eski EN metniyle eşleşmiyor — hiçbir şey yazılmadı');
    const c = await tx.contentTranslation.findMany({ where: { entityType: 'MISSION', entityId: m[0].id, locale: 'tr', field: 'description' }, select: { id: true, value: true } });
    if (c.length !== 1 || c[0].value !== ESKI_TR) throw new Error('çeviri beklenen eski TR metniyle eşleşmiyor — hiçbir şey yazılmadı');
    let n = 0;
    if (UYGULA) {
      n += await tx.$executeRaw`UPDATE "Mission" SET description = ${YENI_EN} WHERE id = ${m[0].id} AND description = ${ESKI_EN}`;
      n += await tx.$executeRaw`UPDATE "ContentTranslation" SET value = ${YENI_TR} WHERE id = ${c[0].id} AND value = ${ESKI_TR}`;
      if (n !== 2) throw new Error(`beklenen 2 yazım, gerçekleşen ${n} — geri alındı`);
    }
    return { id: m[0].id, n };
  }, { timeout: 30000 });
  console.log(UYGULA ? '== YAZILDI ==' : '== KURU KOŞU ==', JSON.stringify(r));
  console.log('EN →', YENI_EN); console.log('TR →', YENI_TR);
  await p.$disconnect();
})().catch(async (e) => { console.error('HATA', e.message.split('\n')[0]); await p.$disconnect(); process.exit(1); });
