/**
 * Ödül `Json`unu OKUNUR tek satıra çevirir — bildirimin gövdesi budur.
 *
 * 🔴 NEDEN VAR — CANLI ŞİKÂYET (The Reader, 2026-08-31):
 * *"ödül geldi diye bildirim geliyor, ne ödül geldiğini göstermiyor."*
 * Ve haklıydı: ödül `tier.rewards` içinde `[{type, amount, itemCode?}]`
 * biçiminde **tam o satırda ELDEYDİ** ve gövdeye hiç konmuyordu.
 *
 * ⚠ NEDEN AYRI DOSYA: servisin kendisi Prisma + bildirim kuyruğu (Redis)
 * açıyor. Saf bir formatter'ı oradan import etmek, testi canlı bir bağlantıya
 * bağımlı kılar ve süit asılı kalır — kayıtlı ders: **kararı çalışma-anı
 * ortamından KOPAR** ([[feedback_vakum_basari]]). Bu dosyanın hiçbir yan
 * etkisi yoktur; her ortamda koşar.
 *
 * ⚠ BİLİNMEYEN TİP SESSİZCE DÜŞÜRÜLMEZ. `type` tanınmıyorsa ham hâliyle
 * yazılır: sessizce boş bırakmak, bildirimi tam da düzelttiğimiz hâline
 * (*"bir ödül aldın"*) geri döndürürdü.
 * ⚠ Ve boş liste bir HATADIR, bir ödül değil: `—` yazmak yerine açıkça
 * söylenir ki operasyon görsün.
 *
 * 🔴 F25.14 (2026-09-04): ilk gerçek bildirim *"#1-1 · APS_MASTER is in your
 * inventory."* diye çıktı ve önizleme *"NE KAZANIRSIN · 1 APS_MASTER"*
 * yazıyordu — oyuncuya İÇ KOD gösteriliyordu, nesnenin adı değil. Bu dosya
 * saf kalır (DB açmaz); adı ÇAĞIRAN getirir (`itemAdlari`, servis) ve
 * `adlar` haritasıyla verir. Haritada olmayan kod SESSİZCE boş kalmaz: kod
 * basılır (görünür kalır) ve çağıran onu loglar.
 *
 * ⚠ F3.1 YASASI: `Item.name` [K] — oyuncunun kazandığı ad TEK dildedir,
 * çevrilmez (`content-hydrate.ts` başlığı). Bu yüzden harita `kod → ad`dır,
 * `kod → {tr,en}` değil; TR ikizi ÜRETİLMEZ.
 */
export function odulOzeti(rewards: unknown, adlar?: ReadonlyMap<string, string>): string {
  if (!Array.isArray(rewards) || rewards.length === 0) return 'ÖDÜL TANIMSIZ';
  const parcalar = rewards.map(r => {
    const o = (r ?? {}) as { type?: unknown; amount?: unknown; itemCode?: unknown };
    // ⚠ `adet` YALNIZ item'a: para birimlerinde miktar zaten SATIRIN KENDİSİ.
    // İlk yazımda ikisine de uygulanmıştı → "500× 500 Gold". M0 yakaladı.
    const adet = typeof o.amount === 'number' && o.amount > 1 ? `${o.amount}× ` : '';
    if (o.type === 'ITEM' && typeof o.itemCode === 'string') {
      const ad = adlar?.get(o.itemCode);
      return `${adet}${ad && ad.trim() ? ad : o.itemCode}`;
    }
    if (o.type === 'GOLD') return `${o.amount ?? '?'} Gold`;
    if (o.type === 'P1X' || o.type === 'PCS') return `${o.amount ?? '?'} P1X`;
    // Tanınmayan tip: SÖYLENİR, yutulmaz.
    return `${adet}${String(o.type ?? 'BİLİNMEYEN')}`;
  });
  return parcalar.join(' + ');
}

/**
 * LFA ödül tablosunun `Basic` kademesini oluşturan kodlar — İKİZİ
 * `lfa-leaderboard-reward.worker.ts` › `BASIC_CONSUMABLE_CODES`. Worker
 * import EDİLMEZ (Redis/cron açar, saf test asılı kalır); iki listenin aynı
 * kaldığını `tests/reward/odul-kademesi.test.ts` worker kaynağından okuyarak
 * çiviler (kayan ikiz nöbeti).
 */
