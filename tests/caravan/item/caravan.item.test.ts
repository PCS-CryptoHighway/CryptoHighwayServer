import app from '../../../src/app';
import { signInTestUser } from '../../../src/utils/firebaseRestApi';
import { seed } from '../../seed/seed.start';
import { resetDatabase } from '../../utils/resetDatabase';
import { itemSeed } from './seed/caravan.item.start';
import request from 'supertest';

let adminUser: {
  idToken: string;
  localId: string;
};

let user: {
  idToken: string;
  localId: string;
};

type CreateCaravanItem = {
  storeProductId: string;
  itemId: string;
  startsAt: string;
  endsAt: string;
};

type UpdateCaravanItem = {
  id: string;
  status?: string;
  startsAt?: string;
  endsAt?: string;
};

beforeAll(async () => {
  await resetDatabase();
  await seed();
  await itemSeed();

  adminUser = await signInTestUser('adminuser@cryptohighway.com', 'Test1234!');
  user = await signInTestUser('user@cryptohighway.com', 'Test1234!');
}, 60000);

const createCaravanItem = async (user: { idToken: string }, body: CreateCaravanItem) => {
  return await request(app)
    .post('/caravan/items')
    .set('Authorization', `Bearer ${user.idToken}`)
    .send(body);
};

const updateCaravanItem = async (user: { idToken: string }, body: UpdateCaravanItem) => {
  return await request(app)
    .put('/caravan/items/' + body.id)
    .set('Authorization', `Bearer ${user.idToken}`)
    .send(body);
};

const deleteCaravanItem = async (user: { idToken: string }, id: string) => {
  return await request(app)
    .delete('/caravan/items/' + id)
    .set('Authorization', `Bearer ${user.idToken}`);
};

const getCaravanItem = async (user: { idToken: string }, id: string) => {
  return await request(app)
    .get('/caravan/items/' + id)
    .set('Authorization', `Bearer ${user.idToken}`);
};

