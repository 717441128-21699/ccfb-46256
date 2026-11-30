// 电脑骑手行为：追羊抢羊、封堵持羊人前路、标记接应队友、持球突围与传球
// 产出与玩家相同的 RiderInput，因此玩家可随时接管任意骑手而不破坏模拟。

import { SIM } from './constants';
import type { MatchSim } from './sim';
import type { RiderInput, RiderState, Vec2 } from './types';
import { angleDiff, clamp, dist, fromAngle, v } from './vec';
import { neutralInput } from './sim';

/** 朝目标点骑行：换算成油门与转向，靠近时收油，到达时刹车 */
function steerToward(r: RiderState, target: Vec2, sim: MatchSim, aggressive = true): RiderInput {
  const input = neutralInput();
  const d = dist(r, target);
  const desired = Math.atan2(target.y - r.y, target.x - r.x);
  let diff = angleDiff(desired, r.facing);
  // 确定性微抖动（用本场种子）：让电脑骑手不会走出完全相同的对称路线，避免被防守墙卡死；
  // 只在还没对齐目标时生效，不影响最终指向
  if (Math.abs(diff) > 0.05) {
    diff += (sim.rng() - 0.5) * 0.18 * clamp(Math.abs(diff), 0, 1);
  }
  input.steer = clamp(diff * 1.6, -1, 1);

  // 角度差太大时先放慢，马高速拐不了急弯
  const align = Math.abs(diff);
  if (d < SIM.slowdownRange * 0.6) {
    input.throttle = d < 2 ? -1 : 0.25;
  } else if (align > 1.1) {
    input.throttle = 0.15;
  } else {
    input.throttle = 1;
    input.sprint = aggressive && r.stamina > SIM.aiSprintStaminaFloor && align < 0.4;
  }
  void sim;
  return input;
}

/** 抢地上的羊：贴近后必须放慢到抓羊速度，并按住 pickup */
function chaseLooseGoat(r: RiderState, sim: MatchSim): RiderInput {
  const g = v(sim.goat.x, sim.goat.y);
  const d = dist(r, g);
  const input = steerToward(r, g, sim, r.aggression > 0.6);
  if (d <= SIM.pickupRange + 2.5) {
    // 弯腰抓羊需要马速足够低
    if (r.speed > SIM.pickupMaxSpeed) {
      input.throttle = -1;
      input.sprint = false;
    } else {
      input.throttle = 0;
      input.pickup = true;
    }
  }
  return input;
}

/** 持羊者：朝对方终点圈冲，被围则找队友传，路线被堵就绕 */
function driveCarrier(r: RiderState, sim: MatchSim): RiderInput {
  const goal = sim.enemyGoal(r.team);
  // 瞄准球门圈朝向自己一侧的前沿，而不是球门中心，能更早进入得分圈
  const toGoal = Math.atan2(goal.y - r.y, goal.x - r.x);
  const aimPoint = v(
    goal.x - Math.cos(toGoal) * sim.goalRadius * 0.5,
    goal.y - Math.sin(toGoal) * sim.goalRadius * 0.5
  );
  const input = steerToward(r, aimPoint, sim, true);

  // 前路最近的封堵者：若正面有对手堵着，朝其侧面绕开
  const blockers = sim.riders
    .filter((o) => o.team !== r.team)
    .map((o) => ({ o, d: dist(o, r) }))
    .filter((x) => x.d < 14)
    .sort((a, b) => a.d - b.d);
  if (blockers.length) {
    const b = blockers[0].o;
    const toB = Math.atan2(b.y - r.y, b.x - r.x);
    const facingDiff = Math.abs(angleDiff(toB, r.facing));
    // 正面 ±0.9 弧度、9m 内有人就提前绕，给绕墙留出空间
    if (facingDiff < 0.9 && blockers[0].d < 9) {
      // 正面被堵：往对手少的一侧偏
      const side = pickEscapeSide(r, sim);
      const escape = v(r.x + fromAngle(r.facing + side * 1.0).x * 11, r.y + fromAngle(r.facing + side * 1.0).y * 11);
      const alt = steerToward(r, escape, sim, true);
      input.steer = alt.steer;
      input.throttle = 1;
      input.sprint = r.stamina > SIM.aiSprintStaminaFloor;
    }
  }

  // 传球决策统一由 sim.aiAutoPass 按"持球最短时间 + 被围持续 + 冷却"规则处理，这里不重复触发
  return input;
}

