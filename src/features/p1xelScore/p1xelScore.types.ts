export interface PnLResponse {
  currentNetWorth: number;
  pnl24h: {
    value: number;
    percentage: number;
  };
  pnl7d: {
    value: number;
    percentage: number;
  };
}

/**
 * İÇ tip — hiçbir yanıtta bu şekilde gitmez (istemci yalnız `total`ı
 * `PnLResponse.currentNetWorth` olarak görür; anlık görüntü `total`ı yazar).
 */
export interface NetWorthBreakdown {
  p1xBalance: number;
  p1xReserved: number;
  inventoryValue: number;
  /** Açık pozisyonlar: Σ max(0, teminat + ödenecek uPnL) — `acikPozisyonDegeri`. */
  positionValue: number;
  total: number;
}

export type PnlPeriod = '24h' | '7d' | '30d' | 'all';

export interface UnifiedPnlStatsResponse {
  balance: {
    value: number;
    goldValue: number;
  };
  totalPnl: {
    value: number;
    percentage: number;
    trend: 'positive' | 'negative' | 'neutral';
  };
  unrealizedPnl: {
    value: number;
    percentage: number;
    trend: 'positive' | 'negative' | 'neutral';
  };
  realizedPnl: {
    value: number;
    percentage: number;
    trend: 'positive' | 'negative' | 'neutral';
  };
}
