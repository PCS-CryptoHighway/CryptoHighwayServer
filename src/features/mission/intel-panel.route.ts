/**
 * SİNYAL PANELİ — Reader'ın her gün elle doldurduğu yönetim sayfası (21.304).
 *
 * ═══ NEDEN VAR ═════════════════════════════════════════════════════════
 * Sinyal içeriği `Mission` satırında yaşıyor ve yazma yolu VAR
 * (`POST /intel`, `PATCH /intel/current`) — ama ARAYÜZ yoktu: sinyal ancak
 * curl/Postman ile değişiyordu. Ölçüldü (2026-09-21): canlıdaki sinyal
 * 2026-09-10T22:30Z piyasa karesinden türemiş ve o gün bir betikle BİR KEZ
 * yazılmış. Panel bu boşluğu kapatır.
 *
 * ═══ KAPI: `X-Admin-Secret` (Firebase DEĞİL) ═══════════════════════════
 * `/intel` uçları Firebase kimliği + ADMIN rolü ister; prod'da ADMIN rolü
 * taşıyan kullanıcı YOK (seed: 12 kullanıcının 12'si `role-user`). Bu yüzden
 * panel, deponun ZATEN kullandığı ikinci yönetim kapısına oturur:
 * `daily-challenge.admin.route.ts` ve `kpi.admin.route.ts` ile aynı desen —
 * `authenticator`'dan ÖNCE mount, `ADMIN_API_SECRET` env'i yoksa uç KAPALI.
 *
 * ═══ YAZMA: MEVCUT SERVİS ÇAĞRILIR, İKİNCİ YOL AÇILMAZ ═════════════════
 * `createSignal` / `updateCurrentSignal` yan etkileri taşır (cycle aç/kapa,
 * snapshot, takip eden oyunculara push bildirimi, redis publish). Panel için ayrı
 * bir prisma yazımı açmak İKİ GERÇEK üretirdi. Servisler `ensurePermission`
 * istediği için panel rotası `setSecureContext` ile ADMIN bağlamı kurar —
 * bu bilinçli bir dikiştir, yalnız bu rotada ve testle çivili.
 */
import { Router } from 'express';
import prisma from '../../core/config/db';
import logger from '../../core/config/logger';
import { HttpError } from '../../core/types/error';
import { setSecureContext } from '../../core/config/context';
import { createSignal, updateCurrentSignal } from './mission.service';
import { panelGirdisiniDogrula, type PanelGirdi } from './intel-panel.dogrula';
import { panelHtml } from './intel-panel.html';
import { aciklamaCeliskileri, celiskiSatiri } from './sinyal-aciklama-tutarlilik';

const router = Router();

/** Panelin kimliğiyle yazılan satırların denetim izi. */
const PANEL_KULLANICI = process.env.ADMIN_PANEL_USER_ID ?? 'intel-panel';

/**
 * ⚠ İKİ AYRI ARIZA TEK 401'İN ARKASINA SAKLANIYORDU (2026-09-21).
 * İlk yazımda kapı `!beklenen || yanlışAnahtar` idi: sunucuda anahtar TANIMSIZ
 * olsa da, Reader'ın yazdığı anahtar YANLIŞ olsa da aynı yanıt dönüyordu.
 * Dışarıdan ikisi ayırt edilemez ⇒ panel 401 der, Reader anahtarını suçlar,
 * oysa kapı hiç kurulmamıştır. Bu, bu defterin "vakum başarı" sınıfıdır:
 * kapı KAPALI görünerek SAĞLIKLI görünür. Ayrıldı — 503 kurulum arızasıdır.
 */
function kapi(req: { headers: Record<string, unknown> }): void {
  const beklenen = process.env.ADMIN_API_SECRET;
  if (!beklenen) {
    // ⚠ Mesaj İNGİLİZCE: `HttpError` gövdeleri tek dilde (tests/app/source-encoding.test.ts
    // §2 — TR diakritiği taşıyan mesaj sürüme girmez). Türkçe açıklamayı panel
    // sayfası 503'e bakarak kendisi yazar; sunucu mesajı kanonda kalır.
    throw new HttpError(503, 'ADMIN_API_SECRET is not configured on this server - panel disabled');
  }
  if (req.headers['x-admin-secret'] !== beklenen) {
    throw new HttpError(401, 'Unauthorized');
  }
}

