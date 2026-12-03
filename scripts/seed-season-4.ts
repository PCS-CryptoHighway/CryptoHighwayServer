/**
 * SEZON 4 — Highway Pass'in karanlık boşluğunu kapatan seed (2026-12-03 · kol S-sezon).
 *
 * ═══ NEDEN ŞİMDİ (canlı, salt-okur: tools/plan/kanit/prod-sezon-4-2026-12-03.txt) ═══
 *  · Sezon 3 2026-10-18T21:13Z'de bitti; ardılı YOK → ~45 gündür oyuncuya görünen
 *    sezon yok, Highway Pass arşiv modunda ("SEZON BİTTİ").
 *  · Son HXP olayı 2026-10-18T09:55Z; Sezon 3 bitişinden sonra yazılan HXP: 0.
 *  · Highway Pass kataloğun TEK sezonluk gelir ürünü; aktif sezon yokken premium
 *    satılamaz (`premiumPurchasable: !isArchived && …`).
 *
 * ═══ SEZON 3 KALIBINDAN NE ALINDI ════════════════════════════════════════
 *  kod `season_N` · başlık `HIGHWAY PASS — SEASON N` · 30 gün · `xpPerTier`
 *  tek kaynaktan (`SEASON_XP_PER_TIER` = 400) · 50 kademe × 2 şerit · KARANLIK
 *  doğum (SCHEDULED + active:false — açılış ayrı karar: `open-season-4.ts`) ·
 *  item kodu doğrulaması ("olmayan koda ödül = claim'de sessizce hiçbir şey").
 *
 * ═══ NE BİLEREK ALINMADI ═════════════════════════════════════════════════
 *  1 · `startsAt = önceki.endsAt`. S3 bitişi 2026-10-18 → S4 2026-11-17'de BİTERDİ:
 *      doğmadan ölü bir sezon. Başlangıç = betiğin `--uygula` ile koştuğu an.
 *  2 · KOŞULSUZ `premiumPackKey: season_N__premium_pass`. Anahtar satılabilir bir
 *      zincire (paket active + Apple ürünü ACTIVE NON_CONSUMABLE) çözülmüyorsa
 *      açık sezonda premium şerit ÖLÜ BUTON olur. Anahtar YALNIZ
 *      `--premium-pack-key` verilirse ve zincir satılabilirse yazılır; yoksa
 *      yalnız ücretsiz şerit görünür (`getSeasonHome › visibleTiers`,
 *      `premiumPurchasable` false). PREMIUM kademe satırları yine yazılır: anahtar
 *      sonradan bağlanınca şerit görünür ve kazanılmış kademeler geriye dönük
 *      açılır (Free-first tasarımı, `season.service` yorumu).
 *  3 · S3 SEED'İNİN FONKSİYONLARI. Kademe tablosu CANLI S3 SATIRLARINDAN kopyalanır:
 *      canlı S3'ün PREMIUM şeridi sonradan `enrich-season-tier-items` ile 6 → 34
 *      itemli kademeye büyütüldü (ölçüm 2026-12-03, 11-27 yedeğiyle birebir).
 *      Seed fonksiyonunu kopyalamak "S3 ile aynı yapı" değil, S3'ün DOĞUM hâli
 *      olurdu. Gold ve eşya birebir kopyalanır; ETİKET kopyalanMAZ, Gold + eşyadan
 *      TÜRETİLİR (`kademeEtiketi`, onarım #6): canlı S3'ün 28 etiketi bayat (eşya
 *      eklendi, etiket güncellenmedi). Kalıp S3 seed'inin kendi kalıbıdır — yeni
 *      metin değil; istemci etiketi yalnız Gold'u 0 olan kademede basar, burada yok.
 *  4 · Yeniden koşuda kademeleri yeniden yazan `upsert`. VAR OLAN sezona dokunulmaz
 *      (ikinci koşu no-op); tek istisna: anahtarı henüz olmayan AÇIK sezona
 *      (ENDED değil VE bitişi gelmemiş — onarım #4) satılabilir premium zinciri
 *      bağlamak — `sezonGuncellemeAlanlari`nın başlamış sezonda izin verdiği zararsız alan.
 *
 * ═══ GÜVENLİK ═══════════════════════════════════════════════════════════
 *  · KURU KOŞU varsayılandır ve okumalar `SET TRANSACTION READ ONLY` işlemindedir:
 *    yazım denemesi kodda değil Postgres'te de düşer.
 *  · `--uygula`da sezon + 100 kademe TEK işlemde yazılır: yarım sezon doğmaz.
 *  · Açık (ENDED olmayan, bitmemiş) başka bir sezon varken DURUR: "başlangıç = şimdi"
 *    yalnız sezonsuz boşluğu kapatır; zincir gerekiyorsa S3 kalıbı kullanılır.
 *
 * KULLANIM (sunucuda, repo kökünden — S3 ile aynı yol):
 *   set -a && . ./.env && set +a
 *   npx tsx scripts/seed-season-4.ts                                  # KURU KOŞU
 *   npx tsx scripts/seed-season-4.ts --uygula                         # yazar (karanlık)
 *   npx tsx scripts/seed-season-4.ts --ad "SEASON 4 · <TEMA>"          # oyuncunun göreceği ad
 *   npx tsx scripts/seed-season-4.ts --premium-pack-key season_4__premium_pass [--uygula]
 *
 * Mutasyon kanıtı: tools/nobet/sezon-4-mutasyon.sh · test: tests/season/sezon-4-hazirlik.test.ts
 */

