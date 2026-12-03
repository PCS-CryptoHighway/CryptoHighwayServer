// SERİ ÖDÜLÜ KAYBI SAYIMI — SALT OKUR (2026-12-03 · kol S-seri). Hiçbir satır YAZMAZ.
//
// Kusur (mission.progress.service.ts › recordActivity, fix/seri-odulu-ilk-yurutme
// öncesi): günün ilk kaydı REACTION (sinyal Uygula · elle kapatma · Daily Challenge)
// olunca aynı günün ilk LFA zinciri "aynı gün" dalına düşüyor, günlük seri P1X'i
// (seri × 1000) o gün HİÇ ödenmiyordu.
//
// Ölçüt (kolun tanımı): o gün EXECUTE var + `streak-daily:<user>:<gün>` ödül satırı YOK
// + o gün ödüle uygun. "O gün uygun" telafi betiğiyle TEK kuraldır:
//   src/features/mission/seri-odulu-gun-kurali.ts › seriGunuUygunlugu + ilkZincirAni
//   (bot değil · ödül predikatı · o günün İLK ZİNCİRİNDE bağlıydı — zincir anı linkedAt'ten
//   SONRA; gün sınırı DEĞİL). Kural burada YENİDEN YAZILMAZ, dist'ten okunur (2026-12-03
//   onarımı: iki betik aynı boşluğu ayrı ayrı taşıyordu — aynı gün önce oynayıp sonra
//   bağlanan misafiri "uygun" sayıyorlardı).
//   · "o gün EXECUTE var" = LfaLeaderboard DAILY satırı (periodStart = gün, playCount ≥ 1).
//     LFA soketinde sıralama işi ile recordActivity('EXECUTE') AYNI dalda (bayraksız koşu)
//     atılır. Vekil olduğu için bugün için `dailyChainCount` ile ÇAPRAZ doğrulanır.
//   · Tutar tahmini = o günkü seri × 1000; o günkü seri = currentStreak − (lastActive − gün)
//     yalnız seri o günden bugüne kırılmadıysa (sonuç ≥ 1). Aksi "tutar belirsiz".
// Kimlik/ad/e-posta BASILMAZ — yalnız sayı ve toplam.
// ⚠ Vakum koruması: incelenen satır sayıları DAİMA basılır ("0 kayıp" ile "hiç satır
//   okunmadı" aynı çıktı olamaz). Okuma kipi işlem içinde ÖLÇÜLÜR (transaction_read_only).
//
// Koşum: ssh … 'cd /home/ubuntu/CryptoHighwayServer && node -' < tools/prod-yaz/seri-odulu-kayip-oku.js
//   ⚠ Kural dist'ten okunduğu için bu sürüm, kuralı taşıyan deploy'dan SONRA koşar; önce
//   koşulursa `require` BAĞIRIR (Cannot find module) — eski kurala sessiz düşüş yok.
// Pencere: SERI_BAS (varsayılan 2026-12-02) → şimdi. Bağlam penceresi: BAGLAM_BAS → SERI_BAS.
const prisma = require('/home/ubuntu/CryptoHighwayServer/dist/core/config/db').default;
const { seriGunuUygunlugu, ilkZincirAni } = require('/home/ubuntu/CryptoHighwayServer/dist/features/mission/seri-odulu-gun-kurali');

const SERI_BAS = new Date(process.env.SERI_BAS || '2026-12-02T00:00:00.000Z');
// EconomyMutation STREAK_DAILY_REWARD izi 2026-08-21'de doğdu (fasad); öncesi ölçülemez.
const BAGLAM_BAS = new Date(process.env.BAGLAM_BAS || '2026-08-22T00:00:00.000Z');
const GUN = 86_400_000;
const gunAnahtari = d => d.toISOString().slice(0, 10);
const utcGece = d => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

function seriTahmini(p, gun) {
  if (!p || !p.lastActiveDate) return null;
  const k = Math.round((utcGece(p.lastActiveDate).getTime() - gun.getTime()) / GUN);
  if (k < 0) return null;
  const s = p.currentStreak - k;
  return s >= 1 ? s : null;
}

