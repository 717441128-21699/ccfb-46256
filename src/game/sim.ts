// 叼羊比赛核心模拟：马匹运动、体力、挤撞、羊的状态机、AI 行为编排
// 所有坐标单位为米，固定步长 SIM.dt；与渲染完全解耦，可单测、可回放。

import { SIM } from './constants';
import { getField, getHorse, getRiderType } from './data';
import type {
  GameEvent,
  GoatState,
  MatchConfig,
  RiderConfig,
  RiderInput,
  RiderState,
  RiderStats,
  TeamId,
  TeamStats,
  Vec2
} from './types';
import { angleDiff, clamp, dist, distToSegment, fromAngle, v } from './vec';
import { computeAIInputs } from './ai';

const emptyRiderStats = (): RiderStats => ({
  pickups: 0,
  passes: 0,
  intercepts: 0,
  steals: 0,
  drops: 0,
  shovesWon: 0,
  shovesLost: 0,
  distance: 0,
  possessionTime: 0
});

const emptyTeamStats = (): TeamStats => ({
  score: 0,
  shots: 0,
  possessionTime: 0,
  passes: 0,
  intercepts: 0,
  steals: 0
});

/** 把马种 + 骑手类型合并成一个骑手的实际本事，并放到出生点 */
function makeRider(
  id: number,
  team: TeamId,
  cfg: RiderConfig,
  x: number,
  y: number,
  facing: number
): RiderState {
  const h = getHorse(cfg.horseId);
  const r = getRiderType(cfg.riderTypeId);
  return {
    id,
    team,
    name: cfg.name,
    horseName: h.name,
    riderTypeName: r.name,
    x,
    y,
    facing,
    speed: 0,
    stamina: 1,
    bumpCd: 0,
    pickupTimer: 0,
    pickupDuration: 0,
    holdTime: 0,
    surroundTimer: 0,
    passCooldown: 0,
    shoveTimer: 0,
    shovePower: 0,
    stats: emptyRiderStats(),
    weight: h.weight,
    topSpeed: h.topSpeed * r.speedMul,
    accel: h.accel,
    agility: h.agility * r.agilityMul,
    minTurnRadius: h.minTurnRadius / r.agilityMul,
    maxStamina: h.stamina,
    pickupTimeMul: r.pickupTimeMul,
    passSpeedMul: r.passSpeedMul,
    aggression: r.aggression,
    coat: h.coat,
    mane: h.mane,
    riderColor: r.color
  };
}

/** 中立输入：松油门、直行、不抓不传 */
export const neutralInput = (): RiderInput => ({
  throttle: 0,
  sprint: false,
  steer: 0,
  pickup: false,
  passTo: -1
});