import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../src/core/config/db';
import { SEASON_MAX_TIER, SEASON_XP_PER_TIER } from '../src/features/season/season.config';

type Tx = Prisma.TransactionClient;
type Odul = { itemCode: string; quantity: number; level?: number };

export const SEZON_4_KODU = 'season_4';
export const KAYNAK_SEZON_KODU = 'season_3';
/** Tek geçerli premium anahtarı — `SEZON_PREMIUM_PACK_SONEKI` sözleşmesine uyar (test çiviler). */
export const SEZON_4_PREMIUM_ANAHTARI = 'season_4__premium_pass';
export const SEZON_4_GUN = 30;
export const BASLIK_ONEKI = 'HIGHWAY PASS — ';
/** S1/S2 kalıbı ("HIGHWAY PASS — SEASON 2"); tema P8 onayıyla `--ad` ile gelir. */
export const VARSAYILAN_AD = 'SEASON 4';
const AD_TAVANI = 60;
const GUN_MS = 24 * 60 * 60 * 1000;
const SERITLER = ['FREE', 'PREMIUM'] as const;

export interface Sezon4Secenek {
  uygula: boolean;
  /** Oyuncunun göreceği ad — başlık `HIGHWAY PASS — <ad>` olur. */
  ad: string;
  premiumPackKey: string | null;
  simdi: Date;
}

export type Sezon4Durum =
  | 'PLAN'
  | 'YAZILDI'
  | 'ZATEN_VAR'
  | 'PREMIUM_PLAN'
  | 'PREMIUM_BAGLANDI'
  | 'DURDU';

export interface Sezon4Sonuc {
  durum: Sezon4Durum;
  satirlar: string[];
}

export function baslik(ad: string): string {
  return `${BASLIK_ONEKI}${ad}`;
}

/**
 * Komut satırı — bilinmeyen argüman HATADIR (sessiz kuru koşuya düşmez): yanlış
 * yazılmış bir `--premium-pack-key` sezonu fark ettirmeden premiumsuz doğururdu.
 */
