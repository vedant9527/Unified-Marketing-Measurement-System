export type ChannelKind = 'offline' | 'digital';

export interface Channel {
  id: string;
  name: string;
  kind: ChannelKind;
}

/** Weekly marketing data. All series have length `weeks`. */
export interface Dataset {
  channels: Channel[];
  weeks: number;
  startDate: string;
  spend: Float64Array[];
  revenue: Float64Array;
  /** Standardized control series (mean 0, sd 1). */
  controls: Float64Array[];
  controlNames: string[];
  /** 1 in holiday weeks, else 0. */
  holidays: Float64Array;
}

/** A geo holdout readout: `holdout` share of geos went dark for weeks [start, end). */
export interface LiftTest {
  channel: number;
  start: number;
  end: number;
  /** Weeks after `end` still counted in the readout. */
  cooldown: number;
  holdout: number;
  /** Measured incremental revenue lost in the held-out geos. */
  incremental: number;
  /** 90% interval of the measurement. */
  lo: number;
  hi: number;
}

export interface Hyper {
  theta: number;
  kMult: number;
  s: number;
}

/** Steady-state weekly response for one channel: beta * hill(x / (1 - theta); K, s). */
export interface ResponseParams {
  beta: number;
  theta: number;
  K: number;
  s: number;
}
