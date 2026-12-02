/**
 * WS NABZI — sunucu tarafı ping/pong (fix/pro-veri-akisi-2-0, 2026-12-02)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 2.0 sunucusundan (sk dalı `wsNabiz.ts`) taşındı.
 *
 * Eski hâl sunucudan hiç ping atmıyordu. Telefon ağ değiştirince / uykuya
 * geçince TCP sessizce ölür, `close` gelmez: sunucu o soketi `clients`te
 * "bağlı" sanmaya devam eder (çevrimiçi sayısı şişer, pozisyon/PnL kareleri
 * ölü sokete yazılır). Aynı kullanıcı yeniden bağlandığında `sessionReplaced`
 * ölü sokete gider.
 *
 * Her `aralikMs`de: önceki turdan beri pong (ya da mesaj) gelmeyen soket
 * `terminate()` edilir → `close` işleyicisi koşar, temizlik yapılır. Kalanlara
 * ping atılır. iOS URLSessionWebSocketTask pong'u kendiliğinden yanıtlar —
 * istemcide kod değişikliği GEREKMEZ.
 */
import type { WebSocket, WebSocketServer } from 'ws';

export const WS_NABIZ_MS = 30_000;

type NabizliSoket = WebSocket & { isAlive?: boolean };

export function wsNabziKur(wss: WebSocketServer, aralikMs: number = WS_NABIZ_MS): () => void {
  const canli = (ws: NabizliSoket) => {
    ws.isAlive = true;
  };

  wss.on('connection', (ws: NabizliSoket) => {
    ws.isAlive = true;
    ws.on('pong', () => canli(ws));
    ws.on('message', () => canli(ws));
  });

  let zamanlayici: ReturnType<typeof setInterval> | null = setInterval(() => {
    for (const ws of (wss.clients ?? []) as Set<NabizliSoket>) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // kapanmakta olan soket — bir sonraki turda terminate edilir
      }
    }
  }, aralikMs);
  zamanlayici.unref?.();

  const durdur = () => {
    if (zamanlayici) {
      clearInterval(zamanlayici);
      zamanlayici = null;
    }
  };
  wss.on('close', durdur);
  return durdur;
}