/** ADMIN bağlamı: servis katmanındaki `ensurePermission` bu bağlamı okur. */
function adminBaglaminda<T>(fn: () => Promise<T>): Promise<T> {
  return setSecureContext(
    { userId: PANEL_KULLANICI, roles: ['ADMIN'], permissions: ['signal/CREATE', 'signal/READ'] },
    fn,
  ) as Promise<T>;
}

/** TR metinleri — bugün YAZAN TEK YOL buydu: korpus betiği. Panel de yazabilmeli. */
async function trYaz(missionId: string, tr?: { description?: string | null; reasoning?: string | null }) {
  if (!tr) return 0;
  let n = 0;
  for (const alan of ['description', 'reasoning'] as const) {
    const deger = tr[alan];
    if (deger === undefined) continue; // dokunma
    if (deger === null || deger.trim() === '') {
      // Boşaltma: TR satırı silinir → oyuncu EN kaynağa düşer (yalan değil, kaynak).
      await prisma.contentTranslation.deleteMany({
        where: { entityType: 'MISSION', entityId: missionId, locale: 'tr', field: alan },
      });
      n++;
      continue;
    }
    await prisma.contentTranslation.upsert({
      where: {
        entityType_entityId_locale_field: {
          entityType: 'MISSION', entityId: missionId, locale: 'tr', field: alan,
        },
      },
      update: { value: deger },
      create: { entityType: 'MISSION', entityId: missionId, locale: 'tr', field: alan, value: deger },
    });
    n++;
  }
  return n;
}

/**
 * AÇIKLAMA ↔ SEPET/YÖN ÇELİŞKİSİ — yazımdan ÖNCE, EN + TR birlikte (2026-12-03).
 *
 * Panel formu "Bağlan"da yayındaki açıklamayla (EN + TR) dolar; Reader sepeti
 * ya da yönü değiştirip metne dokunmazsa ESKİ metin yeni sepetle yayına
 * çıkıyordu (2026-12-02: sepet %100 BTC, metin "BTC/ETH/SOL 50/30/20 · Yön:
 * SHORT"). Sunucu elle yazılmış metni EZMEZ; çelişkiyi sebep satırıyla söyler.
 * Güncellemede denetlenen ETKİN hâldir: gönderilmeyen alan yayındakinden,
 * gönderilmeyen TR metni kayıtlı çeviriden okunur (boş/null = silinecek).
 * Servis (`mission.service`) EN metni ayrıca denetler — TR metni yalnız
 * panelin yazdığı bir alandır, onun kapısı burasıdır.
 */
async function celiskiHatalari(temiz: PanelGirdi, kip: 'yeni' | 'guncelle'): Promise<string[]> {
  const metinMi = 'description' in temiz || 'truePositionLabel' in temiz || temiz.assets !== undefined
    || (temiz.tr !== undefined && temiz.tr.description !== undefined);
  if (!metinMi) return [];

  let yayinda: { id: string; description: string | null; truePositionLabel: string | null;
    assets: Array<{ symbol: string; percentage: unknown }> } | null = null;
  let kayitliTr: string | null = null;
  if (kip === 'guncelle') {
    yayinda = await prisma.mission.findFirst({ orderBy: { createdAt: 'desc' }, include: { assets: true } });
    if (!yayinda) return []; // 404'ü servis söyler
    const tr = await prisma.contentTranslation.findFirst({
      where: { entityType: 'MISSION', entityId: yayinda.id, locale: 'tr', field: 'description' },
      select: { value: true },
    });
    kayitliTr = tr?.value ?? null;
  }

  const trGelen = temiz.tr?.description;
  const celiskiler = aciklamaCeliskileri({
    description: temiz.description ?? yayinda?.description ?? null,
    trDescription: trGelen !== undefined ? trGelen : kayitliTr,
    truePositionLabel: 'truePositionLabel' in temiz ? temiz.truePositionLabel : yayinda?.truePositionLabel ?? null,
    assets: (temiz.assets ?? yayinda?.assets ?? []).map(a => ({ symbol: a.symbol, percentage: Number(a.percentage) })),
  });
  return celiskiler.map(celiskiSatiri);
}