export function argumanlariCoz(
  argv: string[],
  simdi: Date = new Date(),
): Sezon4Secenek | { hata: string } {
  let uygula = false;
  let ad = VARSAYILAN_AD;
  let premiumPackKey: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const degerAl = (bayrak: string): string | null | undefined => {
      if (a === bayrak) {
        i++;
        return argv[i] ?? null;
      }
      if (a.startsWith(`${bayrak}=`)) return a.slice(bayrak.length + 1);
      return undefined;
    };
    if (a === '--uygula') {
      uygula = true;
      continue;
    }
    const adDegeri = degerAl('--ad');
    if (adDegeri !== undefined) {
      if (adDegeri === null) return { hata: '--ad bir değer ister' };
      ad = adDegeri.trim();
      continue;
    }
    const anahtar = degerAl('--premium-pack-key');
    if (anahtar !== undefined) {
      if (anahtar === null) return { hata: '--premium-pack-key bir değer ister' };
      premiumPackKey = anahtar.trim();
      continue;
    }
    return { hata: `bilinmeyen argüman: ${a}` };
  }
  if (ad.length === 0) return { hata: '--ad boş olamaz' };
  if (ad.length > AD_TAVANI || /[\r\n]/.test(ad)) {
    return { hata: `--ad tek satır ve en çok ${AD_TAVANI} karakter olmalı` };
  }
  if (premiumPackKey !== null && premiumPackKey !== SEZON_4_PREMIUM_ANAHTARI) {
    return {
      hata:
        `--premium-pack-key yalnız '${SEZON_4_PREMIUM_ANAHTARI}' olabilir ` +
        `(kalkan sözleşmesi: <code>__premium_pass; başka sezonun anahtarı @unique ihlali olur)`,
    };
  }
  return { uygula, ad, premiumPackKey, simdi };
}

/**
 * Premium zinciri satılabilir mi — `open-season-3.ts`in 2. kontrolüyle AYNI zincir:
 * paket var + active · Apple ürünü StoreProduct'ta var + ACTIVE + NON_CONSUMABLE
 * (Consumable olursa App Store pass'i ikinci kez satar; grant idempotent → oyuncu
 * öder, hiçbir şey almaz).
 */
export async function premiumZinciri(
  db: Tx | PrismaClient,
  anahtar: string,
): Promise<{ satilabilir: boolean; detay: string }> {
  const pack = await db.packDefinition.findUnique({ where: { key: anahtar } });
  if (!pack) return { satilabilir: false, detay: `PackDefinition '${anahtar}' YOK` };
  if (!pack.active) return { satilabilir: false, detay: `PackDefinition '${pack.key}' active=false` };
  const sku = await db.storeProduct.findFirst({ where: { appleProductId: pack.appleProductId } });
  if (!sku) return { satilabilir: false, detay: `Apple ürünü '${pack.appleProductId}' StoreProduct'ta YOK` };
  if (sku.status !== 'ACTIVE') {
    return { satilabilir: false, detay: `Apple ürünü '${sku.appleProductId}' status=${sku.status}` };
  }
  if (sku.productType !== 'NON_CONSUMABLE') {
    return {
      satilabilir: false,
      detay: `Apple ürünü '${sku.appleProductId}' ${sku.productType} — NON_CONSUMABLE ZORUNLU`,
    };
  }
  return {
    satilabilir: true,
    detay: `${pack.key} → ${sku.appleProductId} ${sku.status} $${sku.defaultPrice} ${sku.productType}`,
  };
}

/**
 * Kademe etiketi — Gold + eşyadan TÜRETİLİR, kaynaktan kopyalanmaz (onarım S-sezon #6).
 *
 * Canlı S3'ün etiketleri BAYAT: `enrich-season-tier-items` 28 PREMIUM kademeye eşya
 * ekledi ama etiketi güncellemedi (ör. tier 2 PREMIUM "Premium · +250 Gold" der,
 * ITM_001 verir). Kopyalamak bu borcu S4'e taşırdı.
 *
 * ⚠ KALIP YENİ DEĞİL: `seed-season-3.ts › etiket` ve `enrich-season-2-items.ts ›
 *   etiket` ile birebir ("Premium · +600 Gold · 2× REFINEMENT_BOOST_SCROLL"). Canlı
 *   S3'te tutarlı olan 72 etiketin 72'sini harfi harfine üretir; yalnız bayat 28'i
 *   düzeltir (test çiviler). Bugün oyuncuya GÖRÜNMEZ: iOS etiketi yalnız Gold'u ≤ 0
 *   kademede basar ve 100 kademenin hepsi > 0.
 */
