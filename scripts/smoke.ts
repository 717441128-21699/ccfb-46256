// 模拟层冒烟测试（不依赖浏览器/Pixi）：npx tsx scripts/smoke.ts
// 验证：高速大弯、体力规则、挤撞力量、抓羊、围堵传球、拦截规则、得分、单羊不变量、回放编解码。

import { SIM } from '../src/game/constants';
import { defaultConfig } from '../src/state';
import { MatchSim, neutralInput } from '../src/game/sim';
import { ReplayRecorder, unpackFrame } from '../src/game/replay';
import type { RiderInput } from '../src/game/types';

let passed = 0;
let failed = 0;

function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name} ${detail}`);
  }
}

const approx = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

// ---------- 1. 速度越快最小转弯半径越大 ----------
function testTurnRadius(): void {
  console.log('\n[1] 转弯半径随速度增大');
  const sim = new MatchSim(defaultConfig());
  sim.resetTimer = 0;
  const r = sim.riders[0];
  const radiusAt = (speed: number): number => r.minTurnRadius + speed * SIM.turnSpeedFactor;
  const r5 = radiusAt(5);
  const r15 = radiusAt(15);
  check('15m/s 的最小弯比 5m/s 大', r15 > r5, `${r15} vs ${r5}`);
  // 转向速率有上限
  r.speed = 30;
  check('转向速率不超过上限', sim.maxSteerRate(r, false) <= SIM.maxTurnRate + 1e-9);
}

// ---------- 2. 体力：夹羊更累、低体力掉极速 ----------
function testStamina(): void {
  console.log('\n[2] 体力消耗与低体力掉速');
  const sim = new MatchSim(defaultConfig());
  sim.resetTimer = 0;
  const carrier = sim.riders[0];
  const empty = sim.riders[1];
  for (const r of [carrier, empty]) {
    r.speed = 10;
    r.stamina = 1;
    r.x = 30;
    r.y = 30;
  }
  const input: RiderInput = { ...neutralInput(), throttle: 1 };
  const anySim = sim as unknown as {
    updateMovement: (r: typeof carrier, i: RiderInput, c: boolean) => void;
  };
  for (let i = 0; i < 90; i++) {
    anySim.updateMovement(carrier, input, true);
    anySim.updateMovement(empty, input, false);
  }
  check('夹羊的马体力掉得比空手快', carrier.stamina < empty.stamina, `${carrier.stamina} vs ${empty.stamina}`);

  const r = sim.riders[2];
  const fullTop = sim.effectiveTopSpeed(r, false);
  r.stamina = 0.2;
  const lowTop = sim.effectiveTopSpeed(r, false);
  check('体力低于一半后最高速度下降', lowTop < fullTop, `${lowTop} vs ${fullTop}`);
  r.stamina = 1;
  const carryTop = sim.effectiveTopSpeed(r, true);
  check('夹羊时最高速度打折', carryTop < fullTop);
}

// ---------- 3. 挤撞：体重+速度定胜负 ----------
function testShove(): void {
  console.log('\n[3] 侧面挤撞力量对比');
  const sim = new MatchSim(defaultConfig());
  sim.resetTimer = 0;
  const heavy = sim.riders[1]; // 焉耆重马 510kg
  const light = sim.riders[6]; // 哈萨克轻骑 355kg
  check('重马力量大于轻马（静止时纯比体重）', sim.shovePower(heavy) > sim.shovePower(light));
  heavy.x = 10;
  heavy.y = 50;
  light.x = 12.6;
  light.y = 50;
  heavy.speed = 0;
  light.speed = 0;
  heavy.bumpCd = 0;
  light.bumpCd = 0;
  sim.step();
  check('重马挤赢计数 +1', heavy.stats.shovesWon === 1, `got ${heavy.stats.shovesWon}`);
  check('轻马被挤开进入硬直', light.bumpCd > 0, `bumpCd=${light.bumpCd}`);
  check('轻马耗了体力', light.stamina < 1);
  check('两马被分离不再重叠', Math.hypot(heavy.x - light.x, heavy.y - light.y) >= SIM.bodyRadius * 2 - 1e-6);
}

// ---------- 4. 弯腰抓羊：贴近、放慢、耗时 ----------
function testPickup(): void {
  console.log('\n[4] 地上的羊与抓羊');
  const sim = new MatchSim(defaultConfig());
  const r = sim.riders[2];
  r.x = sim.goat.x + 0.5;
  r.y = sim.goat.y;
  r.speed = 0;
  r.bumpCd = 0;
  // 其他人赶远，保证它一直是最近者
  sim.riders.forEach((o) => {
    if (o.id !== r.id) {
      o.x = r.x > sim.fieldW / 2 ? 20 : sim.fieldW - 20;
      o.y = 10;
    }
  });
  let picked = false;
  for (let i = 0; i < 150 && !sim.finished; i++) {
    sim.step();
    if (sim.goat.phase === 'carried' && sim.goat.carrier === r.id) {
      picked = true;
      break;
    }
  }
  check('最近且放慢的骑手弯腰抓到羊', picked);
  check('抓到后羊跟随持有者', approx(sim.goat.x, r.x, 1.5) && approx(sim.goat.y, r.y, 1.5));
  check('高速时不能直接抓（必须减速）', SIM.pickupMaxSpeed < 8);
}

// ---------- 5. 被围传球 + 路线拦截 ----------
function testPassing(): void {
  console.log('\n[5] 围堵传球与路线拦截规则');
  const sim = new MatchSim(defaultConfig());
  sim.resetTimer = 0;
  const holder = sim.riders[0];
  const mate = sim.riders[1];
  const e1 = sim.riders[4];
  const e2 = sim.riders[5];
  // 布阵：持球人在中场，两个对手 9m 内围住，队友在 12m 处且 5m 内没敌人
  holder.x = 80;
  holder.y = 50;
  e1.x = 86;
  e1.y = 46; // 距持球人约 7.2m，算围住
  e2.x = 86;
  e2.y = 54;
  mate.x = 92;
  mate.y = 50; // 距持球人 12m，距最近敌人 7.2m > 5m，没人盯
  // 其余骑手都赶远，避免干扰"最近敌人"判定
  sim.riders
    .filter((o) => ![holder.id, mate.id, e1.id, e2.id].includes(o.id))
    .forEach((o) => {
      o.x = 20;
      o.y = 20;
    });
  for (const o of sim.riders) {
    o.speed = 0;
    o.bumpCd = 0;
  }
  sim.goat.phase = 'carried';
  sim.goat.carrier = holder.id;
  sim.goat.x = holder.x;
  sim.goat.y = holder.y;
  check('围住人数达到 2', sim.surroundCount(holder) >= SIM.surroundCount);
  const open = sim.findOpenMate(holder);
  check('身边存在没人盯的队友', open !== null && open.id === mate.id);

  let passed = false;
  for (let i = 0; i < 120; i++) {
    sim.step();
    if (sim.events.some((e) => e.type === 'pass')) {
      passed = true;
      break;
    }
  }
  check('被围且有空队友时把羊传出去', passed);

  // 路线被拦：在传球路线上放一个对手，应传不出去
  const sim2 = new MatchSim(defaultConfig());
  sim2.resetTimer = 0;
  const h2 = sim2.riders[0];
  const m2 = sim2.riders[1];
  const blocker = sim2.riders[4];
  sim2.riders[5].x = 5;
  sim2.riders[5].y = 5;
  h2.x = 80;
  h2.y = 50;
  m2.x = 86;
  m2.y = 50;
  blocker.x = 83;
  blocker.y = 50; // 正好压在传球路线上
  sim2.riders.forEach((o) => {
    o.speed = 0;
    o.bumpCd = 0;
  });
  sim2.goat.phase = 'carried';
  sim2.goat.carrier = h2.id;
  sim2.goat.x = h2.x;
  sim2.goat.y = h2.y;
  check('传球路线上有对手时判定被拦', sim2.isPassLaneBlocked(h2, m2));
  for (let i = 0; i < 60; i++) sim2.step();
  check('路线被拦时羊仍在持球人手上（不会强传）', sim2.goat.phase === 'carried' && sim2.goat.carrier === h2.id);
}

// ---------- 6. 扔进终点圈得分 ----------
function testScore(): void {
  console.log('\n[6] 终点圈得分');
  const sim = new MatchSim(defaultConfig());
  sim.resetTimer = 0;
  const red = sim.riders[0];
  const goal = sim.enemyGoal('red');
  red.x = goal.x;
  red.y = goal.y;
  red.speed = 0;
  sim.goat.phase = 'carried';
  sim.goat.carrier = red.id;
  sim.goat.x = red.x;
  sim.goat.y = red.y;
  const before = sim.redScore;
  sim.step();
  check('羊进对方终点圈得分', sim.redScore === before + 1);
  check('得分后重新开球、羊回到中场地上', sim.goat.phase === 'loose');
}

// ---------- 7. 整场 AI 对战的不变量 ----------
function testFullMatch(): void {
  console.log('\n[7] 完整 AI 对战不变量与事件覆盖');
  const cfg = defaultConfig();
  const sim = new MatchSim(cfg);
  sim.playerRider = -1; // 全自动
  const recorder = new ReplayRecorder(sim);
  let steps = 0;
  let nan = false;
  let deepOverlapFrames = 0;
  let badStamina = false;
  let multiCarrier = false;

  while (!sim.finished && steps < 7000) {
    sim.step();
    recorder.record();
    steps++;
    if (steps % 10 === 0) {
      for (const r of sim.riders) {
        if (!Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.speed)) nan = true;
        if (r.stamina < -1e-9 || r.stamina > 1 + 1e-9 || r.speed < -1e-9) badStamina = true;
        if (r.x < 0 || r.x > sim.fieldW || r.y < 0 || r.y > sim.fieldH) nan = true;
      }
      for (let i = 0; i < sim.riders.length; i++) {
        for (let j = i + 1; j < sim.riders.length; j++) {
          const a = sim.riders[i];
          const b = sim.riders[j];
          // 深穿（>0.3m，约直径 11%）才算问题；瞬时浅穿会在下一帧被松弛纠正
          if (Math.hypot(a.x - b.x, a.y - b.y) < SIM.bodyRadius * 2 - 0.3) deepOverlapFrames++;
        }
      }
      const carriers = sim.riders.filter((r) => sim.goat.phase === 'carried' && sim.goat.carrier === r.id);
      if (carriers.length > 1) multiCarrier = true;
      if (sim.goat.phase === 'carried' && carriers.length === 0) multiCarrier = true;
    }
  }

  check('比赛按时结束', sim.finished, `steps=${steps}`);
  check('无 NaN/越界', !nan);
  check('体力与速度始终合法', !badStamina);
  check('马匹无系统性重叠（深穿帧很少）', deepOverlapFrames <= 2, `深穿帧数=${deepOverlapFrames}`);
  check('任意时刻最多一个持有者、且持有者存在', !multiCarrier);
  check('唯一一只羊（单一对象状态合法）', ['loose', 'carried', 'airborne'].includes(sim.goat.phase));

  const types = new Set(sim.events.map((e) => e.type));
  check('出现过抓羊', types.has('pickup'));
  check('出现过挤撞', types.has('collision'));
  check('出现过传球', types.has('pass'));
  console.log(`  事件类型覆盖: ${[...types].join(', ')}`);
  console.log(`  比分 ${cfg.redName} ${sim.redScore} : ${sim.blueScore} ${cfg.blueName}`);

  // ---------- 8. 回放编解码 ----------
  console.log('\n[8] 回放快照编解码');
  const replay = recorder.build();
  check('回放帧数 > 0', replay.frames.length > 100);
  const first = unpackFrame(replay.frames[0]);
  const last = unpackFrame(replay.frames[replay.frames.length - 1]);
  check('每帧含全部 8 名骑手', first.riders.length === 8 && last.riders.length === 8);
  check('解码坐标全部有限', first.riders.every((r) => Number.isFinite(r.x) && Number.isFinite(r.y)));
  check('回放时间随帧递增', last.time > first.time);
  check('回放结果比分与模拟一致', replay.result.redScore === sim.redScore && replay.result.blueScore === sim.blueScore);
}

testTurnRadius();
testStamina();
testShove();
testPickup();
testPassing();
testScore();
testFullMatch();

console.log(`\n结果：${passed} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
