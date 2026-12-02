/**
 * WS AÇILIŞ FİYAT KARESİ — ÜRETİM bağlantı yolundan (fix/pro-veri-akisi-2-0)
 *
 * `initWebSocketServer`in gerçek `connection` işleyicisine sahte soket bağlanır;
 * Redis'te taze bir BTC tiki vardır. İddialar:
 *   W1 · bağlanan oyuncu canlı flush'ı beklemeden `market:price_update` alır
 *        (fiyat + asOf, AYIRT EDİLEBİLİR değer).
 *   W2 · anlık görüntü okunurken canlı çerçeve gittiyse anlık görüntü (daha
 *        eski) YOLLANMAZ — fiyat geriye sıçramaz.
 *
 * MUTASYONLAR: wssOnline'da açılış çağrısı sökülür ⇒ W1 kırmızı ·
 * `ws.canliFiyatAldi` kapısı sökülür ⇒ W2 kırmızı.
 */
import { EventEmitter } from 'events';

const verifyIdToken = jest.fn();
jest.mock('../../src/core/config/firebase', () => ({
  __esModule: true,
  default: { auth: () => ({ verifyIdToken: (...a: unknown[]) => verifyIdToken(...a) }) },
}));

const abonelikler = new Map<string, (m: string) => void>();
let tikOkumaBekletici: Promise<void> = Promise.resolve();
const TIK_AN = { deger: 0 };
jest.mock('../../src/core/config/redis', () => {
  const yok = jest.fn().mockResolvedValue(0);
  return {
    __esModule: true,
    default: {
      sIsMember: jest.fn().mockResolvedValue(false),
      hSet: jest.fn().mockResolvedValue(0),
      zRange: jest.fn(async (anahtar: string) => {
        await tikOkumaBekletici;
        return anahtar === 'market:ticks:BTC:1s' ? [`${TIK_AN.deger}:87654.5`] : [];
      }),
    },
    publisher: { sAdd: yok, sRem: yok, del: yok, sIsMember: jest.fn().mockResolvedValue(false), hSet: yok, sMembers: jest.fn().mockResolvedValue([]), sCard: yok },
    subscriber: {
      subscribe: jest.fn(async (kanal: string, f: (m: string) => void) => {
        abonelikler.set(kanal, f);
      }),
    },
  };
});
jest.mock('../../src/features/mission/mission.progress.service', () => ({
  ensureDailySync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/lfa/lfa.redis', () => ({
  initLFAState: jest.fn().mockResolvedValue(undefined),
  getLFAState: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../src/features/lfa/lfa.service', () => ({ formatHugeNumber: (s: string) => s }));
jest.mock('../../src/features/lfa/lfa.socket', () => ({
  handleLFAAction: jest.fn().mockResolvedValue(undefined),
  resendPendingDrop: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/leverage/activeMission/activeMission.service', () => ({
  closeActiveMission: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../src/workers/notification-event.worker', () => ({ NOTIFICATION_CHANNEL: 'notifications:new' }));

import type { WebSocketServer } from 'ws';
import { initWebSocketServer, initializeRedisSubscriptionsForWs } from '../../src/sockets/wssOnline';

class SahteSoket extends EventEmitter {
  readyState = 1;
  gonderilen: string[] = [];
  send(v: string) {
    this.gonderilen.push(v);
  }
  close() {
    this.readyState = 3;
  }
  ping() {}
  terminate() {
    this.readyState = 3;
  }
  fiyatKareleri(): Array<{ prices: Record<string, number>; asOf?: Record<string, number> }> {
    return this.gonderilen
      .map(k => JSON.parse(k) as { type: string; payload: { prices: Record<string, number>; asOf?: Record<string, number> } })
      .filter(k => k.type === 'market:price_update')
      .map(k => k.payload);
  }
}

type Kanca = (ws: SahteSoket, req: { url: string }) => Promise<void> | void;
const kancalar: Kanca[] = [];
/** Gerçek `ws` gibi: her `connection` dinleyicisi (nabız + ana işleyici) koşar. */
const baglan = async (ws: SahteSoket, req: { url: string }) => {
  await Promise.all(kancalar.map(k => k(ws, req)));
};
const bekle = (ms = 30) => new Promise(r => setTimeout(r, ms));

beforeAll(async () => {
  const sahteWss = {
    clients: new Set(),
    on: (olay: string, kanca: Kanca) => {
      if (olay === 'connection') kancalar.push(kanca);
    },
  } as unknown as WebSocketServer;
  initWebSocketServer(sahteWss);
  await initializeRedisSubscriptionsForWs(sahteWss);
});

it('W1 · bağlanan oyuncu taze fiyatı canlı flush beklemeden alır', async () => {
  TIK_AN.deger = Date.now() - 300;
  verifyIdToken.mockResolvedValueOnce({ uid: 'fiyat-w1', exp: Math.floor(Date.now() / 1000) + 3600 });
  const ws = new SahteSoket();
  await baglan(ws, { url: '/?token=t' });
  await bekle();
  expect(ws.fiyatKareleri()).toEqual([{ prices: { BTC: 87654.5 }, asOf: { BTC: TIK_AN.deger } }]);
});

it('W2 · okuma sürerken canlı çerçeve gittiyse eski anlık görüntü YOLLANMAZ', async () => {
  TIK_AN.deger = Date.now() - 300;
  let birak!: () => void;
  tikOkumaBekletici = new Promise<void>(r => (birak = r));
  verifyIdToken.mockResolvedValueOnce({ uid: 'fiyat-w2', exp: Math.floor(Date.now() / 1000) + 3600 });
  const ws = new SahteSoket();
  await baglan(ws, { url: '/?token=t' });

  const canli = abonelikler.get('market:price_update');
  expect(canli).toBeDefined();
  canli!(JSON.stringify({ payload: { prices: { BTC: 99999 } } }));
  birak();
  await bekle();
  tikOkumaBekletici = Promise.resolve();

  expect(ws.fiyatKareleri()).toEqual([{ prices: { BTC: 99999 } }]);
});