async function pencereSay(tx, bas, bit, etiket, kisaAyrinti) {
  const lfa = await tx.lfaLeaderboard.findMany({
    where: { periodType: 'DAILY', periodStart: { gte: bas, lt: bit }, playCount: { gte: 1 } },
    // createdAt + bestScoredAt: o günün ilk zincir anı (`ilkZincirAni`) bu ikisinden okunur.
    select: { userId: true, periodStart: true, createdAt: true, bestScoredAt: true },
  });
  const oduller = await tx.economyMutation.findMany({
    where: {
      kind: 'STREAK_DAILY_REWARD',
      idempotencyKey: { startsWith: 'streak-daily:' },
      createdAt: { gte: new Date(bas.getTime() - GUN), lt: new Date(bit.getTime() + GUN) },
    },
    select: { idempotencyKey: true, userId: true },
  });
  const odenmis = new Set(oduller.map(o => o.idempotencyKey));
  const kullaniciIdleri = [...new Set(lfa.map(r => r.userId))];
  const kullanicilar = new Map();
  const ilerlemeler = new Map();
  const cekirdekler = new Set();
  for (let i = 0; i < kullaniciIdleri.length; i += 500) {
    const dilim = kullaniciIdleri.slice(i, i + 500);
    for (const u of await tx.user.findMany({
      where: { id: { in: dilim } },
      select: { id: true, isBot: true, isGuest: true, linkedAt: true, isVerified: true },
    })) kullanicilar.set(u.id, u);
    for (const p of await tx.userMissionProgress.findMany({
      where: { userId: { in: dilim } },
      select: { userId: true, currentStreak: true, lastActiveDate: true, dailyChainCount: true, dailyChainDate: true, lastSignalSealDate: true },
    })) ilerlemeler.set(p.userId, p);
    for (const m of await tx.memoryCore.findMany({ where: { userId: { in: dilim } }, select: { userId: true } })) cekirdekler.add(m.userId);
  }

  const gunler = new Map();
  const kayiplar = [];
  for (const r of lfa) {
    const gun = utcGece(r.periodStart);
    const g = gunAnahtari(gun);
    if (!gunler.has(g)) gunler.set(g, { zincirli: 0, odenmis: 0, kayip: 0, uygunsuz: {}, cekirdeksiz: 0, tutar: 0, belirsiz: 0 });
    const s = gunler.get(g);
    s.zincirli += 1;
    if (odenmis.has(`streak-daily:${r.userId}:${g}`)) { s.odenmis += 1; continue; }
    const zincirAni = ilkZincirAni(r);
    const sebep = seriGunuUygunlugu(kullanicilar.get(r.userId), zincirAni);
    if (sebep) { s.uygunsuz[sebep] = (s.uygunsuz[sebep] || 0) + 1; continue; }
    if (!cekirdekler.has(r.userId)) { s.cekirdeksiz += 1; continue; }
    s.kayip += 1;
    const seri = seriTahmini(ilerlemeler.get(r.userId), gun);
    if (seri == null) s.belirsiz += 1; else s.tutar += seri * 1000;
    kayiplar.push({ userId: r.userId, gun, seri, ilkZincir: zincirAni });
  }
  // Tutarlılık: ödül satırı olup LFA günlük satırı OLMAYAN (vekilin kaçırdığı) gün sayısı.
  const lfaAnahtarlari = new Set(lfa.map(r => `streak-daily:${r.userId}:${gunAnahtari(utcGece(r.periodStart))}`));
  const vekilKacirdi = oduller.filter(o => {
    const gun = o.idempotencyKey.split(':').pop();
    return gun >= gunAnahtari(bas) && gun < gunAnahtari(bit) && !lfaAnahtarlari.has(o.idempotencyKey);
  }).length;

  console.log(`\n== ${etiket} · ${gunAnahtari(bas)} → ${gunAnahtari(new Date(bit.getTime() - 1))}`);
  console.log(`[vakum] LFA günlük satırı ${lfa.length} · oyuncu ${kullaniciIdleri.length} · STREAK_DAILY_REWARD satırı ${oduller.length} · ödüllü ama LFA günlük satırı yok ${vekilKacirdi}`);
  let topKayip = 0, topTutar = 0, topBelirsiz = 0, topZincirli = 0, topOdenmis = 0;
  const sirali = [...gunler.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [g, s] of sirali) {
    topKayip += s.kayip; topTutar += s.tutar; topBelirsiz += s.belirsiz; topZincirli += s.zincirli; topOdenmis += s.odenmis;
    if (kisaAyrinti) {
      console.log(`  ${g}: zincirli ${s.zincirli} · ödenmiş ${s.odenmis} · ÖDENMEMİŞ-UYGUN ${s.kayip} (tutar tahmini ${s.tutar.toLocaleString('tr-TR')} P1X, tutarı belirsiz ${s.belirsiz}) · uygunsuz ${JSON.stringify(s.uygunsuz)} · MemoryCore yok ${s.cekirdeksiz}`);
    }
  }
  const topUygunsuz = {};
  let topCekirdeksiz = 0;
  for (const [, s] of sirali) {
    topCekirdeksiz += s.cekirdeksiz;
    for (const [k, v] of Object.entries(s.uygunsuz)) topUygunsuz[k] = (topUygunsuz[k] || 0) + v;
  }
  console.log(`TOPLAM: zincirli oyuncu-gün ${topZincirli} · ödenmiş ${topOdenmis} · ÖDENMEMİŞ-UYGUN ${topKayip} · tahmini tutar ${topTutar.toLocaleString('tr-TR')} P1X (+ tutarı belirsiz ${topBelirsiz} oyuncu-gün) · ödenmemiş-uygunsuz ${JSON.stringify(topUygunsuz)} · ödenmemiş-MemoryCore-yok ${topCekirdeksiz} · gün sayısı ${gunler.size}`);
  return { kayiplar, ilerlemeler };
}

