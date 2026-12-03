// SEZON 4 HAZIRLIK — CANLI DURUM · SALT OKUR (2026-12-03 · kol S-sezon). Hiçbir satır YAZMAZ.
//
// Esas: `asc-gonderim-kapisi` 36a5466 `tools/prod-yaz/sezon-durumu.js`. Farkı:
//   · BÜTÜN okumalar TEK bir `SET TRANSACTION READ ONLY` işleminin içinde —
//     bir yazım denemesi Postgres'te "read-only transaction" hatasıyla düşer;
//     `SHOW transaction_read_only` çıktının ilk satırında kanıt olarak basılır.
//   · Sezon 3'ün KADEME tablosu tam basılır (Sezon 4 betiği onu kopyalar;
//     "S3 ile aynı yapı" iddiası canlıyla karşılaştırılır).
//   · "2X HIGHWAY PASS XP" (DOUBLE_YIELD) etkinliği + bayraklar + katalog.
//
// Kişisel veri YOK: kullanıcı tablosu okunmaz; ilerleme/claim/katılım yalnız
// SAYI; kimlikler 8 karaktere kısaltılır; bayrak `payload`ı (izin listesi
// kimlik taşıyabilir) basılmaz, yalnız VAR/YOK.
//
// Koşum (Mac'ten):
//   ssh -i ~/.ssh/cryptohighway-server.pem ubuntu@api.cryptohighway.app \
//     "cd /home/ubuntu/CryptoHighwayServer && node -" < tools/prod-yaz/sezon-4-durum-oku.js
const { PrismaClient } = require('@prisma/client');

const kisa = (id) => String(id).slice(0, 8);
const temizle = (m) => String(m).replace(/postgres(ql)?:\/\/\S+/gi, '<url>').slice(0, 300);
const itemleri = (j) => (Array.isArray(j) ? j : []);