describe('POST /caravan/items', () => {
  // 🔴 SAAT BOMBASI SÖKÜLDÜ (2026-12-02). Bu senaryo SABİT '2026-11-02' yazıyordu ve
  // "ileri tarihli → SCHEDULED" bekliyordu; takvim o günü geçince status tarihten
  // türetildiği için (resolveCaravanItemStatus) ENDED döndü ve test kendiliğinden
  // kırmızıya düştü — kodda hiçbir şey değişmeden. Pencereler artık BUGÜNE göreli
  // (alttaki ACTIVE senaryosunun zaten kullandığı yöntem); 409 senaryosu aynı
  // pencereyi paylaşır, çakışma iddiası korunur.
  const GUN = 86_400_000;
  const taban = (() => {
    const n = new Date();
    return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) + 30 * GUN;
  })();
  const damga = (gun: number, dakika: number) => new Date(taban + gun * GUN + dakika * 60_000).toISOString();
  const PENCERE_1 = { startsAt: damga(0, 5), endsAt: damga(1, 6) };
  const PENCERE_2 = { startsAt: damga(2, 5), endsAt: damga(3, 6) };

  it('should create a caravan item and create again with same store product if the time isnt overlap', async () => {
    const res = await createCaravanItem(adminUser, {
      itemId: 'item-001',
      storeProductId: 'create-caravan-item-store-product-001',
      ...PENCERE_1,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.storeProductId).toBe('create-caravan-item-store-product-001');
    expect(res.body.data.status).toBe('SCHEDULED');
    // 8b5b874 sonrası: startsAt/endsAt UTC-gece-yarısına YUVARLANMAZ, verilen
    // damga aynen saklanır (toUtcMidnight transform kaldırıldı).
    expect(res.body.data.startsAt).toBe(PENCERE_1.startsAt);
    expect(res.body.data.endsAt).toBe(PENCERE_1.endsAt);

    const resCreate = await createCaravanItem(adminUser, {
      itemId: 'item-001',
      storeProductId: 'create-caravan-item-store-product-001',
      ...PENCERE_2,
    });
    expect(resCreate.status).toBe(201);
    expect(resCreate.body.data.storeProductId).toBe('create-caravan-item-store-product-001');
    expect(resCreate.body.data.status).toBe('SCHEDULED');
    expect(resCreate.body.data.startsAt).toBe(PENCERE_2.startsAt);
  });

  it('should not create a caravan item if store product is not found', async () => {
    const res = await createCaravanItem(adminUser, {
      itemId: 'item-001',
      storeProductId: 'invalid-caravan-item-store-product-id',
      startsAt: '2026-11-02T00:05:00.000Z',
      endsAt: '2026-11-03T00:06:00.000Z',
    });
    expect(res.status).toBe(404);
  });

  // 8b5b874: "startsAt only future dates can be entered" doğrulaması KALDIRILDI.
  // Yerine status TARİHTEN TÜRETİLİYOR (resolveCaravanItemStatus). Geçmiş
  // pencere artık 400 değil, ENDED olarak kabul edilir.
  it('geçmiş pencere reddedilmez — status ENDED olarak türetilir', async () => {
    const res = await createCaravanItem(adminUser, {
      itemId: 'item-001',
      storeProductId: 'create-caravan-item-store-product-001',
      startsAt: '2025-10-31T00:05:00.000Z',
      endsAt: '2025-11-02T00:06:00.000Z',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('ENDED');
  });

  it('should not create a caravan item if endsAt is less than startsAt', async () => {
    const res = await createCaravanItem(adminUser, {
      itemId: 'item-001',
      storeProductId: 'create-caravan-item-store-product-001',
      startsAt: '2026-11-02T00:05:00.000Z',
      endsAt: '2026-11-01T00:06:00.000Z',
    });
    expect(res.status).toBe(400);
  });

  it('should not create a caravan item if startsAt and endsAt are less than 1 day apart', async () => {
    const res = await createCaravanItem(adminUser, {
      itemId: 'item-001',
      storeProductId: 'create-caravan-item-store-product-001',
      startsAt: '2026-11-03T00:05:00.000Z',
      endsAt: '2026-11-03T00:07:00.000Z',
    });
    expect(res.status).toBe(400);
  });

  it('should not create a caravan item if item is already active', async () => {
    const res = await createCaravanItem(adminUser, {
      itemId: 'item-001',
      storeProductId: 'create-caravan-item-store-product-001',
      ...PENCERE_1,
    });
    expect(res.status).toBe(409);
  });
});

describe('PUT /caravan/items', () => {
  it('should update a caravan item with status SCHEDULED and startsAt and endsAt', async () => {
    const res = await updateCaravanItem(adminUser, {
      id: 'update-caravan-item-1',
      status: 'SCHEDULED',
      startsAt: '2027-01-01T00:05:00.000Z',
      endsAt: '2027-12-31T00:06:00.000Z',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('SCHEDULED');
    expect(res.body.data.startsAt).toBe('2027-01-01T00:05:00.000Z');
    expect(res.body.data.endsAt).toBe('2027-12-31T00:06:00.000Z');
  });

  it('should update a caravan item with status ACTIVE with startsAt and endsAt', async () => {
    // Pencere şimdiye göre kurulur: geçmiş start + gelecek end → ACTIVE.
    // (Sabit yıl yazılırsa test o tarih geçince kendiliğinden kırmızıya döner.)
    const startsAt = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

    const res = await updateCaravanItem(adminUser, {
      id: 'update-caravan-item-1',
      status: 'ACTIVE',
      startsAt,
      endsAt,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ACTIVE');
    expect(res.body.data.startsAt).toBe(startsAt);
    expect(res.body.data.endsAt).toBe(endsAt);
  });

  // 8b5b874: ENDED'e geçerken endsAt artık "bugün UTC 00:00"a ÇEKİLMİYOR.
  // Gönderilen endsAt aynen yazılır; status ondan türetilir (geçmiş → ENDED).
  it('geçmiş endsAt ile güncelleme ENDED türetir ve damgayı aynen saklar', async () => {
    const res = await updateCaravanItem(adminUser, {
      id: 'active-caravan-item-1',
      status: 'ENDED',
      endsAt: '2026-01-01T00:06:00.000Z',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ENDED');
    expect(res.body.data.endsAt).toBe('2026-01-01T00:06:00.000Z');
  });

  // 8b5b874: "SCHEDULED iken startsAt geçmişte olamaz" kuralı KALDIRILDI —
  // gönderilen status yok sayılır, gerçek status pencereden türetilir.
  it('SCHEDULED istense de geçmiş startsAt + gelecek endsAt → ACTIVE türetilir', async () => {
    const res = await updateCaravanItem(adminUser, {
      id: 'update-caravan-item-1',
      status: 'SCHEDULED',
      startsAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ACTIVE');
  });

  // 8b5b874: "ENDED'e geçmek için startsAt geçmişte olmalı" kuralı KALDIRILDI.
  // forcedStatus yalnızca CANCELED için onurlandırılır; ENDED yok sayılır.
  it('gelecekteki pencerede ENDED istense de SCHEDULED kalır', async () => {
    const res = await updateCaravanItem(adminUser, {
      id: 'scheduled-caravan-item-1',
      status: 'ENDED',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('SCHEDULED');
  });

  it('should not update a caravan item if status is invalid', async () => {
    const res = await updateCaravanItem(adminUser, {
      id: 'update-caravan-item-1',
      status: 'INVALID',
      startsAt: '2026-10-02T00:05:00.000Z',
      endsAt: '2026-11-03T00:06:00.000Z',
    });
    expect(res.status).toBe(400);
  });

  it('should not update a caravan item if endsAt is less than startsAt', async () => {
    const res = await updateCaravanItem(adminUser, {
      id: 'update-caravan-item-1',
      status: 'ACTIVE',
      startsAt: '2026-11-02T00:05:00.000Z',
      endsAt: '2026-11-01T00:06:00.000Z',
    });
    expect(res.status).toBe(400);
  });
});

describe('DELETE /caravan/items', () => {
  it('should delete a caravan item', async () => {
    const res = await deleteCaravanItem(adminUser, 'delete-caravan-item-1');
    expect(res.status).toBe(204);
  });
  it('should not delete a caravan item if it is not found', async () => {
    const res = await deleteCaravanItem(adminUser, 'invalid-caravan-item-id');
    expect(res.status).toBe(404);
  });
  it('should not delete a caravan item if it is not authorized', async () => {
    const res = await deleteCaravanItem(user, 'delete-caravan-item-1');
    expect(res.status).toBe(403);
  });
});

describe('GET /caravan/items/:id & /caravan/items/current', () => {
  it('should get a caravan item', async () => {
    const res = await getCaravanItem(adminUser, 'caravan-item-001');
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe('caravan-item-001');
  });
  it('should not get a caravan item if it is not found', async () => {
    const res = await getCaravanItem(adminUser, 'invalid-caravan-item-id');
    expect(res.status).toBe(404);
  });
  it('should return 404 for a non-active caravan item as user', async () => {
    // Users can only see ACTIVE items; SCHEDULED items return 404
    const res = await getCaravanItem(user, 'scheduled-caravan-item-1');
    expect(res.status).toBe(404);
  });
  it('should get active caravan items', async () => {
    const res = await getCaravanItem(user, 'current');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    const now = new Date();
    for (const item of res.body.data) {
      const startsAt = new Date(item.startsAt);
      const endsAt = new Date(item.endsAt);
      expect(startsAt instanceof Date && !isNaN(startsAt.getTime())).toBe(true);
      expect(endsAt instanceof Date && !isNaN(endsAt.getTime())).toBe(true);
      const inRange = startsAt.getTime() <= now.getTime() && now.getTime() < endsAt.getTime();
      expect(inRange).toBe(true);
    }
  });
});