/** 选敌人更稀疏的一侧作为突围方向（-1 左 / 1 右） */
function pickEscapeSide(r: RiderState, sim: MatchSim): number {
  const left = fromAngle(r.facing - 0.9);
  const right = fromAngle(r.facing + 0.9);
  const pl = v(r.x + left.x * 9, r.y + left.y * 9);
  const pr = v(r.x + right.x * 9, r.y + right.y * 9);
  const enemies = (p: Vec2) =>
    sim.riders.filter((o) => o.team !== r.team && dist(o, p) < 8).length;
  return enemies(pl) <= enemies(pr) ? -1 : 1;
}

/** 防守者：封在持羊者/羊前面的路上，逼近后用身体挤 */
function blockAhead(r: RiderState, sim: MatchSim): RiderInput {
  const carrier = sim.carrier();
  let aim: Vec2;
  if (carrier) {
    // 持羊者的进攻方向 = 他到对方终点的方向，提前卡到他前方
    const goal = sim.enemyGoal(carrier.team);
    const dir = v(goal.x - carrier.x, goal.y - carrier.y);
    const l = Math.hypot(dir.x, dir.y) || 1;
    aim = v(
      carrier.x + (dir.x / l) * SIM.blockAheadDist,
      carrier.y + (dir.y / l) * SIM.blockAheadDist
    );
    // 已经贴近持羊者就直接往他身上挤
    if (dist(r, carrier) < SIM.bodyRadius * 2 + 2.5) {
      aim = v(carrier.x, carrier.y);
    }
  } else {
    // 羊在地上：往羊和对方球门之间的路线上卡
    const g = v(sim.goat.x, sim.goat.y);
    const nearestEnemy = sim.riders
      .filter((o) => o.team !== r.team)
      .sort((a, b) => dist(a, g) - dist(b, g))[0];
    if (nearestEnemy) {
      aim = v((g.x + nearestEnemy.x) / 2, (g.y + nearestEnemy.y) / 2);
    } else {
      aim = g;
    }
  }
  const input = steerToward(r, aim, sim, r.aggression > 0.55);
  // 冲撞手更愿意全程冲刺去挤
  input.sprint = input.sprint && r.aggression > 0.5;
  return input;
}

/** 接应队友：找空位前插，同时避开盯着自己的敌人 */
function supportRun(r: RiderState, sim: MatchSim): RiderInput {
  const carrier = sim.carrier();
  const goal = sim.enemyGoal(r.team);
  // 沿持球人到球门的走廊往前插，但横向拉开
  const anchor = carrier ? v(carrier.x, carrier.y) : v(sim.goat.x, sim.goat.y);
  const toGoal = Math.atan2(goal.y - anchor.y, goal.x - anchor.x);
  const side = r.id % 2 === 0 ? -1 : 1;
  const aimAngle = toGoal + side * 0.6;
  const aim = v(anchor.x + Math.cos(aimAngle) * 14, anchor.y + Math.sin(aimAngle) * 14);

  // 若有敌人贴近盯防，先横向甩开
  const marker = sim.riders
    .filter((o) => o.team !== r.team)
    .sort((a, b) => dist(a, r) - dist(b, r))[0];
  if (marker && dist(marker, r) < SIM.markRange * 0.55) {
    const away = Math.atan2(r.y - marker.y, r.x - marker.x);
    const dodge = v(r.x + Math.cos(away) * 9, r.y + Math.sin(away) * 9);
    return steerToward(r, dodge, sim, false);
  }
  return steerToward(r, aim, sim, false);
}

/** 给全场每个骑手产出一帧输入 */
export function computeAIInputs(sim: MatchSim): RiderInput[] {
  const inputs: RiderInput[] = sim.riders.map(() => neutralInput());
  const carrier = sim.carrier();

  for (const r of sim.riders) {
    const roles = sim.aiRoles[r.team];

    if (carrier && carrier.id === r.id) {
      // 持羊者突围
      inputs[r.id] = driveCarrier(r, sim);
    } else if (carrier) {
      if (carrier.team === r.team) {
        // 己方持球：其余人接应
        inputs[r.id] = supportRun(r, sim);
      } else {
        // 对方持球：最近的追，其余封堵前路
        if (roles.chaser === r.id) {
          inputs[r.id] = steerToward(r, v(carrier.x, carrier.y), sim, r.aggression > 0.6);
        } else {
          inputs[r.id] = blockAhead(r, sim);
        }
      }
    } else {
      // 羊在地上或飞着
      if (sim.goat.phase === 'airborne') {
        // 预判落点去抢
        const landing = v(sim.goat.tx, sim.goat.ty);
        inputs[r.id] = steerToward(r, landing, sim, true);
      } else if (roles.chaser === r.id) {
        inputs[r.id] = chaseLooseGoat(r, sim);
      } else {
        inputs[r.id] = blockAhead(r, sim);
      }
    }
  }
  return inputs;
}
