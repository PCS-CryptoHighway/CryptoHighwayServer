/**
 * BOSS FAZI BAYRAĞI — işçi → yayın → iletici → telefon karesi (2026-12-03 · RSI-LFA-FPS §1 madde 3)
 *
 * KUSUR: `lfa:decay_update`i ileten abone, telefona giden kareye SABİT `isOmegatsuActive: false` yazıyordu.
 * Ateş yükü olan oyuncuda bu kare 100 ms'de bir gider: boss fazı sürerken telefon "faz kapandı" duyuyor,
 * sıradaki dokunuşun cevabı fazı yeniden açıyordu. Ekran yanıp sönüyor, mantra sesi her açılışta yeniden çalıyordu.
 *
 * Zincir ÜRETİM koduyla uçtan uca kurulur; sahte olan yalnız Redis ile soket. Gerçek işçi turu → gerçek yayın
 * gövdesi → gerçek abone → sokete yazılan kare. Yayıncı ile iletici aynı alanı konuşmazsa burası kırılır.
 *
 *  F1 ateş turu faz sürerken "açık", faz bitince ilk turda "kapalı" der (39 tur, tek kapanış)
 *  F2 combo düşüşü aynı bayrağı taşır; combo'yu 0'a indiren SON yayın bayrağı açık bırakmaz
 *  F3 "yük söndü" yayını aynı bayrağı taşır
 *  F4 eski biçimli yayın (alan yok) "kapalı"
 *  F5 iletici ile bağlantı anı (`pushCurrentLFAState`) her sınırda AYNI cevabı verir
 *  F6 karenin kalanı ve Redis tur sayısı değişmedi (ek okuma yok)
 */
import { EventEmitter } from 'events';

type Durum = Record<string, string>;
const durumlar = new Map<string, Durum>();
const kumeler = new Map<string, Set<string>>();
const aboneler = new Map<string, (m: string) => void>();
const komutlar: string[] = [];
const oku = (k: string): Durum => durumlar.get(k) ?? {};
const yaz = (k: string, alanlar: Durum) => durumlar.set(k, { ...oku(k), ...alanlar });

const verifyIdToken = jest.fn();
jest.mock('../../src/core/config/firebase', () => ({
  __esModule: true,
  default: { auth: () => ({ verifyIdToken: (...a: unknown[]) => verifyIdToken(...a) }) },
}));
jest.mock('../../src/core/config/logger', () => {
  const sus = () => undefined;
  return { __esModule: true, default: { info: sus, warn: sus, error: sus, debug: sus } };
});
jest.mock('../../src/core/config/redis', () => {
  const izole = {
    isOpen: true,
    isWatching: false,
    on: () => izole,
    connect: async () => izole,
    destroy: () => undefined,
    watch: async () => komutlar.push('izole:watch'),
    unwatch: async () => komutlar.push('izole:unwatch'),
    hGetAll: async (k: string) => {
      komutlar.push('izole:hGetAll');
      return { ...oku(k) };
    },
    multi: () => {
      const kuyruk: Array<() => void> = [];
      const zincir = {
        hSet: (k: string, alan: string, v: string) => {
          kuyruk.push(() => yaz(k, { [alan]: v }));
          return zincir;
        },
        exec: async () => {
          komutlar.push('izole:exec');
          kuyruk.forEach(f => f());
          return ['OK'];
        },
      };
      return zincir;
    },
  };
  const istemci = {
    duplicate: () => izole,
    zRange: async () => [],
    sIsMember: async () => false,
    sAdd: async () => 1,
    sCard: async () => 0,
    del: async () => 0,
    sMembers: async (k: string) => {
      komutlar.push('sMembers');
      return [...(kumeler.get(k) ?? [])];
    },
    sRem: async (k: string, uye: string) => {
      komutlar.push('sRem');
      return kumeler.get(k)?.delete(uye) ? 1 : 0;
    },
    hmGet: async (k: string, alanlar: string[]) => {
      komutlar.push('hmGet');
      return alanlar.map(a => oku(k)[a] ?? null);
    },
    hSet: async (k: string, alanlar: Durum) => {
      komutlar.push('hSet');
      yaz(k, alanlar);
      return 1;
    },
    // Lua koşmaz; betik içindeki donuk eşikten tanınır (1900 = combo düşüşü, 100000 = yük ömrü).
    eval: async (betik: string, { keys, arguments: [an] }: { keys: string[]; arguments: string[] }) => {
      komutlar.push('eval');
      if (!betik.includes('1900')) return 1;
      return keys.map(k => (oku(k).combo !== '0' && Number(an) - Number(oku(k).last_damage_ts) >= 1900 ? 1 : 0));
    },
    publish: async (kanal: string, govde: string) => {
      komutlar.push('publish');
      aboneler.get(kanal)?.(govde);
      return 1;
    },
  };
  return {
    __esModule: true,
    default: istemci,
    publisher: istemci,
    subscriber: { subscribe: async (kanal: string, f: (m: string) => void) => void aboneler.set(kanal, f) },
  };
});
jest.mock('../../src/features/mission/mission.progress.service', () => ({ ensureDailySync: async () => undefined }));
jest.mock('../../src/features/lfa/lfa.redis', () => ({
  initLFAState: async () => undefined,
  getLFAState: async (uid: string) => durumlar.get(`lfa:state:${uid}`) ?? null,
}));
jest.mock('../../src/features/lfa/lfa.service', () => ({ formatHugeNumber: (s: string) => `~${s}` }));
jest.mock('../../src/features/lfa/lfa.socket', () => ({
  handleLFAAction: async () => undefined,
  resendPendingDrop: async () => undefined,
}));
jest.mock('../../src/features/leverage/activeMission/activeMission.service', () => ({ closeActiveMission: async () => null }));
jest.mock('../../src/workers/notification-event.worker', () => ({ NOTIFICATION_CHANNEL: 'notifications:new' }));

