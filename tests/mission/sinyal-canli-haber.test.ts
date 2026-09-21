/**
 * SİNYAL "DEĞİŞTİ" HABERİ — zincir gerçekten bağlı mı (21.307 · 2026-09-21)
 *
 * ═══ KAPATTIĞI KUSUR ═════════════════════════════════════════════════════
 * `mission.service` sinyal yazıldığında `signal:update` kanalına yayın
 * yapıyordu — ve o kanala **hiç kimse abone değildi**. Yayın redis'e düşüp
 * orada bitiyordu: hata yok, log yok, yalnız ölü bir kanal. Panelden yazılan
 * sinyal, uygulaması açık duran oyuncuya ULAŞMIYORDU (24 saatlik önbellekteki
 * eski kart ekranda kalıyordu).
 *
 * ═══ ÜÇ HALKA — BİRİ EKSİKSE YAYIN SESSİZCE HİÇBİR YERE GİTMEZ ═══════════
 *  ① YAYINCI  — `mission.service` yazımdan SONRA yayın yapar (iki yol:
 *               yeni sinyal ve güncelleme).
 *  ② KANAL    — ad TEK kaynakta; iki uç aynı dizeyi ayrı ayrı yazmaz.
 *  ③ FANOUT   — `wssOnline` o kanalı dinler ve bağlı istemcilere gönderir.
 *
 * ═══ VE DÖRDÜNCÜ, ASIL SESSİZ HALKA: ŞEKİL ══════════════════════════════
 * Yayının gövdesi `{type, signalId, ts}` — bu deponun başka yerlerinde
 * kullanılan `PubSubEvent` ZARFI DEĞİL. Fanout'u `evt.payload.kind` bekleyecek
 * şekilde yazmak DERLENİRDİ ve hiçbir zaman eşleşmezdi: yine ölü, yine
 * sessiz. Bu yüzden şekil `sinyalKaresi`de yalnız durur ve burada
 * `mission.service`in BASTIĞI gövdeyle sınanır.
 *
 * ⚠ METİN NÖBETİ NEYİ ÖLÇEMEZ: ③ fanout halkası soket sunucusu ayağa
 * kaldırılmadan koşturulamaz, o yüzden metinle çivilenir. ① halkası ise
 * DAVRANIŞLA ölçülür (dosyanın altındaki ikinci süit) — çünkü mutasyon M2
 * gösterdi ki metinde DURAN bir çağrı `void 0 &&` ile susturulmuş olabilir.
 *
 * ⚠ KAPSAM SINIRI: bu nöbet zincirin KURULU olduğunu ölçer; karenin gerçekten
 * telefona düştüğünü değil — o cihaz oturumunun işidir.
 */
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import prisma from '../../src/core/config/db';
import app from '../../src/app';
import { seed } from '../seed/seed.start';
import { resetDatabase } from '../utils/resetDatabase';
import { publisher } from '../../src/core/config/redis';
import * as cycleService from '../../src/features/mission/mission.cycle.service';
import { SIGNAL_UPDATE_CHANNEL, SIGNAL_WS_TYPE, sinyalKaresi } from '../../src/features/mission/signal.channel';

const KOK = path.resolve(__dirname, '..', '..');
const oku = (rel: string) => fs.readFileSync(path.join(KOK, rel), 'utf-8');

