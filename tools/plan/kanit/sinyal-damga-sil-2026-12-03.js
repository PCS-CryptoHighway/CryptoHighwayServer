// Sinyal kayıtlarının SONUNDAKİ damga cümlesini siler (EN Mission.description + TR ContentTranslation MISSION/description).
// Varsayılan KURU koşu (READ ONLY işlem). UYGULA=1 yazar; BEKLENEN=<satır> ile toplam satır sayısı tutmazsa geri alınır.
// "updatedAt"e BİLEREK dokunulmaz (ham SQL): sinyalin tarihi/sırası değişmesin.
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
const UYGULA = process.env.UYGULA === '1';
const BEKLENEN = Number(process.env.BEKLENEN || 0);
const EN = /\s*Simulated market on public price data\.\s*$/;
const TR = /\s*Halka açık fiyat verisi üzerinde simüle piyasa\.\s*$/;
(async () => {
  const r = await p.$transaction(async (tx) => {
    if (!UYGULA) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const m = await tx.$queryRawUnsafe(`SELECT id, description FROM "Mission" WHERE description ~ 'Simulated market on public price data'`);
    const c = await tx.$queryRawUnsafe(`SELECT id, value FROM "ContentTranslation" WHERE "entityType"::text='MISSION' AND locale='tr' AND field='description' AND value ~ 'simüle piyasa'`);
    const en = m.filter((x) => EN.test(x.description)).map((x) => ({ id: x.id, eski: x.description, yeni: x.description.replace(EN, '') }));
    const tr = c.filter((x) => TR.test(x.value)).map((x) => ({ id: x.id, eski: x.value, yeni: x.value.replace(TR, '') }));
    const uymayan = { en: m.length - en.length, tr: c.length - tr.length };
    let yazilan = 0;
    if (UYGULA) {
      const toplam = en.length + tr.length;
      if (uymayan.en || uymayan.tr) throw new Error(`cümle sonda değil: en ${uymayan.en}, tr ${uymayan.tr} — hiçbir şey yazılmadı`);
      if (!BEKLENEN || toplam !== BEKLENEN) throw new Error(`beklenen ${BEKLENEN} satır, bulunan ${toplam} — hiçbir şey yazılmadı`);
      for (const x of en) yazilan += await tx.$executeRaw`UPDATE "Mission" SET description = ${x.yeni} WHERE id = ${x.id} AND description = ${x.eski}`;
      for (const x of tr) yazilan += await tx.$executeRaw`UPDATE "ContentTranslation" SET value = ${x.yeni} WHERE id = ${x.id} AND value = ${x.eski}`;
      if (yazilan !== toplam) throw new Error(`beklenen ${toplam} yazım, gerçekleşen ${yazilan} — işlem geri alındı`);
    }
    return { en, tr, uymayan, yazilan };
  }, { timeout: 60000 });
  const cikti = { kuru: !UYGULA, en: r.en.length, tr: r.tr.length, uymayan: r.uymayan, yazilan: r.yazilan };
  console.error(JSON.stringify(cikti));
  // yedek (yalnız kuru koşuda stdout): id + eski metin — kişi verisi yok
  if (!UYGULA) console.log(JSON.stringify({ cikti, en: r.en.map((x) => ({ id: x.id, eski: x.eski })), tr: r.tr.map((x) => ({ id: x.id, eski: x.eski })), ornek: { en: r.en[0]?.yeni?.slice(-120), tr: r.tr[0]?.yeni?.slice(-120) } }));
  await p.$disconnect();
})().catch(async (e) => { console.error('HATA', e.message.split('\n')[0]); await p.$disconnect(); process.exit(1); });
