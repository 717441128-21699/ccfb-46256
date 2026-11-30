// 模拟调参常量：把叼羊规则翻译成具体数字，集中在一处方便调平衡

export const SIM = {
  /** 固定模拟步长（秒），物理与 AI 都按这个频率跑 */
  dt: 1 / 30,

  /** 比赛时长（秒） */
  matchDuration: 180,

  /** 每队骑手数 */
  ridersPerTeam: 4,

  /** 骑手（马+人）碰撞圆半径（米） */
  bodyRadius: 1.35,

  // ---------- 体力 ----------
  /** 普通骑行每帧体力消耗（按容量折算） */
  staminaRideDrain: 0.0016,
  /** 冲刺额外消耗 */
  staminaSprintDrain: 0.011,
  /** 夹羊额外消耗（夹着羊的马更沉更累） */
  staminaCarryDrain: 0.0065,
  /** 被挤开一方的额外消耗 */
  staminaShoveDrain: 0.014,
  /** 低速滑行时体力恢复 */
  staminaRecover: 0.0042,
  /** 体力低于该比例后开始掉最高速度 */
  staminaHalf: 0.5,
  /** 体力耗尽时最高速度折减到的比例 */
  exhaustedSpeedMul: 0.62,

  // ---------- 速度与转弯 ----------
  /** 夹羊时最高速度折减（羊很沉） */
  carrySpeedMul: 0.92,
  /** 松油门滑行的减速 m/s² */
  coastDecel: 1.6,
  /** 主动减速（刹车）m/s² */
  brakeDecel: 4.5,
  /** 速度越快，最小转弯半径按此系数随速度线性增大 */
  turnSpeedFactor: 0.22,
  /** 转向速率上限 rad/s */
  maxTurnRate: 2.1,
  /** 速度低于该值时视为可原地调头（m/s） */
  pivotSpeed: 1.2,
  /** 夹羊时转向也变笨 */
  carryTurnMul: 0.85,

  // ---------- 挤撞 ----------
  /** 力量 = 体重 + 速度 * 该系数 */
  shoveSpeedWeight: 26,
  /** 力量对比超过该比例判定为硬挤（重的一方把对方顶开）。
   *  同体重静止对峙约 1.0~1.05 不算硬挤；有速度差或体重差时（常见 1.2+）才算 */
  hardShoveRatio: 1.12,
  /** 持羊者被硬挤时直接掉羊 */
  hardShoveDropsGoat: true,
  /** 持羊者被持续贴身施压累计达到该时间会被抢走（秒） */
  stealTime: 0.55,
  /** 触发抢羊所需的力量比（对手至少要略占上风） */
  stealPowerRatio: 1.08,
  /** 被挤开后的硬直时间（秒），期间不能抓羊 */
  bumpCooldown: 0.7,
  /** 挤撞推开的速度冲量 m/s */
  bumpImpulse: 3.2,
  /** 同队相撞的推开力度（避免叠在一起） */
  friendlyPush: 0.5,

  // ---------- 羊 ----------
  /** 抓羊的距离（米） */
  pickupRange: 2.3,
  /** 抓羊要求马速低于该值（弯腰必须放慢） */
  pickupMaxSpeed: 6.0,
  /** 基础抓羊耗时（秒），再乘骑手的 pickupTimeMul */
  pickupBaseTime: 0.85,
  /** 羊掉地后的保护冷却，避免立刻被同一拨人捡走 */
  groundCooldown: 0.35,
  /** 传球基础飞行速度 m/s（再乘骑手 passSpeedMul） */
  passBaseSpeed: 21,
  /** 传球路线上，对手离飞行路线多近算"路线被拦、不能传"（米）。
   *  刻意比 catchRange 窄：贴着路线边能传出去，但飞行中可能被对手伸手截下 */
  passLaneWidth: 1.5,
  /** 飞行中的羊，骑手距离多近能截下 */
  catchRange: 3.1,
  /** 持羊者离对方终点圈多近算得分（羊扔进圈） */
  goalMargin: 0.5,

  // ---------- AI ----------
  /** 被多少个对手围住就考虑传球 */
  surroundCount: 2,
  /** 对手在多远内算"围住" */
  surroundRange: 9,
  /** 传球候选队友的搜索半径（与接应跑位的前插距离匹配） */
  openMateRange: 13,
  /** "没人盯"要求最近敌人离队友至少多远 */
  openMateEnemyDist: 5,
  /** 持羊者体力低于该值且有空队友也会传 */
  tiredPassStamina: 0.3,
  /** 拿到羊后至少自己带多久才允许传球（秒），避免一接球就狂传 */
  minHoldBeforePass: 1.4,
  /** 被围状态要持续多久才真的把羊传出去（秒），给持球者突围时间 */
  passDecisionDelay: 0.5,
  /** 每次传球后该骑手的再传球冷却（秒） */
  passCooldown: 1.2,
  /** 防守封堵点离持羊者的距离（封前面的路） */
  blockAheadDist: 6,
  /** AI 标记对方接应队友的距离 */
  markRange: 13,
  /** 重新选择追羊/封堵角色的间隔（秒） */
  roleRefresh: 0.25,
  /** AI 油门平滑：朝目标点多近开始收油（米） */
  slowdownRange: 6,
  /** AI 冲刺的体力底线，低于就不主动冲刺 */
  aiSprintStaminaFloor: 0.35,

  // ---------- 回放 ----------
  /** 每多少个模拟步记录一帧快照（30Hz / 3 = 10Hz） */
  frameEvery: 3,
  /** 本地最多保留几场比赛回放 */
  maxStoredMatches: 6
};

export const TEAM_COLORS: Record<'red' | 'blue', { main: number; dark: number; light: number; hex: string; darkHex: string }> = {
  red: { main: 0xd94f3d, dark: 0x96301f, light: 0xf29385, hex: '#d94f3d', darkHex: '#96301f' },
  blue: { main: 0x3d7dd9, dark: 0x1f4f96, light: 0x85b0f2, hex: '#3d7dd9', darkHex: '#1f4f96' }
};
