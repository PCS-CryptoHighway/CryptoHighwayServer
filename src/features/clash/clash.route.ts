import { Router } from 'express';
import {
  createClashHandler,
  acceptClashHandler,
  submitTurnHandler,
  raiseStakeHandler,
  retreatHandler,
  getClashHandler,
  listClashesHandler,
  clashLadderHandler,
  clashCardsHandler,
  joinQueueHandler,
  leaveQueueHandler,
  queueStateHandler,
} from './clash.controller';

const router = Router();

/**
 * @openapi
 * /clashes:
 *   post:
 *     summary: Meydan oku (rekabetçi kart maçı)
 *     description: >
 *       6 tur · 3 alan (BTC/ETH/SOL) · enerji = tur · alan başına 4 kart.
 *       Deste İKİ OYUNCUDA DA AYNI — sahiplik gücü değiştirmez, sıralama
 *       satın alınamaz. Bahis SIRALAMA PUANIDIR, para değil.
 *     tags: [Clash]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [opponentId]
 *             properties:
 *               opponentId: { type: string }
 *     responses:
 *       201: { description: Davet gönderildi }
 *       403: { description: CLASH_BLOCKED }
 *   get:
 *     summary: Açık maçlar
 *     tags: [Clash]
 *     responses:
 *       200: { description: Maçlar }
 */
router.post('/', createClashHandler);
router.get('/', listClashesHandler);

/**
 * @openapi
 * /clashes/ladder:
 *   get:
 *     summary: Sıralama tablosu
 *     description: >
 *       Bahsin yatırıldığı yer. Puan 0'ın altına inmez. Satır alanları:
 *       userId · points · wins · losses · draws · retreats · name · username.
 *       `/leaderboards` ile aynı şekil — `name` ham (null olabilir),
 *       `username` her zaman dolu (misafirde kod adı); istemci
 *       `name ?? username` basar.
 *     tags: [Clash]
 *     responses:
 *       200: { description: Sıralama }
 */
// ⚠ SIRA ZORUNLU: `/queue` `/:id`DEN ÖNCE. Sonra gelseydi Express `queue`
// dizesini bir maç id'si sanardı ve uç sessizce 404 dönerdi — özellik VAR
// ama ULAŞILAMAZ olurdu.
router.post('/queue', joinQueueHandler);
router.delete('/queue', leaveQueueHandler);
router.get('/queue', queueStateHandler);
router.get('/ladder', clashLadderHandler);
/**
 * @openapi
 * /clashes/cards:
 *   get:
 *     summary: Kart kataloğu (güç · maliyet · yetenek)
 *     tags: [Clash]
 *     responses:
 *       200: { description: Katalog }
 */
// ⚠ `/:id`DEN ÖNCE — yoksa Express `cards` dizesini maç id'si sanar.
router.get('/cards', clashCardsHandler);

/**
 * @openapi
 * /clashes/{id}:
 *   get:
 *     summary: Maç görünümü (SANA göre)
 *     description: >
 *       🔴 Rakibin AÇILMAMIŞ turu bu cevapta YOKTUR — sorgudan çıkarılır,
 *       gönderilip "gösterme" denmez. Eş zamanlı açılışın tüm anlamı budur.
 *     tags: [Clash]
 *     responses:
 *       200: { description: Görünüm }
 *       403: { description: CLASH_NOT_PLAYER }
 */
router.get('/:id', getClashHandler);

/**
 * @openapi
 * /clashes/{id}/accept:
 *   post:
 *     summary: Daveti kabul et (yalnız davet edilen)
 *     tags: [Clash]
 *     responses:
 *       200: { description: Maç başladı }
 *       403: { description: CLASH_NOT_INVITEE }
 */
router.post('/:id/accept', acceptClashHandler);

/**
 * @openapi
 * /clashes/{id}/turn:
 *   post:
 *     summary: Turunu teslim et (tek seferlik)
 *     description: >
 *       İki taraf da teslim edince tur AÇILIR. Aynı tur ikinci kez teslim
 *       edilemez — edilebilseydi oyuncu rakibin açılan hamlesini görüp
 *       kendi hamlesini değiştirirdi.
 *     tags: [Clash]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               moves:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [cardKey, slot]
 *                   properties:
 *                     cardKey: { type: string }
 *                     slot: { type: integer, minimum: 0, maximum: 2 }
 *     responses:
 *       200: { description: Teslim alındı }
 *       400: { description: CLASH_NOT_ENOUGH_ENERGY · CLASH_NOT_IN_HAND · CLASH_LOCATION_LOCKED · CLASH_LOCATION_FULL · CLASH_CARD_ALREADY_PLAYED }
 *       409: { description: CLASH_TURN_RACE }
 */
router.post('/:id/turn', submitTurnHandler);

/**
 * @openapi
 * /clashes/{id}/raise:
 *   post:
 *     summary: Bahsi yükselt (her oyuncu BİR kez, tavan 4)
 *     description: Tavan olmasaydı bir maç sıralamanın tamamını yakabilirdi.
 *     tags: [Clash]
 *     responses:
 *       200: { description: Bahis yükseldi }
 *       400: { description: CLASH_ALREADY_RAISED · CLASH_STAKE_MAX }
 */
router.post('/:id/raise', raiseStakeHandler);

/**
 * @openapi
 * /clashes/{id}/retreat:
 *   post:
 *     summary: Çekil — ŞU ANKİ bahsi kaybedersin, sonraki katlamayı değil
 *     description: >
 *       Bahis çekilme anında donar. Donmasaydı çekilmek bir kaçış yolu değil
 *       bir tuzak olurdu ve modun kalbi olan karar hiç doğmazdı.
 *     tags: [Clash]
 *     responses:
 *       200: { description: Çekildin }
 */
router.post('/:id/retreat', retreatHandler);

export default router;