import type { WebSocketServer } from 'ws';
import { initWebSocketServer, initializeRedisSubscriptionsForWs } from '../../src/sockets/wssOnline';
import { startLFAFireWorker } from '../../src/workers/lfa-fire.worker';
import { startLFADecayWorker } from '../../src/workers/lfa-decay.worker';

type Kare = { isOmegatsuActive: boolean; rawCombo: string; fireStacks: number };
class SahteSoket extends EventEmitter {
  readyState = 1;
  kareler: Kare[] = [];
  send(v: string) {
    const k = JSON.parse(v) as { type: string; payload: Kare };
    if (k.type === 'lfa:state_update') this.kareler.push(k.payload);
  }
  close() {}
  ping() {}
  terminate() {}
}

type Kanca = (ws: SahteSoket, req: { url: string }) => Promise<void> | void;
const kancalar: Kanca[] = [];
let sira = 0;
/** Gerçek `connection` işleyicisinden bağlanır; ilk kare `pushCurrentLFAState`indir. */
const baglan = async (durum: Durum): Promise<{ uid: string; anahtar: string; ws: SahteSoket }> => {
  const uid = `faz-${++sira}`;
  const anahtar = `lfa:state:${uid}`;
  durumlar.set(anahtar, { combo: '1000', score: '5', last_damage_ts: String(simdi), ...durum });
  verifyIdToken.mockResolvedValueOnce({ uid, exp: Math.floor(simdi / 1000) + 3600 });
  const ws = new SahteSoket();
  await Promise.all(kancalar.map(k => k(ws, { url: '/?token=t' })));
  await new Promise(r => setTimeout(r, 5));
  expect(ws.kareler).toHaveLength(1); // VAKUM: bağlandı ve açılış karesini aldı
  return { uid, anahtar, ws };
};

const T0 = 1_900_000_000_000;
let simdi = T0;
let atesTuru: () => Promise<void>;
let dususTuru: () => Promise<void>;

/** İşçinin `setInterval` gövdesini yakalar — turlar elle ve sırayla koşar, zamanlamaya bırakılmaz. */
const turuYakala = (baslat: () => void): (() => Promise<void>) => {
  let tur: (() => Promise<void>) | undefined;
  const casus = jest.spyOn(global, 'setInterval').mockImplementation(((f: () => Promise<void>) => {
    tur = f;
    return 0;
  }) as never);
  baslat();
  casus.mockRestore();
  if (!tur) throw new Error('işçi turu yakalanamadı — vakum');
  return tur;
};

beforeAll(async () => {
  jest.spyOn(Date, 'now').mockImplementation(() => simdi);
  const sahteWss = {
    clients: new Set(),
    on: (olay: string, kanca: Kanca) => void (olay === 'connection' && kancalar.push(kanca)),
  } as unknown as WebSocketServer;
  initWebSocketServer(sahteWss);
  await initializeRedisSubscriptionsForWs(sahteWss);
  atesTuru = turuYakala(startLFAFireWorker);
  dususTuru = turuYakala(startLFADecayWorker);
});

beforeEach(() => {
  simdi = T0;
  durumlar.clear();
  kumeler.clear();
});
afterAll(() => jest.restoreAllMocks());

const atesli = (bitis: string): Durum => ({ fire_stacks: '4', fire_last_stack_ts: String(T0), omegatsu_end_ts: bitis });
const sonKare = (ws: SahteSoket) => ws.kareler[ws.kareler.length - 1];

