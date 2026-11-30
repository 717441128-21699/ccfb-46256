// 全局基础类型与数据结构定义

export type TeamId = 'red' | 'blue';

/** 羊的三种状态：地上 / 被骑手夹着 / 传球飞行中 */
export type GoatPhase = 'loose' | 'carried' | 'airborne';

export interface Vec2 {
  x: number;
  y: number;
}

/** 马种：决定马的身体与运动天赋 */
export interface HorseBreed {
  id: string;
  name: string;
  /** 马体重 kg，侧面挤撞时直接参与力量对比 */
  weight: number;
  /** 最高速度 m/s */
  topSpeed: number;
  /** 加速能力 m/s² */
  accel: number;
  /** 转向能力：转弯速率系数（越大越灵活） */
  agility: number;
  /** 最小转弯半径的基准值（米，速度为0附近的理论半径） */
  minTurnRadius: number;
  /** 体力容量，冲刺/挤撞消耗的上限 */
  stamina: number;
  /** 外观：毛色、鬃毛色 */
  coat: number;
  mane: number;
  desc: string;
}

/** 骑手类型：在马的基础上加修正 */
export interface RiderType {
  id: string;
  name: string;
  /** 速度修正（乘法，1 = 无修正） */
  speedMul: number;
  /** 转向修正 */
  agilityMul: number;
  /** 弯腰抓羊所需时间修正（越小抓得越快） */
  pickupTimeMul: number;
  /** 传球飞行速度修正 */
  passSpeedMul: number;
  /** AI 抢球与挤撞的勇猛程度 0~1 */
  aggression: number;
  color: number;
  desc: string;
}

/** 场地：草场尺寸与终点圈位置 */
export interface FieldDef {
  id: string;
  name: string;
  width: number;
  height: number;
  /** 两侧终点圈半径（米） */
  goalRadius: number;
  ground: number;
  groundDark: number;
  desc: string;
}

/** 阵容里一个骑手的配置 */
export interface RiderConfig {
  name: string;
  horseId: string;
  riderTypeId: string;
}

/** 一场比赛的完整配置 */
export interface MatchConfig {
  redName: string;
  blueName: string;
  fieldId: string;
  redTeam: RiderConfig[];
  blueTeam: RiderConfig[];
  duration: number;
}

/** 每帧骑手操作输入（玩家或 AI 都产出这个） */
export interface RiderInput {
  /** 期望油门：-1 减速 / 0 滑行 / 1 加速 */
  throttle: number;
  /** 是否全力冲刺（额外耗体力） */
  sprint: boolean;
  /** 期望转向：-1 左 / 0 直行 / 1 右 */
  steer: number;
  /** 是否尝试弯腰抓地上的羊 */
  pickup: boolean;
  /** 是否把羊传给指定队友（-1 = 不传） */
  passTo: number;
}

export type EventType =
  | 'kickoff'
  | 'pickup'
  | 'drop'
  | 'steal'
  | 'pass'
  | 'intercept'
  | 'collision'
  | 'score'
  | 'whistle';

export interface GameEvent {
  t: number;
  type: EventType;
  team?: TeamId;
  rider?: number;
  riderName?: string;
  toRider?: number;
  toName?: string;
  x?: number;
  y?: number;
  text: string;
}

/** 单个骑手的技术统计 */
export interface RiderStats {
  pickups: number;
  passes: number;
  intercepts: number;
  steals: number;
  drops: number;
  shovesWon: number;
  shovesLost: number;
  distance: number;
  possessionTime: number;
}

/** 队伍统计 */
export interface TeamStats {
  score: number;
  shots: number;
  possessionTime: number;
  passes: number;
  intercepts: number;
  steals: number;
}

/** 运行时骑手状态（含马的状态） */
export interface RiderState {
  id: number;
  team: TeamId;
  name: string;
  horseName: string;
  riderTypeName: string;
  x: number;
  y: number;
  /** 朝向（弧度），速度方向与朝向一致（马只能朝跑的方向走） */
  facing: number;
  /** 当前标量速度 m/s，恒为非负 */
  speed: number;
  /** 当前体力 0~1 */
  stamina: number;
  /** 最近一次挤撞硬直冷却（秒），期间不能抓羊 */
  bumpCd: number;
  /** 正在抓羊的进度计时（秒），0 = 没在抓 */
  pickupTimer: number;
  pickupDuration: number;
  /** 当前持球时长（秒），只在持有羊时累计 */
  holdTime: number;
  /** 被围持续计时（秒），用于决定何时传球 */
  surroundTimer: number;
  /** 距离下一次允许传球的冷却（秒） */
  passCooldown: number;
  /** 挤撞力量积累（用于抢羊判定） */
  shoveTimer: number;
  shovePower: number;
  /** 运行时统计 */
  stats: RiderStats;
  // 配置快照（取马种与骑手类型合并后的实际本事）
  weight: number;
  topSpeed: number;
  accel: number;
  agility: number;
  minTurnRadius: number;
  maxStamina: number;
  pickupTimeMul: number;
  passSpeedMul: number;
  aggression: number;
  coat: number;
  mane: number;
  riderColor: number;
}

export interface GoatState {
  phase: GoatPhase;
  x: number;
  y: number;
  /** carried 时持有者的骑手索引（全局） */
  carrier: number;
  /** airborne 时的传球目标骑手索引 */
  target: number;
  /** 传出这一球的骑手索引，飞行期间禁止他自己接回 */
  passer: number;
  /** 飞行起点与进度 */
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  travel: number;
  total: number;
  /** 落地后短暂不能被同一人立刻捡回 */
  cooldown: number;
}

/** 压缩后的一帧快照（用于回放，全部量化为整数） */
export type PackedFrame = number[];

export interface ReplayData {
  config: MatchConfig;
  width: number;
  height: number;
  goalRadius: number;
  dt: number;
  /** 每多少个模拟步存一帧 */
  frameEvery: number;
  events: GameEvent[];
  frames: PackedFrame[];
  result: {
    redScore: number;
    blueScore: number;
    redStats: TeamStats;
    blueStats: TeamStats;
    riderResults: {
      team: TeamId;
      name: string;
      horseName: string;
      riderTypeName: string;
      stats: RiderStats;
    }[];
  };
}

export interface MatchRecord {
  id: string;
  playedAt: number;
  redName: string;
  blueName: string;
  fieldName: string;
  redScore: number;
  blueScore: number;
  duration: number;
  replay: ReplayData;
}