/** Yorum ve blok yorumlarını boşluğa çevirir — metin nöbeti YORUMU kanıt sanmasın. */
function koduAyikla(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map(l => {
      const i = l.indexOf('//');
      if (i < 0) return l;
      const once = l.slice(0, i);
      return (once.match(/'/g) ?? []).length % 2 === 1 ? l : once;
    })
    .join('\n');
}

const SERVIS = koduAyikla(oku('src/features/mission/mission.service.ts'));
const WSS = koduAyikla(oku('src/sockets/wssOnline.ts'));

describe('SİNYAL CANLI HABERİ · zincir', () => {
  it('🔴 VAKUM: iki kaynak da gerçekten okundu', () => {
    expect(SERVIS.length).toBeGreaterThan(10_000);
    expect(WSS.length).toBeGreaterThan(30_000);
  });

  it('🔴 ② KANAL ADI TEK KAYNAKTAN — iki uçta iki literal yazılmaz', () => {
    expect(SIGNAL_UPDATE_CHANNEL).toBe('signal:update');
    // Yayıncı ve fanout sabiti KULLANIR; ham dizeyi tekrar yazmaz (sürüklenme kapısı).
    expect(SERVIS).not.toContain("'signal:update'");
    expect(WSS).not.toContain("'signal:update'");
    expect(SERVIS).toContain('SIGNAL_UPDATE_CHANNEL');
    expect(WSS).toContain('SIGNAL_UPDATE_CHANNEL');
  });

  it('🔴 ① YAYINCI (metin): iki yazma yolunda da çağrı DURUYOR', () => {
    // ⚠ Bu YALNIZ varlık ölçer. Çağrının GERÇEKTEN koştuğunu alttaki davranış
    // süiti sorar — mutasyon M2 tam bu farkı yakaladı.
    const yayinlar = SERVIS.match(/publisher\.publish\(SIGNAL_UPDATE_CHANNEL/g) ?? [];
    expect(yayinlar.length).toBe(2);
  });

  it('🔴 ③ FANOUT: wssOnline kanala ABONE olur ve kareyi gönderir', () => {
    expect(WSS).toContain('subscriber.subscribe(SIGNAL_UPDATE_CHANNEL');
    expect(WSS).toContain('sinyalKaresi(message)');
    // Gönderim gerçekten var: abonelik bloğunda ws.send çağrısı.
    const blok = WSS.slice(WSS.indexOf('subscriber.subscribe(SIGNAL_UPDATE_CHANNEL'));
    expect(blok.slice(0, 600)).toContain('ws.send(frame)');
  });

  it('🔴 ④ ŞEKİL: `mission.service`in BASTIĞI gövde kareye çevrilir', () => {
    const ham = JSON.stringify({ type: 'CREATED', signalId: 'sig-1', ts: '2026-09-21T18:00:00.000Z' });
    const kare = sinyalKaresi(ham);
    expect(kare).not.toBeNull();
    const c = JSON.parse(kare as string);
    expect(c.type).toBe(SIGNAL_WS_TYPE);
    expect(c.payload.kind).toBe('CREATED');
    expect(c.payload.signalId).toBe('sig-1');
    expect(c.payload.ts).toBe('2026-09-21T18:00:00.000Z');
  });

  it('UPDATED yolu da tanınır (panelin ikinci düğmesi)', () => {
    const kare = sinyalKaresi(JSON.stringify({ type: 'UPDATED', signalId: 'sig-2', ts: 'x' }));
    expect(JSON.parse(kare as string).payload.kind).toBe('UPDATED');
  });

  it('🔴 KARE SATIR TAŞIMAZ — yalnız "değişti" haberi', () => {
    const kare = sinyalKaresi(JSON.stringify({ type: 'UPDATED', signalId: 'sig-3', ts: 'x' }));
    const c = JSON.parse(kare as string);
    // İçerik dile/oturuma göre çözülür; kare sinyal ALANLARINI taşımamalı.
    expect(Object.keys(c.payload).sort()).toEqual(['kind', 'signalId', 'ts']);
  });

  it('🔴 BOZUK JSON hiçbir şey göndertmez', () => {
    expect(sinyalKaresi('bu json değil')).toBeNull();
    expect(sinyalKaresi('null')).toBeNull();
    expect(sinyalKaresi('"düz dize"')).toBeNull();
  });

  it('🔴 TANINMAYAN TİP hiçbir şey göndertmez', () => {
    expect(sinyalKaresi(JSON.stringify({ type: 'SILINDI', signalId: 'x', ts: 'y' }))).toBeNull();
    expect(sinyalKaresi(JSON.stringify({ type: '', signalId: 'x', ts: 'y' }))).toBeNull();
  });

  it('🔴 KİMLİKSİZ HABER hiçbir şey göndertmez (istemci neyi çekeceğini bilemez)', () => {
    expect(sinyalKaresi(JSON.stringify({ type: 'CREATED', ts: 'y' }))).toBeNull();
    expect(sinyalKaresi(JSON.stringify({ type: 'CREATED', signalId: '   ', ts: 'y' }))).toBeNull();
  });

  it('🔴 ZARF TUZAĞI: PubSubEvent şekli kabul EDİLMEZ (yanlış yol sessizce açılmasın)', () => {
    // Depo başka kanallarda `{version,type,payload,meta}` zarfı kullanıyor.
    // Sinyal yayını zarfsız; zarflı gövde gelirse `payload.type` yoktur ⇒ null.
    const zarf = JSON.stringify({
      version: '1', type: 'signal', payload: { type: 'CREATED', signalId: 'sig-4' }, meta: { ts: 'x', source: 'y' },
    });
    expect(sinyalKaresi(zarf)).toBeNull();
  });
});

/**
 * ① YAYINCI — DAVRANIŞ SÜİTİ.
 *
 * Metin nöbeti çağrının VARLIĞINI görür, KOŞTUĞUNU değil. Mutasyon M2 tam bu
 * boşluğa düştü: `void 0 && publisher.publish(...)` metinde DURUYOR, bir daha
 * hiç çalışmıyordu ve süit yeşil kalmıştı. Burada gerçekten kaydediyoruz ve
 * yayının gidip gitmediğini soruyoruz — panelin iki düğmesi için ayrı ayrı.
 */
describe('SİNYAL CANLI HABERİ · yayın GERÇEKTEN gidiyor mu', () => {
  const ANAHTAR = 'canli-haber-test-anahtari';
  let casus: jest.SpyInstance;

  const govde = (fazla: Record<string, unknown> = {}) => ({
    truePositionLabel: 'LONG',
    currentMarket: 'BULLISH',
    marketTrend: 'UPTREND',
    trendValue: 0.42,
    mediumTermProbability: 'HIGH',
    mtpiValue: 0.31,
    longTermProbability: 'MEDIUM',
    ltpiValue: 0.12,
    description: 'Basket leans to majors.',
    executeAllowed: true,
    executeRules: [],
    assets: [
      { symbol: 'BTC', percentage: 60 },
      { symbol: 'ETH', percentage: 40 },
    ],
    ...fazla,
  });

  const panel = (yol: string, yontem: 'post' | 'patch') =>
    request(app)[yontem](yol).set('X-Admin-Secret', ANAHTAR);

  /** Yalnız SİNYAL kanalına giden yayınlar (bildirim/başka kanal karışmasın). */
  const sinyalYayinlari = () =>
    casus.mock.calls
      .filter(c => c[0] === SIGNAL_UPDATE_CHANNEL)
      .map(c => JSON.parse(String(c[1])) as { type: string; signalId: string; ts: string });

  beforeAll(async () => {
    await resetDatabase();
    await seed();
    process.env.ADMIN_API_SECRET = ANAHTAR;
    // Döngü yolu canlı fiyat çeker — ölçtüğümüz şey o değil.
    jest.spyOn(cycleService, 'ensureSignalCycleForSignal').mockResolvedValue(undefined as never);
  }, 90000);

  beforeEach(() => {
    casus = jest.spyOn(publisher, 'publish').mockResolvedValue(0 as never);
  });

  afterEach(async () => {
    casus.mockRestore();
    await prisma.contentTranslation.deleteMany({ where: { entityType: 'MISSION' } });
    await prisma.mission.deleteMany({});
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await prisma.$disconnect();
  });

  it('🔴 YENİ SİNYAL yazılınca HABER GİDER (kimliğiyle)', async () => {
    const res = await panel('/admin/intel', 'post').send(govde());
    expect(res.status).toBe(201);

    const yayinlar = sinyalYayinlari();
    expect(yayinlar).toHaveLength(1);
    expect(yayinlar[0].type).toBe('CREATED');
    const satir = await prisma.mission.findFirstOrThrow();
    expect(yayinlar[0].signalId).toBe(satir.id);
  }, 30000);

  it('🔴 GÜNCELLEME yazılınca da HABER GİDER (panelin ikinci düğmesi)', async () => {
    await panel('/admin/intel', 'post').send(govde());
    casus.mockClear(); // yeni sinyalin haberini sayma

    const res = await panel('/admin/intel/current', 'patch').send({ currentMarket: 'BEARISH' });
    expect(res.status).toBe(200);

    const yayinlar = sinyalYayinlari();
    expect(yayinlar).toHaveLength(1);
    expect(yayinlar[0].type).toBe('UPDATED');
  }, 30000);

  it('🔴 UÇTAN UCA: yayınlanan gövde fanout karesine ÇEVRİLEBİLİR', async () => {
    await panel('/admin/intel', 'post').send(govde());
    const [yayin] = sinyalYayinlari();
    // Yayıncının bastığı gövdeyi fanout'un fonksiyonuna VERİYORUZ: iki uç
    // arasındaki şekil sözleşmesi burada gerçekten buluşuyor.
    const kare = sinyalKaresi(JSON.stringify(yayin));
    expect(kare).not.toBeNull();
    const c = JSON.parse(kare as string);
    expect(c.type).toBe(SIGNAL_WS_TYPE);
    expect(c.payload.signalId).toBe(yayin.signalId);
  }, 30000);
});