export function kademeEtiketi(track: string, gold: number, oduller: Odul[]): string {
  const bas = `${track === 'PREMIUM' ? 'Premium' : 'Free'} · +${gold} Gold`;
  if (oduller.length === 0) return bas;
  return `${bas} · ${oduller.map(o => `${o.quantity}× ${o.itemCode}`).join(' + ')}`;
}

function odulleri(json: Prisma.JsonValue | null): Odul[] {
  return Array.isArray(json) ? (json as unknown as Odul[]) : [];
}

const tarih = (d: Date) => d.toISOString();

async function mevcutSezonaBak(
  tx: Tx,
  s: Sezon4Secenek,
  mevcut: { code: string; title: string; status: string; active: boolean; startsAt: Date; endsAt: Date; premiumPackKey: string | null },
  yaz: (m: string) => void,
): Promise<Sezon4Durum> {
  yaz(
    `${mevcut.code} ZATEN VAR — status=${mevcut.status} active=${mevcut.active} · ` +
      `${tarih(mevcut.startsAt)} → ${tarih(mevcut.endsAt)} · premiumPackKey=${mevcut.premiumPackKey ?? 'YOK'}`,
  );
  if (baslik(s.ad) !== mevcut.title) {
    yaz(`  ⚠ istenen ad farklı ("${baslik(s.ad)}") — bu betik VAR OLAN sezonun adını DEĞİŞTİRMEZ.`);
  }
  if (!s.premiumPackKey || s.premiumPackKey === mevcut.premiumPackKey) {
    yaz('İkinci koşu: hiçbir şey yazılmadı (no-op). Pencere, kademeler ve bayrak olduğu gibi.');
    return 'ZATEN_VAR';
  }
  if (mevcut.premiumPackKey) {
    yaz(`DURDU: sezonun premium anahtarı başka ('${mevcut.premiumPackKey}') — elle incelenmeli.`);
    return 'DURDU';
  }
  // Premium YALNIZ AÇIK sezona bağlanır (onarım S-sezon #4). Bitmiş sezonda satış
  // zaten kapalıdır (kalkan C1.6 ödemeden önce durdurur, devir işi paketi emekliye
  // ayırır) — ama bağlanan anahtar arşivdeki sezona herkese KİLİTLİ PREMIUM kademeler
  // çizdirir: alınamayacak bir şeridin vitrini. İki koşul birden, çünkü devir tiki
  // gecikebilir (bitişi geçmiş ama hâlâ ACTIVE) ve sezon elle erken bitirilebilir
  // (ENDED ama penceresi açık).
  if (mevcut.status === 'ENDED' || mevcut.endsAt <= s.simdi) {
    yaz(
      `DURDU: ${mevcut.code} bitmiş (status=${mevcut.status} · bitiş ${tarih(mevcut.endsAt)}) — ` +
        'premium anahtarı yalnız açık sezona bağlanır.',
    );
    yaz('  Bitmiş sezona bağlanan anahtar arşivde herkese kilitli PREMIUM kademeler gösterir; satış zaten kapalı.');
    return 'DURDU';
  }
  const zincir = await premiumZinciri(tx, s.premiumPackKey);
  if (!zincir.satilabilir) {
    yaz(`DURDU: premium zinciri satılabilir değil — ${zincir.detay}`);
    yaz('  Anahtar ancak satılabilir zincirle bağlanır; aksi hâlde açık sezonda premium şerit ÖLÜ BUTON olur.');
    return 'DURDU';
  }
  yaz(`  premium zinciri: ${zincir.detay}`);
  if (!s.uygula) {
    yaz(`PLAN: ${mevcut.code}.premiumPackKey = '${s.premiumPackKey}' (yalnız bu alan). Yazmak için --uygula.`);
    return 'PREMIUM_PLAN';
  }
  await tx.seasonDefinition.update({
    where: { code: mevcut.code },
    data: { premiumPackKey: s.premiumPackKey },
  });
  yaz(`✓ ${mevcut.code}.premiumPackKey = '${s.premiumPackKey}' — premium şerit görünür, kazanılmış kademeler geriye dönük açılır.`);
  return 'PREMIUM_BAGLANDI';
}