it('🔴 F1 ateş turu: faz boyunca 38 kare "açık", faz bitince ilk kare "kapalı"', async () => {
  const { uid, anahtar, ws } = await baglan(atesli(String(T0 + 3700)));
  kumeler.set('lfa:fire_active_users', new Set([uid]));
  ws.kareler.length = 0;
  for (let ms = 0; ms <= 3800; ms += 100) {
    simdi = T0 + ms;
    await atesTuru();
  }
  expect(ws.kareler.map(k => k.isOmegatsuActive)).toEqual([...Array(38).fill(true), false]);
  expect(oku(anahtar).combo).toBe(String(1000 + 39 * 4)); // mekanik aynı: tur başına +yük
});

it('🔴 F2 combo düşüşü: faz sürerken "açık", bitince "kapalı"; combo 0 olan son yayın bayrağı açık bırakmaz', async () => {
  const { uid, ws } = await baglan({ combo: '2', omegatsu_end_ts: String(T0 + 3700) });
  kumeler.set('ws:online_users', new Set([uid]));
  for (const ms of [1900, 3800]) {
    simdi = T0 + ms;
    await dususTuru();
  }
  expect(ws.kareler.slice(1).map(k => [k.rawCombo, k.isOmegatsuActive])).toEqual([['1', true], ['0', false]]);

  // Combo 1 ile faza giren oyuncu: düşüş faz İÇİNDE 0'a iner, ardından kapatacak yayın gelmez.
  simdi = T0;
  const tek = await baglan({ combo: '1', omegatsu_end_ts: String(T0 + 3700) });
  kumeler.set('ws:online_users', new Set([tek.uid]));
  simdi = T0 + 1900;
  await dususTuru();
  expect([sonKare(tek.ws).rawCombo, sonKare(tek.ws).isOmegatsuActive]).toEqual(['0', false]);
});

it('🔴 F3 "yük söndü" yayını fazı kapatmaz', async () => {
  const { uid, ws } = await baglan({ ...atesli(String(T0 + 3700)), fire_last_stack_ts: String(T0 - 100_000) });
  kumeler.set('lfa:fire_active_users', new Set([uid]));
  await atesTuru();
  expect(kumeler.get('lfa:fire_active_users')!.size).toBe(0); // gerçekten söndü
  expect([sonKare(ws).fireStacks, sonKare(ws).isOmegatsuActive]).toEqual([0, true]);
});

it('F4 eski biçimli yayın (alan yok) "kapalı" kalır', async () => {
  const { uid, ws } = await baglan(atesli(String(T0 + 3700)));
  aboneler.get('lfa:decay_update')!(JSON.stringify({ userId: uid, combo: '7', score: '1', fireStacks: 2 }));
  expect(ws.kareler).toHaveLength(2);
  expect(sonKare(ws)).toMatchObject({ rawCombo: '7', isOmegatsuActive: false });
});

it('🔴 F5 iletici ile bağlantı anı her sınırda aynı cevabı verir', async () => {
  for (const [bitis, acik] of [['0', false], ['', false], [String(T0 - 1), false], [String(T0), true], [String(T0 + 1), true]] as const) {
    const { uid, ws } = await baglan(atesli(bitis));
    kumeler.set('lfa:fire_active_users', new Set([uid]));
    await atesTuru();
    expect([bitis, ...ws.kareler.map(k => k.isOmegatsuActive)]).toEqual([bitis, acik, acik]);
  }
});

it('F6 karenin kalanı aynı; ek Redis turu yok (ateş · sönüş · düşüş)', async () => {
  const { uid, ws } = await baglan(atesli(String(T0 + 3700)));
  kumeler.set('lfa:fire_active_users', new Set([uid]));
  komutlar.length = 0;
  await atesTuru();
  expect(komutlar).toEqual(['sMembers', 'hmGet', 'izole:watch', 'izole:hGetAll', 'izole:exec', 'publish']);
  expect(sonKare(ws)).toEqual({
    rawCombo: '1004',
    displayCombo: '1004',
    rawScore: '5',
    displayScore: '~5',
    isOmegatsuActive: true,
    isOmegatsuTriggered: false,
    p1xEarned: '0',
    fireStacks: 4,
  });

  yaz(`lfa:state:${uid}`, { fire_last_stack_ts: String(T0 - 100_000) });
  komutlar.length = 0;
  await atesTuru();
  expect(komutlar).toEqual(['sMembers', 'hmGet', 'hSet', 'sRem', 'hmGet', 'publish']);

  kumeler.set('ws:online_users', new Set([uid]));
  simdi = T0 + 1900;
  komutlar.length = 0;
  await dususTuru();
  expect(komutlar).toEqual(['sMembers', 'eval', 'izole:watch', 'izole:hGetAll', 'izole:exec', 'publish', 'eval']);
});