export const BASIC_ODUL_KODLARI: readonly string[] = [
  'GOLD',
  'REFINEMENT_BOOST_SCROLL',
  'REFINEMENT_COPY_SCROLL',
];

export type OdulKademesi = 'Normal' | 'Basic';

/**
 * Ödülün KADEMESİ — bildirimdeki `{{tierName}}` yuvası için
 * (C-notifications-2, 2026-12-03).
 *
 * 🔴 KUSUR NEYDİ (telefon karesi): aynı başlık (*"🏆 GÜNLÜK · 1. SIRA"*) iki
 * göndericiden İKİ AYRI ANLAMLA geliyordu — LFA worker'ı *"Primal ·
 * FireMaster"* (KADEME), ortak servis *"#1-1 · APS Master"* (ham SIRA
 * ARALIĞI; başlıktaki sırayı ikinci kez, ham biçimde söylüyordu). Şablonun
 * kendi notu yuvanın anlamını zaten yazıyor: *"yerine kademe (`{{tierName}}`)
 * geçti"*.
 *
 * SÖZLÜK YENİ DEĞİL — YENİ METİN YOK: LFA ödül tablosunun kademe adları
 * (`REWARD_TABLE`: Primal · Ancient · Paragon · Normal · Basic); oyuncu
 * metninde karşılıkları da var (iOS `lfa.tut.rates.normal.t` *"Normal drop —
 * Standard item"* · `lfa.tut.rates.basic.t` *"Basic drop — Gold, Scroll'lar"*).
 *
 * KADEME VERİLENDEN TÜRER, SIRADAN DEĞİL:
 *  · Ortak servis item'ı `grantReward` ile SEVİYE 0'da verir ⇒ LFA tablosunun
 *    `Normal` satırı (`level: 0`, consumable değil).
 *  · Gold ve scroll'lar ⇒ LFA tablosunun `Basic` satırı (`consumableOnly`,
 *    `BASIC_ODUL_KODLARI`).
 *  ⚠ 1. sıraya "Primal" YAZILMAZ: LFA'da 1. sıra Primal (11010) item alır,
 *    ortak tahtada 1. sıra seviye-0 item alır — sıradan türetmek oyuncuya
 *    ALMADIĞI bir kademeyi söylerdi.
 *  · Birden çok ödül → en yüksek kademe (`Normal` > `Basic`).
 *  · Sınıflanamayan ödül (P1X/PCS/bilinmeyen tip) kademe taşımaz; listede
 *    sınıflanan HİÇBİR şey yoksa `null` — kademe UYDURULMAZ, çağıran karar
 *    verir (bugünkü tohumda böyle bir ödül yok; test bunu da çiviler).
 */
export function odulKademesi(rewards: unknown): OdulKademesi | null {
  if (!Array.isArray(rewards)) return null;
  let kademe: OdulKademesi | null = null;
  for (const r of rewards) {
    const o = (r ?? {}) as { type?: unknown; itemCode?: unknown };
    if (o.type === 'GOLD') {
      kademe = kademe ?? 'Basic';
    } else if (o.type === 'ITEM' && typeof o.itemCode === 'string' && o.itemCode) {
      if (BASIC_ODUL_KODLARI.includes(o.itemCode)) kademe = kademe ?? 'Basic';
      else kademe = 'Normal';
    }
  }
  return kademe;
}

/**
 * Ödül listesindeki ITEM kodlarını toplar — çağıran TEK sorguyla adları
 * getirsin diye (kademe başına sorgu değil; N+1 dersi `getOfferRail`).
 */
export function odulItemKodlari(rewards: unknown): string[] {
  if (!Array.isArray(rewards)) return [];
  const kodlar = new Set<string>();
  for (const r of rewards) {
    const o = (r ?? {}) as { type?: unknown; itemCode?: unknown };
    if (o.type === 'ITEM' && typeof o.itemCode === 'string' && o.itemCode) kodlar.add(o.itemCode);
  }
  return [...kodlar];
}
