// 比赛回放录制、帧编解码与本地存储
// 模拟以 30Hz 跑，每 frameEvery 步存一帧（默认 10Hz），量化成整数数组压缩体积。

import { SIM } from './constants';
import { getField } from './data';
import type { MatchConfig, MatchRecord, PackedFrame, ReplayData, RiderState, RiderStats, TeamId, TeamStats } from './types';
import type { MatchSim } from './sim';

const STORAGE_KEY = 'diaoyang.matches.v1';

export interface UnpackedRider {
  id: number;
  x: number;
  y: number;
  facing: number;
  speed: number;
  stamina: number;
  pickup: number;
}

export interface UnpackedFrame {
  riders: UnpackedRider[];
  goatPhase: 0 | 1 | 2;
  gx: number;
  gy: number;
  carrier: number;
  time: number;
}

export class ReplayRecorder {
  readonly frames: PackedFrame[] = [];
  private stepCount = 0;

  constructor(readonly sim: MatchSim) {}

  /** 每个模拟步调用，按 frameEvery 抽帧 */
  record(): void {
    if (this.stepCount % SIM.frameEvery === 0) {
      this.frames.push(this.sim.packFrame());
    }
    this.stepCount++;
  }

  build(): ReplayData {
    const field = getField(this.sim.config.fieldId);
    const s = this.sim;
    return {
      config: s.config,
      width: s.fieldW,
      height: s.fieldH,
      goalRadius: s.goalRadius,
      dt: SIM.dt * SIM.frameEvery,
      frameEvery: SIM.frameEvery,
      events: s.events.slice(),
      frames: this.frames.slice(),
      result: {
        redScore: s.redScore,
        blueScore: s.blueScore,
        redStats: { ...s.teamStats.red },
        blueStats: { ...s.teamStats.blue },
        riderResults: s.riders.map((r) => ({
          team: r.team,
          name: r.name,
          horseName: r.horseName,
          riderTypeName: r.riderTypeName,
          stats: { ...r.stats }
        }))
      }
    };
  }
}

/** 解码一帧快照（packFrame 的逆过程） */
export function unpackFrame(frame: PackedFrame): UnpackedFrame {
  const riders: UnpackedRider[] = [];
  let i = 0;
  for (; i < frame.length; i += 7) {
    if (frame[i] === -1) {
      i++;
      break;
    }
    riders.push({
      id: frame[i],
      x: frame[i + 1] / 10,
      y: frame[i + 2] / 10,
      facing: frame[i + 3] / 1000,
      speed: frame[i + 4] / 10,
      stamina: frame[i + 5] / 100,
      pickup: frame[i + 6] / 100
    });
  }
  // 羊段：phase, x, y, carrier, time
  const goatPhase = frame[i] as 0 | 1 | 2;
  const gx = frame[i + 1] / 10;
  const gy = frame[i + 2] / 10;
  const carrier = frame[i + 3];
  const time = frame[i + 4] / 10;
  return { riders, goatPhase, gx, gy, carrier, time };
}

export function riderResultRows(replay: ReplayData) {
  return replay.result.riderResults;
}

export function teamStatsOf(replay: ReplayData, team: TeamId): TeamStats {
  return team === 'red' ? replay.result.redStats : replay.result.blueStats;
}

export function statsOf(r: RiderState): RiderStats {
  return r.stats;
}

// ---------- localStorage ----------

export function saveMatch(replay: ReplayData): MatchRecord {
  const record: MatchRecord = {
    id: `m_${Date.now().toString(36)}`,
    playedAt: Date.now(),
    redName: replay.config.redName,
    blueName: replay.config.blueName,
    fieldName: getField(replay.config.fieldId).name,
    redScore: replay.result.redScore,
    blueScore: replay.result.blueScore,
    duration: replay.config.duration,
    replay
  };
  const list = loadMatches();
  list.unshift(record);
  // 控制总量：最多保留 N 场，且单场过大时丢弃最老的
  const trimmed = list.slice(0, SIM.maxStoredMatches);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // 存储超限时逐场淘汰最老的再试
    let drop = trimmed.length;
    while (drop > 1) {
      drop--;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed.slice(0, drop)));
        break;
      } catch {
        // 继续淘汰
      }
    }
  }
  return record;
}

export function loadMatches(): MatchRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MatchRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function deleteMatch(id: string): MatchRecord[] {
  const list = loadMatches().filter((m) => m.id !== id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  return list;
}

export function getMatch(id: string): MatchRecord | undefined {
  return loadMatches().find((m) => m.id === id);
}
