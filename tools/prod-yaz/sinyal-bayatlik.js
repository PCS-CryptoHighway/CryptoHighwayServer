// SİNYAL BAYATLIK ÖLÇÜMÜ — CANLI, SALT OKUR (2026-09-21 · hüküm 21.306)
//
//   sunucuda:  cd /home/ubuntu/CryptoHighwayServer \
//              && set -a && . ./.env && set +a \
//              && node tools/prod-yaz/sinyal-bayatlik.js
//
// ═══ NEDEN VAR ═══════════════════════════════════════════════════════════
// Sinyal içeriği GERÇEK piyasa verisinden türüyor — ama tek seferlik yazılıyor.
// 2026-09-21 ölçümünde canlı sinyal 11 GÜNLÜK bir kareden geliyordu ve ekranda
// BEARISH/SHORT yazarken piyasa aynı formülle BULLISH/LONG diyordu. Hüküm
// TERSİNE dönmüştü ve o donmuş SHORT 12 kez işletilmişti.
//
// Bu araç o soruyu her seferinde elle kurmak zorunda kalmadan sorar:
//   "ekranda duran hüküm, BUGÜNÜN verisiyle aynı hükmü verir miydi?"
//
// ⚠ SAYI ELLE TUTULMAZ: sepet ağırlıkları sinyalin KENDİ `assets` satırlarından
//   okunur. Elle yazılan bir 50/30/20 sessizce çürür ve araç yanlış şeyi ölçer.
// ⚠ Hiçbir şey YAZMAZ; sır basmaz (yalnız fiyat ve hüküm).
//
// ═══ TÜRETME KURALI ══════════════════════════════════════════════════════
// `scripts/uret-mission-korpusu.ts` başlığındaki kuralın AYNISI:
//   k = clamp(%1s / 1) · o = clamp(%24s / 5) · u = clamp(%7g / 15)
//   BLEND = (k + o + u) / 3      (güncel sinyal BLEND merceğidir)
//   eşik ±0.15 → piyasa/trend/yön hükümleri
const { PrismaClient } = require('@prisma/client');
const https = require('https');

const prisma = new PrismaClient();
const ESIK = 0.15;