(async () => {
  const p = new PrismaClient();
  try {
    await p.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        const ro = await tx.$queryRawUnsafe('SHOW transaction_read_only');
        const simdi = new Date();
        console.log(`ŞİMDİ ${simdi.toISOString()} · işlem salt-okur: ${ro && ro[0] ? ro[0].transaction_read_only : '?'}`);

        // ── 1 · SEZONLAR ─────────────────────────────────────────────────
        const sezonlar = await tx.seasonDefinition.findMany({ orderBy: { startsAt: 'desc' } });
        console.log(`\nSEZON SAYISI ${sezonlar.length}`);
        for (const s of sezonlar.slice(0, 3)) {
          const tiers = await tx.seasonRewardTier.findMany({
            where: { seasonId: s.id },
            select: { track: true, deltaGold: true, itemsJson: true },
          });
          const ozet = (track) => {
            const t = tiers.filter((x) => x.track === track);
            return {
              kademe: t.length,
              gold: t.reduce((a, x) => a + x.deltaGold, 0),
              itemli: t.filter((x) => itemleri(x.itemsJson).length > 0).length,
            };
          };
          const pencere = s.startsAt <= simdi && s.endsAt > simdi ? 'PENCERE İÇİNDE' : s.endsAt <= simdi ? 'bitti' : 'gelecek';
          console.log('SEZON ' + JSON.stringify({
            id: kisa(s.id),
            code: s.code,
            title: s.title,
            status: s.status,
            active: s.active,
            startsAt: s.startsAt,
            endsAt: s.endsAt,
            pencere,
            xpPerTier: s.xpPerTier,
            maxTier: s.maxTier,
            premiumPackKeyVar: s.premiumPackKey != null,
            premiumPackKey: s.premiumPackKey,
            FREE: ozet('FREE'),
            PREMIUM: ozet('PREMIUM'),
            ilerleme: await tx.userSeasonProgress.count({ where: { seasonId: s.id } }),
            premiumSahibi: await tx.userSeasonProgress.count({ where: { seasonId: s.id, premium: true } }),
            claim: await tx.userSeasonRewardClaim.count({ where: { seasonId: s.id } }),
          }));
        }

        const gorunen = await tx.seasonDefinition.findMany({
          where: { status: 'ACTIVE', active: true, startsAt: { lte: simdi }, endsAt: { gt: simdi } },
          select: { code: true },
        });
        const takvimde = await tx.seasonDefinition.findMany({
          where: { startsAt: { lte: simdi }, endsAt: { gt: simdi } },
          select: { code: true, status: true, active: true },
        });
        const planli = await tx.seasonDefinition.findMany({
          where: { status: 'SCHEDULED' },
          select: { code: true, active: true, startsAt: true },
        });
        const s4 = await tx.seasonDefinition.findUnique({ where: { code: 'season_4' }, select: { id: true, status: true } });
        console.log(`\nOYUNCUYA GÖRÜNEN SEZON (dört kapı): ${gorunen.map((s) => s.code).join(', ') || 'YOK'}`);
        console.log(`TAKVİME GÖRE PENCERESİ AÇIK SEZON (durum/bayrak bakmadan): ${JSON.stringify(takvimde)}`);
        console.log(`SCHEDULED SEZON: ${JSON.stringify(planli)}`);
        console.log(`season_4 SATIRI: ${s4 ? `VAR (${kisa(s4.id)} ${s4.status})` : 'YOK'}`);

        // ── 2 · HXP İZİ: Sezon 3'ten sonra HXP yazıldı mı ───────────────
        const s3 = sezonlar.find((s) => s.code === 'season_3');
        const sonXp = await tx.seasonXpEvent.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
        console.log(`\nHXP · son SeasonXpEvent: ${sonXp ? sonXp.createdAt.toISOString() : 'YOK'}` +
          (s3 ? ` · season_3 bitişinden SONRA yazılan: ${await tx.seasonXpEvent.count({ where: { createdAt: { gt: s3.endsAt } } })}` : ''));

        // ── 3 · SEZON 3 KADEME TABLOSU (Sezon 4'ün kopyalayacağı yapı) ──
        if (s3) {
          const t3 = await tx.seasonRewardTier.findMany({
            where: { seasonId: s3.id },
            orderBy: [{ tier: 'asc' }, { track: 'asc' }],
            select: { tier: true, track: true, deltaGold: true, itemsJson: true },
          });
          console.log(`\nS3_KADEMELER ${JSON.stringify(t3.map((t) => [t.tier, t.track, t.deltaGold, itemleri(t.itemsJson)]))}`);
          const kodlar = [...new Set(t3.flatMap((t) => itemleri(t.itemsJson).map((i) => i.itemCode)))].sort();
          const katalog = await tx.item.findMany({
            where: { itemCode: { in: kodlar } },
            select: { itemCode: true, status: true, name: true },
            orderBy: { itemCode: 'asc' },
          });
          console.log(`S3 ITEM KODLARI ${kodlar.length} · katalogda ${katalog.length}`);
          for (const k of katalog) console.log(`  ITEM ${k.itemCode} status=${k.status} ad=${k.name}`);
          const eksik = kodlar.filter((k) => !katalog.some((c) => c.itemCode === k));
          console.log(`  KATALOGDA OLMAYAN: ${eksik.join(', ') || 'YOK'}`);
        }

        // ── 4 · "2X HIGHWAY PASS XP" (DOUBLE_YIELD) ─────────────────────
        const acikSezonlar = await tx.seasonDefinition.findMany({
          where: { active: true },
          select: { code: true, startsAt: true, endsAt: true },
        });
        const dy = await tx.liveEvent.findMany({
          where: { type: 'DOUBLE_YIELD' },
          orderBy: { startsAt: 'desc' },
          take: 8,
          select: { id: true, code: true, title: true, status: true, active: true, startsAt: true, endsAt: true, createdAt: true },
        });
        console.log(`\nDOUBLE_YIELD SATIR SAYISI ${await tx.liveEvent.count({ where: { type: 'DOUBLE_YIELD' } })}`);
        for (const e of dy) {
          const kesisen = acikSezonlar.filter((s) => s.startsAt < e.endsAt && s.endsAt > e.startsAt).map((s) => s.code);
          console.log('DY ' + JSON.stringify({
            id: kisa(e.id), code: e.code, title: e.title, status: e.status, active: e.active,
            startsAt: e.startsAt, endsAt: e.endsAt, createdAt: e.createdAt,
            penceresiyleKesisenAcikSezon: kesisen,
          }));
        }
        console.log(`DY katılım satırı ${await tx.userLiveEventEntry.count({ where: { event: { type: 'DOUBLE_YIELD' } } })}` +
          ` · DY'ye etiketli kervan satırı ${await tx.caravanItem.count({ where: { liveEvent: { type: 'DOUBLE_YIELD' } } })}`);
        const acikEtkinlik = await tx.liveEvent.findMany({
          where: { status: { not: 'ENDED' } },
          orderBy: { startsAt: 'asc' },
          select: { code: true, type: true, title: true, status: true, active: true, startsAt: true, endsAt: true },
        });
        console.log(`ENDED OLMAYAN ETKİNLİK ${acikEtkinlik.length}: ${JSON.stringify(acikEtkinlik)}`);

        // ── 5 · BAYRAKLAR (payload basılmaz) ────────────────────────────
        const bayraklar = await tx.featureFlag.findMany({
          where: { key: { in: ['SEASON_ENABLED', 'EVENTS_ENABLED', 'ORDERS_ENABLED'] } },
          select: { key: true, enabled: true, rolloutPercent: true, payload: true },
          orderBy: { key: 'asc' },
        });
        console.log('\nBAYRAK ' + JSON.stringify(bayraklar.map((b) => ({ key: b.key, enabled: b.enabled, rollout: b.rolloutPercent, payloadVar: b.payload != null }))));

        // ── 6 · PREMIUM ZİNCİRİ (paket + Apple ürünü) ───────────────────
        const paketler = await tx.packDefinition.findMany({
          where: { key: { endsWith: '__premium_pass' } },
          select: { key: true, active: true, appleProductId: true, priceUsd: true },
          orderBy: { key: 'asc' },
        });
        const urunler = await tx.storeProduct.findMany({
          where: { appleProductId: { contains: 'hpremium' } },
          select: { appleProductId: true, status: true, productType: true, defaultPrice: true },
          orderBy: { appleProductId: 'asc' },
        });
        console.log('PAKET ' + JSON.stringify(paketler));
        console.log('ÜRÜN ' + JSON.stringify(urunler));
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  } finally {
    await p.$disconnect();
  }
})().catch((e) => {
  console.error('HATA', temizle(e && e.message ? e.message : e));
  process.exit(1);
});