async function planlaVeYaz(tx: Tx, s: Sezon4Secenek, yaz: (m: string) => void): Promise<Sezon4Durum> {
  const mevcut = await tx.seasonDefinition.findUnique({ where: { code: SEZON_4_KODU } });
  if (mevcut) return mevcutSezonaBak(tx, s, mevcut, yaz);

  // ── 1 · ÇAKIŞMA: "başlangıç = şimdi" yalnız sezonsuz boşluğu kapatır ──────
  const acik = await tx.seasonDefinition.findMany({
    where: { status: { not: 'ENDED' }, endsAt: { gt: s.simdi } },
    select: { code: true, status: true, active: true, startsAt: true, endsAt: true },
    orderBy: { startsAt: 'asc' },
  });
  if (acik.length > 0) {
    for (const a of acik) {
      yaz(`  açık sezon: ${a.code} status=${a.status} active=${a.active} · ${tarih(a.startsAt)} → ${tarih(a.endsAt)}`);
    }
    yaz('DURDU: bitmemiş bir sezon varken Sezon 4 "şimdi" başlatılmaz — iki sezon aynı pencerede yarışır.');
    yaz('  Zincir gerekiyorsa S3 kalıbı (startsAt = önceki.endsAt) bilinçli olarak kullanılır.');
    return 'DURDU';
  }

  // ── 2 · KAYNAK: canlı Sezon 3'ün kademe tablosu ───────────────────────────
  const kaynak = await tx.seasonDefinition.findUnique({ where: { code: KAYNAK_SEZON_KODU } });
  if (!kaynak) {
    yaz(`DURDU: kaynak sezon '${KAYNAK_SEZON_KODU}' YOK — uydurma kademe tablosu YAZILMAZ.`);
    return 'DURDU';
  }
  const kademeler = await tx.seasonRewardTier.findMany({
    where: { seasonId: kaynak.id },
    orderBy: [{ tier: 'asc' }, { track: 'asc' }],
    select: { tier: true, track: true, deltaGold: true, itemsJson: true, label: true },
  });
  const eksikKademe: string[] = [];
  for (let t = 1; t <= SEASON_MAX_TIER; t++) {
    for (const tr of SERITLER) {
      if (!kademeler.some(k => k.tier === t && k.track === tr)) eksikKademe.push(`${t}/${tr}`);
    }
  }
  const yabanci = kademeler.filter(
    k => k.tier < 1 || k.tier > SEASON_MAX_TIER || !(SERITLER as readonly string[]).includes(k.track),
  );
  if (eksikKademe.length > 0 || yabanci.length > 0) {
    yaz(
      `DURDU: kaynak merdiven tam değil — beklenen ${SEASON_MAX_TIER}×2=${SEASON_MAX_TIER * 2}, ` +
        `bulunan ${kademeler.length} · eksik [${eksikKademe.slice(0, 8).join(', ')}${eksikKademe.length > 8 ? ', …' : ''}]` +
        ` · merdiven dışı ${yabanci.length}`,
    );
    return 'DURDU';
  }

  // ── 3 · ITEM KODLARI katalogda GERÇEKTEN var mı ──────────────────────────
  // Kod taşımayan bir ödül girdisi '<kodsuz>' diye sayılır: katalogda olamaz,
  // yani aynı kapıda DURUR (cast bir iddiadır, denetim değil).
  const kodlar = [
    ...new Set(
      kademeler.flatMap(k =>
        odulleri(k.itemsJson).map(o => (typeof o?.itemCode === 'string' ? o.itemCode : '<kodsuz>')),
      ),
    ),
  ].sort();
  const katalog = await tx.item.findMany({
    where: { itemCode: { in: kodlar } },
    select: { itemCode: true },
  });
  const eksikItem = kodlar.filter(k => !katalog.some(c => c.itemCode === k));
  if (eksikItem.length > 0) {
    yaz(`DURDU: katalogda OLMAYAN item kodu: ${eksikItem.join(', ')}`);
    yaz('  Olmayan bir koda ödül yazmak, claim anında SESSİZCE hiçbir şey vermektir.');
    return 'DURDU';
  }

  // ── 4 · PREMIUM (yalnız istenirse ve zincir satılabilirse) ────────────────
  let premiumPackKey: string | null = null;
  if (s.premiumPackKey) {
    const zincir = await premiumZinciri(tx, s.premiumPackKey);
    if (!zincir.satilabilir) {
      yaz(`DURDU: premium zinciri satılabilir değil — ${zincir.detay}`);
      yaz('  Premiumsuz (yalnız ücretsiz şerit) açmak için --premium-pack-key verilmeden koşulur.');
      return 'DURDU';
    }
    premiumPackKey = s.premiumPackKey;
    yaz(`premium zinciri: ${zincir.detay}`);
  }

  // ── 5 · PLAN ──────────────────────────────────────────────────────────────
  const startsAt = s.simdi;
  const endsAt = new Date(startsAt.getTime() + SEZON_4_GUN * GUN_MS);
  const seritOzeti = (tr: (typeof SERITLER)[number]) => {
    const k = kademeler.filter(x => x.track === tr);
    const gold = k.reduce((a, x) => a + x.deltaGold, 0);
    const itemli = k.filter(x => odulleri(x.itemsJson).length > 0).length;
    return `${k.length} kademe · ${gold} Gold · ${itemli} itemli kademe`;
  };
  const boslukGun = (startsAt.getTime() - kaynak.endsAt.getTime()) / GUN_MS;
  yaz(`kaynak        : ${kaynak.code} (${kaynak.status}) · bitti ${tarih(kaynak.endsAt)} · sezonsuz geçen ${boslukGun.toFixed(1)} gün`);
  yaz(`sezon         : ${SEZON_4_KODU} · SCHEDULED · active=false (KARANLIK — açılış open-season-4.ts)`);
  yaz(`başlık        : ${baslik(s.ad)}   (oyuncu görür: "${s.ad}")`);
  yaz(`pencere       : ${tarih(startsAt)} → ${tarih(endsAt)} (${SEZON_4_GUN} gün; başlangıç = bu koşu)`);
  yaz(`xpPerTier     : ${SEASON_XP_PER_TIER} (kaynak ${kaynak.xpPerTier}) · maxTier ${SEASON_MAX_TIER}`);
  yaz(`FREE şerit    : ${seritOzeti('FREE')}`);
  yaz(`PREMIUM şerit : ${seritOzeti('PREMIUM')}${premiumPackKey ? '' : ' — GİZLİ (premiumPackKey yok)'}`);
  yaz(`premium       : ${premiumPackKey ?? 'YOK → yalnız ücretsiz şerit; premiumPurchasable=false'}`);
  yaz(`item kodları  : ${kodlar.length} kod katalogda doğrulandı (${kodlar.join(' · ')})`);
  const duzelenEtiket = kademeler.filter(
    k => k.label !== kademeEtiketi(k.track, k.deltaGold, odulleri(k.itemsJson)),
  ).length;
  yaz(`etiket        : ${kademeler.length} kademe Gold + eşyadan türetilir · kaynaktan farklı ${duzelenEtiket} (kaynakta bayat)`);
  if (!s.uygula) {
    yaz('KURU KOŞU bitti — hiçbir şey yazılmadı. Yazmak için aynı komuta --uygula eklenir.');
    return 'PLAN';
  }

  // ── 6 · YAZIM — tek işlem: sezon + 100 kademe ya hep ya hiç ────────────────
  const sezon = await tx.seasonDefinition.create({
    data: {
      code: SEZON_4_KODU,
      title: baslik(s.ad),
      status: 'SCHEDULED',
      active: false, // KARANLIK doğar — açılış ayrı ve bilinçli karar
      startsAt,
      endsAt,
      xpPerTier: SEASON_XP_PER_TIER,
      maxTier: SEASON_MAX_TIER,
      premiumPackKey,
    },
  });
  const yazilan = await tx.seasonRewardTier.createMany({
    data: kademeler.map(k => ({
      seasonId: sezon.id,
      tier: k.tier,
      track: k.track,
      deltaGold: k.deltaGold,
      itemsJson: odulleri(k.itemsJson) as unknown as Prisma.InputJsonValue,
      label: kademeEtiketi(k.track, k.deltaGold, odulleri(k.itemsJson)),
    })),
  });
  yaz(`✓ YAZILDI: ${sezon.code} (SCHEDULED, active=false) + ${yazilan.count} kademe.`);
  yaz('  Devir işi (her dakika) pencere açık olduğu için ACTIVE yapar; görünürlük için open-season-4.ts --uygula.');
  return 'YAZILDI';
}

