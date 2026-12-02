import { Request, Response, NextFunction } from 'express';
import { getPrices, getChart, getTickers, getCoinInfo } from './market.service';
import { firstQuery } from '../../core/http/query';
import { fiyatOlcumu } from '../../sockets/fiyatAnlik';

/** GET /market/prices — tüm coinlerin anlık fiyatları */
export const getPricesHandler = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    // fix/pro-veri-akisi-2-0 — `olcum` add-only: 2.0/1.3.1 REST yedeği bununla
    // çalışır (bkz. sockets/fiyatAnlik.ts › fiyatOlcumu). Okunamazsa `{}`.
    const [prices, olcum] = await Promise.all([getPrices(), fiyatOlcumu()]);
    res.json({ data: prices, olcum });
  } catch (error) {
    next(error);
  }
};

/** GET /market/chart?symbol=BTC&interval=1D — fiyat grafiği */
export const getChartHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // PK-teknik-07 (2026-08-22) — KUSUR: burada `(req.query.symbol as string)`
    // duruyordu. `as` bir DENETİM değil bir İDDİADIR; derlenmiş JS'te yoktur.
    // `?symbol=BTC&symbol=ETH` Express'te DİZİ üretir, iddia onu susturur,
    // dizi `getChart`e geçer ve ilk satırdaki `symbol.toUpperCase()` patlar →
    // errorMiddleware HttpError olmayanı 500'e yükseltir. Bu rota app.ts'te
    // `app.use(authenticator)`dan ÖNCE mount edildiği için 500 KİMLİKSİZ
    // üretilebiliyordu. `firstQuery` cast yerine çalışma-zamanı daraltması
    // yapar (core/http/query.ts).
    //
    // `??` DEĞİL `||`: boş dize (`?symbol=`) bugün de `||` ile 'BTC'ye
    // düşüyor. `||` korunduğunda çalışan hiçbir girdinin davranışı değişmez,
    // yalnız çöken girdiler düzelir. Gerekçe tablosu query.ts başlığında.
    //
    // interval'e NORMALIZE UYGULANMAZ: market.service.ts '1m' (dakika/tick)
    // ile '1M' (ay/CoinGecko) ayrımını CASE ile yapar — blanket upper/lower
    // o iki yolu çakıştırır.
    const symbol = firstQuery(req.query.symbol) || 'BTC';
    const interval = firstQuery(req.query.interval) || '1D';
    const chart = await getChart(symbol, interval);
    res.json({ data: chart });
  } catch (error) {
    next(error);
  }
};

/** GET /market/tickers — 24h stats tüm coinler */
export const getTickersHandler = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const tickers = await getTickers();
    res.json({ data: tickers });
  } catch (error) {
    next(error);
  }
};

/** GET /market/coins/:symbol — coin açıklaması */
export const getCoinInfoHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const info = await getCoinInfo(req.params.symbol);
    if (!info) {
      res.status(404).json({ error: 'Coin not found' });
      return;
    }
    res.json({ data: info });
  } catch (error) {
    next(error);
  }
};