/** Sunucudaki sembol → CoinGecko kimliği. Kapsam: ILAN_EDILEN_COINLER (3). */
const KIMLIK = { BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana' };

const kirp = (x) => Math.max(-1, Math.min(1, x));
const hukum = (d, arti, eksi, orta) => (d >= ESIK ? arti : d <= -ESIK ? eksi : orta);

function getJson(url) {
  return new Promise((coz, red) => {
    https
      .get(url, { headers: { 'User-Agent': 'chw-sinyal-bayatlik' } }, (r) => {
        let g = '';
        r.on('data', (p) => (g += p));
        r.on('end', () => {
          try {
            coz(JSON.parse(g));
          } catch (e) {
            red(new Error(`JSON çözülemedi (HTTP ${r.statusCode})`));
          }
        });
      })
      .on('error', red);
  });
}

(async () => {
  const sinyal = await prisma.mission.findFirst({
    orderBy: { createdAt: 'desc' },
    include: { assets: { orderBy: { percentage: 'desc' } } },
  });
  if (!sinyal) {
    console.log('🔴 SİNYAL YOK — ölçülemedi (boş küme bir başarı değildir).');
    await prisma.$disconnect();
    process.exit(1);
  }

  const yas = (Date.now() - sinyal.createdAt.getTime()) / 36e5;
  console.log('── EKRANDA DURAN ──');
  console.log(`  kimlik      : ${sinyal.id}`);
  console.log(`  yazıldı     : ${sinyal.createdAt.toISOString()}  (${yas.toFixed(1)} saat önce)`);
  console.log(`  güncellendi : ${sinyal.updatedAt.toISOString()}  ⚠ sayaç da bunu ilerletir`);
  console.log(`  sayaçlar    : execute ${sinyal.executeCount} · tepki ${sinyal.reactionCount}`);
  console.log(
    `  hüküm       : ${sinyal.currentMarket} · ${sinyal.marketTrend} · yön ${sinyal.truePositionLabel || '—'}`,
  );
  console.log(
    `  ölçüler     : trend ${sinyal.trendValue} · mtpi ${sinyal.mtpiValue} · ltpi ${sinyal.ltpiValue}`,
  );
  console.log(`  sepet       : ${sinyal.assets.map((a) => `${a.symbol} %${a.percentage}`).join(', ')}`);

  // Sepeti sinyalin KENDİ satırlarından kur (BTCUSD/BTC/btc hepsi çözülür).
  const sepet = [];
  const cozulmeyen = [];
  for (const a of sinyal.assets) {
    const kok = String(a.symbol).toUpperCase().replace(/(USDT|USDC|USD)$/, '');
    if (KIMLIK[kok]) sepet.push({ id: KIMLIK[kok], pay: Number(a.percentage) / 100, sembol: kok });
    else cozulmeyen.push(a.symbol); // nakit (USDT) ya da kapsam dışı sembol
  }
  const toplamPay = sepet.reduce((t, s) => t + s.pay, 0);
  if (toplamPay === 0) {
    console.log('\n🔴 SEPETTE FİYATI OLAN SEMBOL YOK (hepsi nakit/kapsam dışı) — karşılaştırma ANLAMSIZ.');
    await prisma.$disconnect();
    return;
  }
  if (cozulmeyen.length) console.log(`  (fiyat akışı dışı: ${cozulmeyen.join(', ')})`);

  const veri = await getJson(
    'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=' +
      [...new Set(sepet.map((s) => s.id))].join(',') +
      '&price_change_percentage=1h,24h,7d',
  );
  const pay = Object.fromEntries(veri.map((c) => [c.id, c]));

  let s1 = 0;
  let s24 = 0;
  let s7 = 0;
  for (const s of sepet) {
    const c = pay[s.id];
    if (!c) {
      console.log(`\n🔴 ${s.sembol} için fiyat gelmedi — ölçüm EKSİK, hüküm verilmez.`);
      await prisma.$disconnect();
      process.exit(1);
    }
    s1 += c.price_change_percentage_1h_in_currency * s.pay;
    s24 += c.price_change_percentage_24h_in_currency * s.pay;
    s7 += c.price_change_percentage_7d_in_currency * s.pay;
  }

  const k = kirp(s1 / 1);
  const o = kirp(s24 / 5);
  const u = kirp(s7 / 15);
  const blend = (k + o + u) / 3;

  console.log('\n── BUGÜN (canlı fiyat, AYNI formül) ──');
  for (const s of sepet) {
    const c = pay[s.id];
    console.log(
      `  ${s.sembol.padEnd(4)} $${c.current_price.toLocaleString('en-US')}   ` +
        `1s ${c.price_change_percentage_1h_in_currency.toFixed(2)}%  ` +
        `24s ${c.price_change_percentage_24h_in_currency.toFixed(2)}%  ` +
        `7g ${c.price_change_percentage_7d_in_currency.toFixed(2)}%`,
    );
  }
  console.log(`  sepet → 1s ${s1.toFixed(2)}%  24s ${s24.toFixed(2)}%  7g ${s7.toFixed(2)}%`);
  const bugunPiyasa = hukum(o, 'BULLISH', 'BEARISH', 'NEUTRAL');
  const bugunTrend = hukum(u, 'UPTREND', 'DOWNTREND', 'SIDEWAYS');
  const bugunYon = hukum(blend, 'LONG', 'SHORT', 'YOK');
  console.log(`  hüküm → ${bugunPiyasa} · ${bugunTrend} · yön ${bugunYon}   (BLEND ${blend.toFixed(2)})`);

  const sapma = [
    sinyal.currentMarket !== bugunPiyasa ? `piyasa ${sinyal.currentMarket}→${bugunPiyasa}` : null,
    sinyal.marketTrend !== bugunTrend ? `trend ${sinyal.marketTrend}→${bugunTrend}` : null,
    (sinyal.truePositionLabel || 'YOK') !== bugunYon
      ? `yön ${sinyal.truePositionLabel || 'YOK'}→${bugunYon}`
      : null,
  ].filter(Boolean);

  console.log('\n── KARAR ──');
  if (sapma.length === 0) {
    console.log(`  ✓ hüküm hâlâ aynı (kare ${yas.toFixed(1)} saatlik ama sonucu değiştirmiyor)`);
  } else {
    console.log(`  🔴 HÜKÜM DEĞİŞMİŞ: ${sapma.join(' · ')}`);
    console.log(`     Oyuncu ${yas.toFixed(1)} saatlik bir karenin hükmünü görüyor.`);
    if (sinyal.executeCount > 0) {
      console.log(`     ⚠ Ve bu hüküm ${sinyal.executeCount} kez işletilmiş.`);
    }
  }
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error('HATA:', e.message);
  await prisma.$disconnect();
  process.exit(1);
});