export async function sezon4Kur(s: Sezon4Secenek, db: PrismaClient = prisma): Promise<Sezon4Sonuc> {
  const satirlar: string[] = [];
  const yaz = (m: string) => {
    satirlar.push(m);
  };
  yaz(s.uygula ? '== YAZIM (--uygula) ==' : '== KURU KOŞU — hiçbir şey yazılmaz (yazmak için --uygula) ==');
  try {
    const durum = await db.$transaction(
      async tx => {
        // Kuru koşu Postgres düzeyinde salt-okur: bir yazım denemesi burada düşer.
        if (!s.uygula) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        return planlaVeYaz(tx, s, yaz);
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    return { durum, satirlar };
  } catch (e) {
    // Aynı anda iki `--uygula`: biri sezonu yazar, öteki `code @unique`te düşer.
    // İkinci sezon DOĞMAZ — bu bir arıza değil, idempotensin kendisidir.
    const hedef =
      e instanceof Prisma.PrismaClientKnownRequestError ? JSON.stringify(e.meta?.target ?? '') : '';
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && hedef.includes('code')) {
      yaz(`${SEZON_4_KODU} aynı anda başka bir koşumda yazıldı — ikinci sezon DOĞMADI (code @unique).`);
      return { durum: 'ZATEN_VAR', satirlar };
    }
    throw e;
  }
}

/**
 * S3 betikleri `ALLOW_WRITE=1` ile yazar, S4 betikleri `--uygula` ile (onarım S-sezon #8).
 * Hata güvenli tarafa düşer — `ALLOW_WRITE=1` tek başına KURU koşar — ama runbook'u S3
 * satırından okuyan operatör "yazdı" sanabilir. Betik bunu sonucun hemen üstünde KENDİSİ
 * söyler. (Operatör çıktısı; oyuncu metni değil.)
 */
export function allowWriteUyarisi(env: NodeJS.ProcessEnv, uygula: boolean): string | null {
  if (uygula || env.ALLOW_WRITE !== '1') return null;
  return '⚠ ALLOW_WRITE=1 bu betikte YAZDIRMAZ (S3 kalıbıdır) — bu koşu KURU; yazmak için --uygula.';
}

export async function main(argv: string[]): Promise<number> {
  const secenek = argumanlariCoz(argv);
  if ('hata' in secenek) {
    console.error(`HATA: ${secenek.hata}`);
    return 2;
  }
  const sonuc = await sezon4Kur(secenek);
  for (const satir of sonuc.satirlar) console.log(satir);
  const seedUyarisi = allowWriteUyarisi(process.env, secenek.uygula);
  if (seedUyarisi) console.log(`\n${seedUyarisi}`);
  console.log(`\nSONUÇ: ${sonuc.durum}`);
  return sonuc.durum === 'DURDU' ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2))
    .then(kod => {
      process.exitCode = kod;
    })
    .catch(e => {
      console.error('HATA:', e instanceof Error ? e.message : e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
