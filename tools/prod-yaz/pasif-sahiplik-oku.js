// PASİF SAHİPLİĞİ + LFA HASAT SAYIMI — CANLI, SALT OKUR (2026-10-08). Hiçbir satır YAZMAZ.
// Yalnız TOPLAM sayı basar: kullanıcı kimliği / e-posta / ad BASMAZ.
//
// Koşum (Mac'ten):
//   ssh -i ~/.ssh/cryptohighway-server.pem ubuntu@api.cryptohighway.app \
//     'cd /home/ubuntu/CryptoHighwayServer && set -a && . ./.env && set +a && node -' \
//     < tools/prod-yaz/pasif-sahiplik-oku.js
//
// ⚠ ÖLÇÜM SINIRI (kodda görüldü, lfa.service.ts handleActionInner): hasat ödemesi
//   MemoryCoreTransaction'a referenceType='LFA_ULTIMATE' ile BONUSLU tutar olarak yazılır;
//   ham ödül ve ULTIMATE_MASTER bonus payı HİÇBİR YERDE saklanmaz (meta boş, açıklamadaki
//   "combo consumed" sayısı da bonuslu tutardır). Ödeme anındaki kuşanım/pasif de
//   tarihlenmez. Bu yüzden bonusa dair sayılar BUGÜNKÜ kuşanım+pasife göre TAHMİNDİR.
const fs = require('fs');
const KOK = '/home/ubuntu/CryptoHighwayServer';
const prisma = require(KOK + '/dist/core/config/db').default;
const { calculateItemStats } = require(KOK + '/dist/features/items/item.blueprint');

const yuzdelik = (dizi, p) => {
  if (!dizi.length) return null;
  const s = [...dizi].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const bonusYuzde = (kod, seviye) => (kod === 'ULTIMATE_MASTER' ? (calculateItemStats(kod, seviye)?.usdMultiplier || 0) : 0);

(async () => {
  const canliKod = fs.readFileSync(KOK + '/dist/features/lfa/lfa.service.js', 'utf8');
  const out = { bonusKoduCanlida: canliKod.includes('p1xBonusPercent') };

  // 1 · UserBadge
  const rozetler = await prisma.userBadge.findMany({ select: { userId: true, slot: true, paragon: true, selectedPassive: true } });
  out.rozetSatiri = rozetler.length;
  const pasifli = rozetler.filter(r => r.selectedPassive);
  out.pasifDolu = pasifli.length;
  const dag = {};
  for (const r of pasifli) { const k = `slot${r.slot}:${r.selectedPassive}`; dag[k] = (dag[k] || 0) + 1; }
  out.pasifDagilimi = dag;

  // 2 · SAHİPSİZ PASİF — pasif eşyası kullanıcıda quantity>0 YOK
  const sahiplik = await prisma.userItem.findMany({
    where: { quantity: { gt: 0 }, userId: { in: [...new Set(pasifli.map(r => r.userId))] } },
    select: { userId: true, item: { select: { itemCode: true } } },
  });
  const sahip = new Set(sahiplik.map(s => `${s.userId}|${s.item.itemCode}`));
  const sahipsiz = pasifli.filter(r => !sahip.has(`${r.userId}|${r.selectedPassive}`));
  const sDag = {};
  for (const r of sahipsiz) { const k = `slot${r.slot}:${r.selectedPassive}`; sDag[k] = (sDag[k] || 0) + 1; }
  out.sahipsizPasif = sahipsiz.length;
  out.sahipsizPasifDagilimi = sDag;
  const sahipsizKullanici = new Set(sahipsiz.map(r => r.userId));

  // 3 · LFA'da ≥3 eşya kuşanmış kullanıcı
  const kusanim = await prisma.userItemEquipment.findMany({
    where: { gameSlug: 'lfa' },
    select: { userId: true, userItem: { select: { level: true, item: { select: { itemCode: true } } } } },
  });
  const kusSay = {};
  for (const k of kusanim) kusSay[k.userId] = (kusSay[k.userId] || 0) + 1;
  out.lfaUcVeUstuKusanan = Object.values(kusSay).filter(n => n >= 3).length;

  // Bugünkü ULTIMATE_MASTER bonus yüzdesi (lfa.service getEquippedItemEffects'in aynası)
  const bonus = {};
  for (const k of kusanim) bonus[k.userId] = (bonus[k.userId] || 0) + bonusYuzde(k.userItem.item.itemCode, k.userItem.level ?? 0);
  for (const r of rozetler) {
    if (r.slot !== 1 || r.selectedPassive !== 'ULTIMATE_MASTER') continue;
    const zatenKusanili = kusanim.some(k => k.userId === r.userId && k.userItem.item.itemCode === 'ULTIMATE_MASTER');
    if (!zatenKusanili) bonus[r.userId] = (bonus[r.userId] || 0) + bonusYuzde('ULTIMATE_MASTER', r.paragon);
  }

  // 4 · Son 30 gün LFA hasat ödemeleri
  const esik = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const odemeler = await prisma.memoryCoreTransaction.findMany({
    where: { referenceType: 'LFA_ULTIMATE', createdAt: { gte: esik } },
    select: { amount: true, memoryCore: { select: { userId: true } } },
  });
  const tutarlar = odemeler.map(o => BigInt(o.amount.toFixed(0)));
  out.hasatOdemesi30g = odemeler.length;
  out.hasatOdeyenKullanici30g = new Set(odemeler.map(o => o.memoryCore.userId)).size;
  out.kayitliTutar_BONUSLU = {
    min: yuzdelik(tutarlar, 0.0001)?.toString() ?? null,
    medyan: yuzdelik(tutarlar, 50)?.toString() ?? null,
    p95: yuzdelik(tutarlar, 95)?.toString() ?? null,
    max: yuzdelik(tutarlar, 100)?.toString() ?? null,
    toplam: tutarlar.reduce((a, b) => a + b, 0n).toString(),
  };

  // Bonus TAHMİNİ: earned = floor(ham·(100+p)/100) ⇒ ham ≈ ceil(earned·100/(100+p))
  let bonusluAdet = 0, ekToplam = 0n, sahipsizEk = 0n, sahipsizAdet = 0;
  for (const o of odemeler) {
    const p = bonus[o.memoryCore.userId] || 0;
    if (p <= 0) continue;
    const kazanc = BigInt(o.amount.toFixed(0));
    const pay = 100n + BigInt(Math.round(p));
    const ham = (kazanc * 100n + pay - 1n) / pay;
    const ek = kazanc - ham;
    bonusluAdet += 1; ekToplam += ek;
    if (sahipsizKullanici.has(o.memoryCore.userId)) { sahipsizEk += ek; sahipsizAdet += 1; }
  }
  out.TAHMIN_bugunkuKusanimaGore = {
    bonusluOdemeAdedi: bonusluAdet,
    bonusEkToplam: ekToplam.toString(),
    sahipsizPasifliKullanicilarinOdemeAdedi: sahipsizAdet,
    sahipsizPasifliKullanicilarinEkToplami: sahipsizEk.toString(),
    bugunBonusuOlanKullanici: Object.values(bonus).filter(v => v > 0).length,
  };

  console.log('SAYIM', JSON.stringify(out, null, 1));
  await prisma.$disconnect();
  process.exit(0);
})().catch(e => { console.error('HATA', String(e && e.message ? e.message : e).slice(0, 300)); process.exit(1); });