(async () => {
  const simdi = new Date();
  const bugun = utcGece(simdi);
  const yarin = new Date(bugun.getTime() + GUN);
  console.log('SERİ ÖDÜLÜ KAYBI — SALT OKUR · sunucu saati', simdi.toISOString());

  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const kip = await tx.$queryRawUnsafe("SELECT current_setting('transaction_read_only') AS ro");
    console.log('[kip] transaction_read_only =', kip?.[0]?.ro);
    if (kip?.[0]?.ro !== 'on') throw new Error('salt-okur kip doğrulanamadı — DURDU');

    // ── ÇAPRAZ DOĞRULAMA (bugün): vekil (LFA günlük satırı) ↔ gerçek sayaç (dailyChainCount) ──
    const lfaBugun = new Set((await tx.lfaLeaderboard.findMany({
      where: { periodType: 'DAILY', periodStart: bugun, playCount: { gte: 1 } }, select: { userId: true },
    })).map(r => r.userId));
    const sayacBugun = new Set((await tx.userMissionProgress.findMany({
      where: { dailyChainDate: bugun, dailyChainCount: { gte: 1 } }, select: { userId: true },
    })).map(r => r.userId));
    const kesisim = [...lfaBugun].filter(u => sayacBugun.has(u)).length;
    console.log(`[çapraz · bugün] LFA günlük satırlı oyuncu ${lfaBugun.size} · bugün dailyChainCount≥1 ${sayacBugun.size} · kesişim ${kesisim}`);

    // ── ANA PENCERE ──
    const { kayiplar, ilerlemeler } = await pencereSay(tx, SERI_BAS, yarin, 'ANA PENCERE (kolun sorusu)', true);

    // ── SEBEP (ana pencere kayıpları): o gün REACTION üreten eylem ilk zincirden ÖNCE mi? ──
    // İlk zincir anı = `ilkZincirAni` (uygunlukla AYNI an: satırın doğuşu ile en iyi
    // zincirin anından küçüğü). Sinyal Uygula izi = o gün açılan sinyal pozisyonu
    // (source MISSION, openedAt) · elle kapatma izi = closeReason MANUAL, closedAt.
    // Mühür (pozisyon açmayan basış) zamansızdır: yalnız GÜNÜ bilinir (lastSignalSealDate,
    // sonraki mühür üstüne yazar).
    let once = 0, sonra = 0, izsiz = 0;
    for (const k of kayiplar) {
      const gunSonu = new Date(k.gun.getTime() + GUN);
      const [sinyal] = await tx.activeMission.findMany({
        where: { userId: k.userId, source: 'MISSION', openedAt: { gte: k.gun, lt: gunSonu } },
        orderBy: { openedAt: 'asc' }, select: { openedAt: true }, take: 1,
      });
      const [elle] = await tx.activeMission.findMany({
        where: { userId: k.userId, closeReason: 'MANUAL', closedAt: { gte: k.gun, lt: gunSonu } },
        orderBy: { closedAt: 'asc' }, select: { closedAt: true }, take: 1,
      });
      const muhur = ilerlemeler.get(k.userId)?.lastSignalSealDate;
      const muhurGunu = !muhur ? 'yok' : utcGece(muhur).getTime() === k.gun.getTime() ? 'o gün' :
        muhur.getTime() > k.gun.getTime() ? 'sonraki mühür üstüne yazmış (bilinmez)' : 'yok';
      const dk = t => (t ? Math.round((t.getTime() - k.ilkZincir.getTime()) / 60000) : null);
      const izler = [sinyal?.openedAt, elle?.closedAt].filter(Boolean);
      const enErken = izler.length ? new Date(Math.min(...izler.map(t => t.getTime()))) : null;
      if (!enErken) izsiz += 1; else if (enErken < k.ilkZincir) once += 1; else sonra += 1;
      console.log(`  [sebep] ${gunAnahtari(k.gun)} · seri tahmini ${k.seri ?? '?'} · sinyal pozisyonu açılışı ilk zincire göre ${dk(sinyal?.openedAt) ?? '—'} dk · elle kapatma ${dk(elle?.closedAt) ?? '—'} dk · mühür günü: ${muhurGunu}`);
    }
    console.log(`[sebep özeti] REACTION izi ilk zincirden ÖNCE ${once} · sonra ${sonra} · zamanlı iz yok ${izsiz} (eksi dk = zincirden önce)`);

    // ── BAĞLAM PENCERESİ (eski REACTION kaynağı: elle kapatma, 2026-08-11'den beri) ──
    if (BAGLAM_BAS < SERI_BAS) {
      await pencereSay(tx, BAGLAM_BAS, SERI_BAS, 'BAĞLAM PENCERESİ (kolun sorusu DIŞI, yalnız büyüklük)', false);
    }
  }, { timeout: 120000, maxWait: 20000 });

  await prisma.$disconnect();
  process.exit(0);
})().catch(e => { console.error('HATA', String(e).slice(0, 400)); process.exit(1); });