// ── Panel sayfası ────────────────────────────────────────────────────────
router.get('/intel/panel', (req, res, next) => {
  try {
    // Sayfanın KENDİSİ sırsızdır (form + JS); veri uçları ayrıca kapılıdır.
    // Anahtar tarayıcıda oturum belleğinde durur, sayfaya gömülmez.
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(panelHtml());
  } catch (e) {
    next(e);
  }
});

// ── Okuma: formun dolacağı gerçek ────────────────────────────────────────
router.get('/intel/current', async (req, res, next) => {
  try {
    kapi(req as never);
    const sinyal = await prisma.mission.findFirst({
      orderBy: { createdAt: 'desc' },
      include: { assets: { orderBy: { percentage: 'desc' } } },
    });
    if (!sinyal) throw new HttpError(404, 'Signal not found');
    const ceviriler = await prisma.contentTranslation.findMany({
      where: { entityType: 'MISSION', entityId: sinyal.id, locale: 'tr' },
      select: { field: true, value: true },
    });
    const tr: Record<string, string> = {};
    for (const c of ceviriler) tr[c.field] = c.value;
    res.json({ data: { ...sinyal, tr } });
  } catch (e) {
    next(e);
  }
});

// ── Yeni sinyal yayınla ──────────────────────────────────────────────────
router.post('/intel', async (req, res, next) => {
  try {
    kapi(req as never);
    const girdi = (req.body ?? {}) as PanelGirdi;
    const { hatalar, temiz } = panelGirdisiniDogrula(girdi, 'yeni');
    if (!hatalar.length) hatalar.push(...(await celiskiHatalari(temiz, 'yeni')));
    // ⚠ `HttpError` ile FIRLATILMAZ: genel hata katmanı `details`i yanıta KOYMAZ
    // (yalnız günlüğe yazar) ⇒ panelde 'kaydedilmedi' yazardı, SEBEBİ yazmazdı —
    // testle yakalandı. Sebep listesi panelin işine yarayan tek şeydir.
    if (hatalar.length) {
      return res.status(400).json({ status: 'error', code: 'PANEL_VALIDATION', message: 'Panel doğrulaması başarısız', hatalar });
    }

    const { tr, ...komut } = temiz;
    const sonuc = await adminBaglaminda(() => createSignal(komut));
    const yazilanTr = await trYaz((sonuc as { id: string }).id, tr);
    logger.info('intel.panel.created', { missionId: (sonuc as { id: string }).id, yazilanTr, by: PANEL_KULLANICI });
    res.status(201).json({ data: sonuc, tr: yazilanTr });
  } catch (e) {
    next(e);
  }
});

// ── Mevcut sinyali güncelle ──────────────────────────────────────────────
router.patch('/intel/current', async (req, res, next) => {
  try {
    kapi(req as never);
    const girdi = (req.body ?? {}) as PanelGirdi;
    const { hatalar, temiz } = panelGirdisiniDogrula(girdi, 'guncelle');
    if (!hatalar.length) hatalar.push(...(await celiskiHatalari(temiz, 'guncelle')));
    // ⚠ `HttpError` ile FIRLATILMAZ: genel hata katmanı `details`i yanıta KOYMAZ
    // (yalnız günlüğe yazar) ⇒ panelde 'kaydedilmedi' yazardı, SEBEBİ yazmazdı —
    // testle yakalandı. Sebep listesi panelin işine yarayan tek şeydir.
    if (hatalar.length) {
      return res.status(400).json({ status: 'error', code: 'PANEL_VALIDATION', message: 'Panel doğrulaması başarısız', hatalar });
    }

    const { tr, ...komut } = temiz;
    const sonuc = await adminBaglaminda(() => updateCurrentSignal(komut));
    const yazilanTr = await trYaz((sonuc as { id: string }).id, tr);
    logger.info('intel.panel.updated', { missionId: (sonuc as { id: string }).id, yazilanTr, by: PANEL_KULLANICI });
    res.json({ data: sonuc, tr: yazilanTr });
  } catch (e) {
    next(e);
  }
});

export default router;
