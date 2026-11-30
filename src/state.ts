// 阵容编辑状态：默认人马搭配、队名、场地选择，存 localStorage 供比赛页读取

import { FIELDS, HORSE_BREEDS, RIDER_TYPES } from './game/data';
import type { MatchConfig, RiderConfig } from './game/types';

const KEY = 'diaoyang.lineup.v1';

const RED_NAMES = ['阿力', '别克', '达仁', '巴图'];
const BLUE_NAMES = ['哈森', '托合', '苏和', '莫日'];

const defaultRider = (name: string, horseId: string, riderTypeId: string): RiderConfig => ({
  name,
  horseId,
  riderTypeId
});

export const defaultConfig = (): MatchConfig => ({
  redName: '红山骑队',
  blueName: '河谷骑队',
  fieldId: FIELDS[0].id,
  duration: 180,
  redTeam: [
    defaultRider(RED_NAMES[0], 'ili', 'veteran'),
    defaultRider(RED_NAMES[1], 'yanqi', 'bruiser'),
    defaultRider(RED_NAMES[2], 'kazakh', 'scout'),
    defaultRider(RED_NAMES[3], 'altai', 'scout')
  ],
  blueTeam: [
    defaultRider(BLUE_NAMES[0], 'altai', 'veteran'),
    defaultRider(BLUE_NAMES[1], 'yanqi', 'bruiser'),
    defaultRider(BLUE_NAMES[2], 'kazakh', 'scout'),
    defaultRider(BLUE_NAMES[3], 'ili', 'bruiser')
  ]
});

export function loadLineup(): MatchConfig {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultConfig();
    const parsed = JSON.parse(raw) as MatchConfig;
    // 容错：补齐缺失字段
    const d = defaultConfig();
    return {
      ...d,
      ...parsed,
      redTeam: parsed.redTeam?.length === 4 ? parsed.redTeam : d.redTeam,
      blueTeam: parsed.blueTeam?.length === 4 ? parsed.blueTeam : d.blueTeam
    };
  } catch {
    return defaultConfig();
  }
}

export function saveLineup(cfg: MatchConfig): void {
  localStorage.setItem(KEY, JSON.stringify(cfg));
}

export function validateLineup(cfg: MatchConfig): string | null {
  const check = (team: RiderConfig[], label: string): string | null => {
    if (team.length !== 4) return `${label}需要 4 名骑手`;
    for (const r of team) {
      if (!r.name.trim()) return `${label}存在没名字的骑手`;
      if (!HORSE_BREEDS.some((h) => h.id === r.horseId)) return `${label}马种选择无效`;
      if (!RIDER_TYPES.some((t) => t.id === r.riderTypeId)) return `${label}骑手类型无效`;
    }
    return null;
  };
  return check(cfg.redTeam, cfg.redName || '红队') || check(cfg.blueTeam, cfg.blueName || '蓝队');
}