/** 确定性伪随机（mulberry32）：同一种子跑出完全相同的比赛，保证回放可复现 */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class MatchSim {
  readonly config: MatchConfig;
  readonly fieldW: number;
  readonly fieldH: number;
  readonly goalRadius: number;
  readonly seed: number;
  /** 确定性随机源，AI 抖动等用它而不用 Math.random */
  rng: () => number;
  riders: RiderState[] = [];
  goat!: GoatState;
  events: GameEvent[] = [];
  teamStats: Record<TeamId, TeamStats> = { red: emptyTeamStats(), blue: emptyTeamStats() };
  time = 0;
  /** 比赛是否已结束 */
  finished = false;
  /** 开球/得分后的短暂停顿倒计时 */
  resetTimer = 0;
  /** 玩家当前接管的骑手 id（-1 = 全交给 AI） */
  playerRider = -1;
  /** 玩家输入（由外部键盘写入），未接管的骑手走 AI */
  playerInput: RiderInput = neutralInput();
  private roleTimer = 0;
  /** AI 角色缓存：每队的追羊手、封堵手等，按节奏刷新 */
  aiRoles: Record<TeamId, { chaser: number; blockers: number[]; supports: number[] }> = {
    red: { chaser: -1, blockers: [], supports: [] },
    blue: { chaser: -1, blockers: [], supports: [] }
  };
  /** 临时浮字（渲染层读取后清掉） */
  floatTexts: { x: number; y: number; text: string; color: number; t: number }[] = [];

  constructor(config: MatchConfig, seed?: number) {
    this.config = config;
    const f = getField(config.fieldId);
    this.fieldW = f.width;
    this.fieldH = f.height;
    this.goalRadius = f.goalRadius;
    this.seed = seed ?? (Date.now() ^ Math.floor(Math.random() * 0xffffffff));
    this.rng = makeRng(this.seed);
    this.kickoff(true);
  }

  /** 红队攻右边的圈、蓝队攻左边的圈；返回某队要把羊扔进的终点圈中心 */
  goalCenter(team: TeamId): Vec2 {
    return team === 'red' ? v(this.fieldW - 4, this.fieldH / 2) : v(4, this.fieldH / 2);
  }

  enemyGoal(team: TeamId): Vec2 {
    return this.goalCenter(team);
  }

  ownGoal(team: TeamId): Vec2 {
    return this.goalCenter(team === 'red' ? 'blue' : 'red');
  }

  teamOf(team: TeamId): RiderState[] {
    return this.riders.filter((r) => r.team === team);
  }

  carrier(): RiderState | null {
    return this.goat.phase === 'carried' ? this.riders[this.goat.carrier] : null;
  }

  addEvent(e: GameEvent): void {
    this.events.push(e);
    if (this.events.length > 400) this.events.shift();
  }

  private float(x: number, y: number, text: string, color: number): void {
    this.floatTexts.push({ x, y, text, color, t: 1.1 });
  }

  /** 开球：人各回半场列阵，羊放场地中间 */
  kickoff(first = false): void {
    const { fieldW, fieldH } = this;
    this.riders = [];
    let id = 0;
    const spawn = (team: TeamId, cfgs: RiderConfig[]) => {
      const dir = team === 'red' ? 1 : -1; // 红朝右、蓝朝左
      const baseX = team === 'red' ? fieldW * 0.28 : fieldW * 0.72;
      const gap = fieldH / (cfgs.length + 1);
      cfgs.forEach((cfg, i) => {
        const x = baseX + (i % 2 === 0 ? -3 : 3);
        const y = gap * (i + 1);
        this.riders.push(makeRider(id++, team, cfg, x, y, dir > 0 ? 0 : Math.PI));
      });
    };
    spawn('red', this.config.redTeam);
    spawn('blue', this.config.blueTeam);

    this.goat = {
      phase: 'loose',
      x: fieldW / 2,
      y: fieldH / 2,
      carrier: -1,
      target: -1,
      passer: -1,
      sx: 0,
      sy: 0,
      tx: 0,
      ty: 0,
      travel: 0,
      total: 0,
      cooldown: SIM.groundCooldown
    };
    this.resetTimer = first ? 1.2 : 1.6;
    this.addEvent({
      t: this.time,
      type: first ? 'kickoff' : 'whistle',
      text: first ? '开场！羊放在场地中间' : '重新开球，各队回位'
    });
  }

  // ============ 运动学 ============

  /** 体力折减后的当前最高速度（体力低于一半开始掉速） */
  effectiveTopSpeed(r: RiderState, carrying: boolean): number {
    let mul = 1;
    if (r.stamina < SIM.staminaHalf) {
      // 0.5 体力时仍全速，线性掉到 exhaustedSpeedMul
      const k = r.stamina / SIM.staminaHalf; // 1 -> 0
      mul = SIM.exhaustedSpeedMul + (1 - SIM.exhaustedSpeedMul) * k;
    }
    if (carrying) mul *= SIM.carrySpeedMul;
    return r.topSpeed * mul;
  }

  /**
   * 速度越快能拐的弯越大：
   * 当前速度下的最小转弯半径 = 基准半径 + 速度 * 系数，再受骑手灵活度修正。
   * 返回实际允许的最大转向速率（rad/s）。
   */
  maxSteerRate(r: RiderState, carrying: boolean): number {
    const radius = r.minTurnRadius + r.speed * SIM.turnSpeedFactor;
    let rate = (r.speed / radius) * r.agility;
    if (carrying) rate *= SIM.carryTurnMul;
    return clamp(rate, 0, SIM.maxTurnRate);
  }

  private updateMovement(r: RiderState, input: RiderInput, carrying: boolean): void {
    // —— 油门：加速 / 滑行 / 刹车 ——
    const top = this.effectiveTopSpeed(r, carrying);
    const wantSprint = input.sprint && r.stamina > 0.05 && input.throttle > 0;
    if (input.throttle > 0) {
      const accelMul = wantSprint ? 1.45 : 1;
      r.speed = Math.min(top, r.speed + r.accel * accelMul * SIM.dt);
    } else if (input.throttle < 0) {
      r.speed = Math.max(0, r.speed - SIM.brakeDecel * SIM.dt);
    } else {
      r.speed = Math.max(0, r.speed - SIM.coastDecel * SIM.dt);
    }

    // —— 转向：低速可原地调头，高速受最小转弯半径限制 ——
    if (Math.abs(input.steer) > 0.01) {
      let rate: number;
      if (r.speed < SIM.pivotSpeed) {
        rate = SIM.maxTurnRate * (0.35 + (r.speed / SIM.pivotSpeed) * 0.65) * r.agility;
      } else {
        rate = this.maxSteerRate(r, carrying);
      }
      r.facing += input.steer * rate * SIM.dt;
    }

    // —— 位移：马始终朝 facing 方向跑 ——
    const dir = fromAngle(r.facing);
    const ox = r.x;
    const oy = r.y;
    r.x += dir.x * r.speed * SIM.dt;
    r.y += dir.y * r.speed * SIM.dt;
    r.stats.distance += dist(v(ox, oy), v(r.x, r.y));

    // —— 边界：草场围栏，撞边停下并贴回场内 ——
    const m = SIM.bodyRadius;
    if (r.x < m) {
      r.x = m;
      r.speed *= 0.4;
    } else if (r.x > this.fieldW - m) {
      r.x = this.fieldW - m;
      r.speed *= 0.4;
    }
    if (r.y < m) {
      r.y = m;
      r.speed *= 0.4;
    } else if (r.y > this.fieldH - m) {
      r.y = this.fieldH - m;
      r.speed *= 0.4;
    }

    // —— 体力：冲刺/夹羊掉得快，低速能缓过来 ——
    let drain = SIM.staminaRideDrain * (0.4 + (r.speed / r.topSpeed) * 0.6);
    if (wantSprint) drain += SIM.staminaSprintDrain;
    if (carrying) drain += SIM.staminaCarryDrain;
    const capacity = r.maxStamina;
    r.stamina = clamp(r.stamina - (drain * 100) / capacity, 0, 1);
    if (r.speed < r.topSpeed * 0.45 && input.throttle <= 0) {
      r.stamina = clamp(r.stamina + SIM.staminaRecover, 0, 1);
    }
    if (r.bumpCd > 0) r.bumpCd = Math.max(0, r.bumpCd - SIM.dt);
  }

  // ============ 挤撞 ============

  /** 侧面相挤的力量：体重 + 当时速度折算，速度越快冲劲越足 */
  shovePower(r: RiderState): number {
    return r.weight + r.speed * SIM.shoveSpeedWeight;
  }

  private resolveCollisions(): void {
    const rs = this.riders;
    // 三遍位置松弛：多匹马挤同一目标时，成对分离会制造新重叠，多跑几遍收敛
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < rs.length; i++) {
        for (let j = i + 1; j < rs.length; j++) {
          const a = rs[i];
          const b = rs[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          const minD = SIM.bodyRadius * 2;
          if (d >= minD) continue;
          // 位置完全重合（罕见）：给一个稳定的任意方向，避免除零后跳过
          if (d < 1e-6) {
            dx = (i % 2 === 0 ? 1 : -1) * minD;
            dy = ((i + j) % 2 === 0 ? 0.4 : -0.4) * minD;
            d = Math.hypot(dx, dy);
          }
          const nx = dx / d;
          const ny = dy / d;
          const overlap = minD - d;
          a.x -= (nx * overlap) / 2;
          a.y -= (ny * overlap) / 2;
          b.x += (nx * overlap) / 2;
          b.y += (ny * overlap) / 2;
          this.clampToField(a);
          this.clampToField(b);
        }
      }
    }

    // 第二阶段：基于分离后的距离结算挤撞力量与胜负（每对只算一次）
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i];
        const b = rs[j];
        const d = dist(a, b);
        const minD = SIM.bodyRadius * 2;
        if (d > minD + 0.4) continue; // 这一对其实没碰上
        if (a.team === b.team) {
          a.speed = Math.max(0, a.speed - SIM.friendlyPush);
          b.speed = Math.max(0, b.speed - SIM.friendlyPush);
          continue;
        }

        const pa = this.shovePower(a);
        const pb = this.shovePower(b);
        const stronger = pa >= pb ? a : b;
        const weaker = stronger === a ? b : a;
        const ratio = Math.max(pa, pb) / Math.min(pa, pb);
        const hard = ratio >= SIM.hardShoveRatio;

        const nx = (b.x - a.x) / Math.max(d, 1e-6);
        const ny = (b.y - a.y) / Math.max(d, 1e-6);
        const push = hard ? SIM.bumpImpulse : SIM.bumpImpulse * 0.45;
        const sign = stronger === a ? 1 : -1;
        weaker.x += nx * push * 0.06 * sign;
        weaker.y += ny * push * 0.06 * sign;
        this.clampToField(weaker);
        weaker.speed = Math.max(0, weaker.speed - (hard ? 2.6 : 1.0));
        stronger.speed = Math.max(0, stronger.speed - (hard ? 0.5 : 0.8));
        weaker.bumpCd = Math.max(weaker.bumpCd, SIM.bumpCooldown);
        weaker.stamina = clamp(weaker.stamina - SIM.staminaShoveDrain, 0, 1);

        stronger.facing += angleDiff(Math.atan2(ny * sign, nx * sign), stronger.facing) * 0.08;
        stronger.stats.shovesWon++;
        weaker.stats.shovesLost++;
        if (hard) {
          this.addEvent({
            t: this.time,
            type: 'collision',
            team: stronger.team,
            rider: stronger.id,
            riderName: stronger.name,
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            text: `${stronger.name} 把 ${weaker.name} 挤开`
          });
        }
        this.handleGoatContact(stronger, weaker, ratio, hard);
      }
    }
  }

  private clampToField(r: RiderState): void {
    const m = SIM.bodyRadius;
    r.x = clamp(r.x, m, this.fieldW - m);
    r.y = clamp(r.y, m, this.fieldH - m);
  }

  /** 挤撞对羊的影响：持羊者被硬挤掉羊，被持续强压则被抢走 */
  private handleGoatContact(stronger: RiderState, weaker: RiderState, ratio: number, hard: boolean): void {
    if (this.goat.phase !== 'carried') return;
    const carrierId = this.goat.carrier;
    if (carrierId !== stronger.id && carrierId !== weaker.id) return;

    const holder = this.riders[carrierId];
    const attacker = holder === stronger ? weaker : stronger;
    // 持羊的反而是力量强的一方：羊不掉
    if (holder === stronger) return;

    if (hard && SIM.hardShoveDropsGoat) {
      // 硬挤时若双方力量差距不算极端，给持球者一次"被贴身抢走"而非直接掉地的机会，
      // 让挤撞产生两种结果：力量碾压→掉地；持续贴身缠斗→被抢走
      if (ratio < SIM.stealPowerRatio + 0.35) {
        holder.shoveTimer += SIM.dt * 1.5; // 硬挤加速抢羊计时
        if (holder.shoveTimer >= SIM.stealTime) {
          this.stealGoat(attacker, holder);
          return;
        }
      } else {
        this.dropGoat(holder, attacker, '被硬挤掉了羊');
        return;
      }
    }
    // 持续贴身施压：对手力量略占上风且压够时间，就把羊抢走
    if (ratio >= SIM.stealPowerRatio) {
      holder.shoveTimer += SIM.dt;
      holder.shovePower = ratio;
      if (holder.shoveTimer >= SIM.stealTime) {
        this.stealGoat(attacker, holder);
      }
    } else {
      holder.shoveTimer = Math.max(0, holder.shoveTimer - SIM.dt);
    }
  }

  // ============ 羊的状态机 ============

  private dropGoat(holder: RiderState, cause: RiderState | null, why: string): void {
    if (this.goat.phase !== 'carried') return;
    this.goat.phase = 'loose';
    this.goat.carrier = -1;
    // 羊落在马侧后方一点
    const back = fromAngle(holder.facing + Math.PI);
    this.goat.x = clamp(holder.x + back.x * 1.6, SIM.bodyRadius, this.fieldW - SIM.bodyRadius);
    this.goat.y = clamp(holder.y + back.y * 1.6, SIM.bodyRadius, this.fieldH - SIM.bodyRadius);
    this.goat.cooldown = SIM.groundCooldown;
    holder.stats.drops++;
    holder.shoveTimer = 0;
    holder.pickupTimer = 0;
    this.teamStats[holder.team].possessionTime = this.teamStats[holder.team].possessionTime;
    this.addEvent({
      t: this.time,
      type: 'drop',
      team: holder.team,
      rider: holder.id,
      riderName: holder.name,
      x: this.goat.x,
      y: this.goat.y,
      text: `${holder.name} ${why}`
    });
    this.float(this.goat.x, this.goat.y, '羊掉了！', 0xf0e6d2);
    void cause;
  }

  private stealGoat(attacker: RiderState, holder: RiderState): void {
    this.goat.carrier = attacker.id;
    this.goat.x = attacker.x;
    this.goat.y = attacker.y;
    holder.shoveTimer = 0;
    holder.pickupTimer = 0;
    holder.holdTime = 0;
    holder.surroundTimer = 0;
    attacker.holdTime = 0;
    attacker.surroundTimer = 0;
    attacker.stats.steals++;
    this.teamStats[attacker.team].steals++;
    this.addEvent({
      t: this.time,
      type: 'steal',
      team: attacker.team,
      rider: attacker.id,
      riderName: attacker.name,
      x: attacker.x,
      y: attacker.y,
      text: `${attacker.name} 从 ${holder.name} 身侧抢走了羊！`
    });
    this.float(attacker.x, attacker.y, '抢羊！', 0xffd166);
  }

  /** 传球路线上是否有对手能拦截 */
  isPassLaneBlocked(from: RiderState, target: RiderState): boolean {
    const a = v(from.x, from.y);
    const b = v(target.x, target.y);
    for (const r of this.riders) {
      if (r.team === from.team || r.id === from.id) continue;
      if (distToSegment(r, a, b) <= SIM.passLaneWidth) return true;
    }
    return false;
  }

  /** 持羊者身边是否没人盯的队友（供 AI 与规则校验共用） */
  findOpenMate(holder: RiderState): RiderState | null {
    const enemies = this.riders.filter((r) => r.team !== holder.team);
    const mates = this.riders
      .filter((r) => r.team === holder.team && r.id !== holder.id)
      .map((m) => {
        const nearestEnemy = Math.min(...enemies.map((e) => dist(e, m)));
        return { m, nearestEnemy, d: dist(m, holder) };
      })
      .filter((o) => o.d <= SIM.openMateRange && o.nearestEnemy >= SIM.openMateEnemyDist)
      .sort((p, q) => q.nearestEnemy - p.nearestEnemy);
    return mates.length ? mates[0].m : null;
  }
  /** 围住持羊者的对手数量 */
  surroundCount(holder: RiderState): number {
    return this.riders.filter(
      (r) => r.team !== holder.team && dist(r, holder) <= SIM.surroundRange
    ).length;
  }

  private tryPass(holder: RiderState, targetId: number): boolean {
    if (this.goat.phase !== 'carried' || this.goat.carrier !== holder.id) return false;
    const target = this.riders[targetId];
    if (!target || target.team !== holder.team || target.id === holder.id) return false;
    if (this.isPassLaneBlocked(holder, target)) {
      this.float(holder.x, holder.y - 2, '传球路线被拦！', 0xff8a5c);
      return false;
    }
    const dx = target.x - holder.x;
    const dy = target.y - holder.y;
    const travel = Math.hypot(dx, dy);
    this.goat.phase = 'airborne';
    this.goat.carrier = -1;
    this.goat.target = target.id;
    this.goat.passer = holder.id;
    this.goat.sx = holder.x;
    this.goat.sy = holder.y;
    this.goat.tx = target.x;
    this.goat.ty = target.y;
    this.goat.travel = 0;
    this.goat.total = travel;
    this.goat.cooldown = 0;
    holder.passCooldown = SIM.passCooldown;
    holder.holdTime = 0;
    holder.surroundTimer = 0;
    holder.stats.passes++;
    this.teamStats[holder.team].passes++;
    holder.pickupTimer = 0;
    this.addEvent({
      t: this.time,
      type: 'pass',
      team: holder.team,
      rider: holder.id,
      riderName: holder.name,
      toRider: target.id,
      toName: target.name,
      x: holder.x,
      y: holder.y,
      text: `${holder.name} 把羊甩给 ${target.name}`
    });
    return true;
  }

  /** 地上的羊：谁先贴近且放慢马速，谁弯腰抓；同一时刻只认最近的一个 */
  private updateLooseGoat(): void {
    if (this.goat.phase !== 'loose') return;
    if (this.goat.cooldown > 0) this.goat.cooldown -= SIM.dt;
    const g = this.goat;

    // 找全场离羊最近、且满足抓羊条件（够近、马够慢、不在硬直）的骑手
    let claimant: RiderState | null = null;
    let claimantD = Infinity;
    for (const r of this.riders) {
      const d = dist(r, g);
      const ok = d <= SIM.pickupRange && r.speed <= SIM.pickupMaxSpeed && r.bumpCd <= 0;
      if (ok && d < claimantD) {
        claimantD = d;
        claimant = r;
      }
    }

    for (const r of this.riders) {
      if (r !== claimant) {
        // 被别人抢先贴近 / 自己不合格：弯腰动作中断
        r.pickupTimer = 0;
      }
    }
    if (!claimant) return;
    if (claimant.pickupTimer <= 0) {
      claimant.pickupDuration = SIM.pickupBaseTime * claimant.pickupTimeMul;
      claimant.pickupTimer = claimant.pickupDuration;
    }
    claimant.pickupTimer -= SIM.dt;
    if (claimant.pickupTimer <= 0 && g.cooldown <= 0) {
      this.pickupGoat(claimant);
    }
  }

  private pickupGoat(r: RiderState): void {
    this.goat.phase = 'carried';
    this.goat.carrier = r.id;
    this.goat.x = r.x;
    this.goat.y = r.y;
    this.goat.cooldown = 0;
    r.pickupTimer = 0;
    r.holdTime = 0;
    r.surroundTimer = 0;
    r.stats.pickups++;
    this.addEvent({
      t: this.time,
      type: 'pickup',
      team: r.team,
      rider: r.id,
      riderName: r.name,
      x: r.x,
      y: r.y,
      text: `${r.name} 弯腰抓起了羊`
    });
    this.float(r.x, r.y - 2, '抓到羊！', 0x9be564);
  }

  /** 飞行的羊：沿直线飞，目标队友优先接，对手贴近可截 */
  private updateAirborneGoat(): void {
    if (this.goat.phase !== 'airborne') return;
    const g = this.goat;
    const speed = SIM.passBaseSpeed; // 飞行距离按固定速度推进（传球人速度差异只影响发起）
    g.travel += speed * SIM.dt;
    const k = g.total > 0 ? Math.min(1, g.travel / g.total) : 1;
    g.x = g.sx + (g.tx - g.sx) * k;
    g.y = g.sy + (g.ty - g.sy) * k;

    // 沿途拦截：贴近飞行路线的骑手能截下，但传球者本人在球离手阶段不能接回
    let catcher: RiderState | null = null;
    let bestD = SIM.catchRange;
    for (const r of this.riders) {
      if (r.id === g.passer) continue;
      const d = dist(r, g);
      if (d <= bestD) {
        bestD = d;
        catcher = r;
      }
    }
    if (catcher) {
      if (catcher.id === g.target || catcher.team === this.riders[g.target]?.team) {
        this.completeCatch(catcher, false);
      } else {
        this.completeCatch(catcher, true);
      }
      g.passer = -1;
      return;
    }
    if (k >= 1) {
      // 没人接到，羊落地
      g.phase = 'loose';
      g.target = -1;
      g.passer = -1;
      g.cooldown = SIM.groundCooldown;
      this.addEvent({
        t: this.time,
        type: 'drop',
        x: g.x,
        y: g.y,
        text: '传球没人接住，羊落在地上'
      });
    }
  }

  private completeCatch(r: RiderState, intercepted: boolean): void {
    this.goat.phase = 'carried';
    this.goat.carrier = r.id;
    this.goat.target = -1;
    this.goat.x = r.x;
    this.goat.y = r.y;
    r.holdTime = 0;
    r.surroundTimer = 0;
    if (intercepted) {
      r.stats.intercepts++;
      this.teamStats[r.team].intercepts++;
      this.addEvent({
        t: this.time,
        type: 'intercept',
        team: r.team,
        rider: r.id,
        riderName: r.name,
        x: r.x,
        y: r.y,
        text: `${r.name} 半路截下了传球！`
      });
      this.float(r.x, r.y - 2, '拦截！', 0xffd166);
    } else {
      this.addEvent({
        t: this.time,
        type: 'pickup',
        team: r.team,
        rider: r.id,
        riderName: r.name,
        x: r.x,
        y: r.y,
        text: `${r.name} 接住了队友的传球`
      });
    }
  }

  // ============ 得分与开球复位 ============

  private checkScore(): void {
    if (this.goat.phase !== 'carried') return;
    const holder = this.riders[this.goat.carrier];
    const goal = this.enemyGoal(holder.team);
    if (dist(holder, goal) <= this.goalRadius + SIM.goalMargin) {
      this.teamStats[holder.team].score++;
      this.teamStats[holder.team].shots++;
      this.addEvent({
        t: this.time,
        type: 'score',
        team: holder.team,
        rider: holder.id,
        riderName: holder.name,
        x: goal.x,
        y: goal.y,
        text: `${holder.name} 把羊扔进终点圈，${holder.team === 'red' ? this.config.redName : this.config.blueName} 得分！`
      });
      this.float(goal.x, goal.y - 3, '得分！', 0xffe066);
      this.kickoff(false);
    }
  }

  // ============ 主步进 ============

  /** 一帧固定步长；inputs 由玩家输入 + AI 合成 */
  step(): void {
    if (this.finished) return;

    // 浮字寿命
    for (const f of this.floatTexts) f.t -= SIM.dt;
    this.floatTexts = this.floatTexts.filter((f) => f.t > 0);

    // 开球停顿：人马原地不动，只等倒计时
    if (this.resetTimer > 0) {
      this.resetTimer -= SIM.dt;
      this.time += SIM.dt;
      if (this.time >= this.config.duration) this.finish();
      return;
    }

    this.time += SIM.dt;

    // AI 角色按固定节奏重新分配，避免每帧抖动
    this.roleTimer -= SIM.dt;
    if (this.roleTimer <= 0) {
      this.refreshRoles();
      this.roleTimer = SIM.roleRefresh;
    }

    // 合成每个骑手的输入：玩家接管的用玩家输入，其余交给 AI
    const inputs = computeAIInputs(this);
    if (this.playerRider >= 0 && this.playerRider < this.riders.length) {
      inputs[this.playerRider] = { ...this.playerInput };
    }

    // 持球与传球计时（冷却每帧都走）
    for (const r of this.riders) {
      if (r.passCooldown > 0) r.passCooldown = Math.max(0, r.passCooldown - SIM.dt);
    }
    const carrier = this.carrier();
    if (carrier) {
      carrier.holdTime += SIM.dt;
      if (this.surroundCount(carrier) >= SIM.surroundCount) {
        carrier.surroundTimer += SIM.dt;
      } else {
        carrier.surroundTimer = Math.max(0, carrier.surroundTimer - SIM.dt * 2);
      }
    }

    // 持羊者的受围传球规则（AI 已在内部处理，这里做硬性兜底）
    if (carrier && carrier.id !== this.playerRider) {
      this.aiAutoPass(carrier, inputs[carrier.id]);
    } else if (carrier && this.playerRider === carrier.id) {
      // 玩家按了传球键
      const inp = inputs[carrier.id];
      if (inp.passTo >= 0) {
        if (this.tryPass(carrier, inp.passTo)) inp.passTo = -1;
      }
    }

    // 运动学
    for (const r of this.riders) {
      const carrying = this.goat.phase === 'carried' && this.goat.carrier === r.id;
      this.updateMovement(r, inputs[r.id], carrying);
      if (carrying) r.stats.possessionTime += SIM.dt;
    }

    // 挤撞（可能掉羊/抢羊）
    this.resolveCollisions();

    // 羊
    if (this.goat.phase === 'loose') this.updateLooseGoat();
    else if (this.goat.phase === 'airborne') this.updateAirborneGoat();
    else {
      const h = this.riders[this.goat.carrier];
      if (h) {
        this.goat.x = h.x;
        this.goat.y = h.y;
      }
    }

    // 控球队累计
    if (this.goat.phase === 'carried') {
      const h = this.riders[this.goat.carrier];
      this.teamStats[h.team].possessionTime += SIM.dt;
    }

    this.checkScore();
    if (this.time >= this.config.duration) this.finish();
  }

  /**
   * 规则硬约束：持羊者被 2 个以上对手围住（持续一小段时间）、身边有没人盯的队友时把羊传出；
   * 刚接到羊先自己带，传球有冷却；路线被拦则不传。
   */
  private aiAutoPass(holder: RiderState, input: RiderInput): void {
    if (this.goat.phase !== 'carried' || this.goat.carrier !== holder.id) return;
    if (holder.passCooldown > 0) return;
    if (holder.holdTime < SIM.minHoldBeforePass) return;
    const tired = holder.stamina <= SIM.tiredPassStamina;
    const pressured = holder.surroundTimer >= SIM.passDecisionDelay;
    if (!pressured && !tired) return;
    const mate = this.findOpenMate(holder);
    if (!mate) return;
    if (this.isPassLaneBlocked(holder, mate)) return; // 路线有拦截不能传
    if (this.tryPass(holder, mate.id)) input.passTo = -1;
  }

  private refreshRoles(): void {
    (['red', 'blue'] as TeamId[]).forEach((team) => {
      const mine = this.teamOf(team);
      if (!mine.length) return;
      // 羊在对方手里或在地上：最近的人当追羊手，其余封堵/标记
      // 羊在己方手里：持球人之外的人当接应
      const goatPos = v(this.goat.x, this.goat.y);
      const carrier = this.carrier();
      const sorted = [...mine].sort((a, b) => dist(a, goatPos) - dist(b, goatPos));
      if (carrier && carrier.team === team) {
        this.aiRoles[team] = {
          chaser: carrier.id,
          blockers: mine.filter((r) => r.id !== carrier.id).map((r) => r.id),
          supports: mine.filter((r) => r.id !== carrier.id).map((r) => r.id)
        };
      } else {
        this.aiRoles[team] = {
          chaser: sorted[0].id,
          blockers: sorted.slice(1).map((r) => r.id),
          supports: sorted.slice(1).map((r) => r.id)
        };
      }
    });
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.addEvent({
      t: this.time,
      type: 'whistle',
      text: `终场哨响 ${this.config.redName} ${this.teamStats.red.score} : ${this.teamStats.blue.score} ${this.config.blueName}`
    });
  }

  // ============ 回放快照 ============

  /** 打包一帧：骑手 [id, x*10, y*10, facing*1000, speed*10, stamina*100, pickup进度*100]，再附羊 */
  packFrame(): number[] {
    const out: number[] = [];
    for (const r of this.riders) {
      const pickup =
        r.pickupTimer > 0 ? Math.round((1 - r.pickupTimer / r.pickupDuration) * 100) : 0;
      out.push(
        r.id,
        Math.round(r.x * 10),
        Math.round(r.y * 10),
        Math.round(r.facing * 1000),
        Math.round(r.speed * 10),
        Math.round(r.stamina * 100),
        pickup
      );
    }
    const g = this.goat;
    out.push(
      -1, // 羊段标记
      g.phase === 'carried' ? 1 : g.phase === 'airborne' ? 2 : 0,
      Math.round(g.x * 10),
      Math.round(g.y * 10),
      g.carrier,
      Math.round(this.time * 10)
    );
    return out;
  }

  get redScore(): number {
    return this.teamStats.red.score;
  }

  get blueScore(): number {
    return this.teamStats.blue.score;
  }
}


