// 叼羊比赛页：固定步长跑模拟 + Pixi 渲染 + 键盘接管己方骑手 + HUD/事件/终场结算

import { Application } from 'pixi.js';
import { SIM, TEAM_COLORS } from '../game/constants';
import { MatchSim, neutralInput } from '../game/sim';
import { MatchRenderer, visualsFromRiders } from '../game/renderer';
import { ReplayRecorder, saveMatch } from '../game/replay';
import type { MatchRecord } from '../game/types';
import { loadLineup } from '../state';
import { go } from '../router';

export function renderMatch(root: HTMLElement): void {
  const cfg = loadLineup();
  root.innerHTML = `
    <div class="hud">
      <div class="scoreboard">
        <span class="dot" style="background:${TEAM_COLORS.red.hex}"></span>
        <span id="redName">${cfg.redName}</span>
        <span id="score" style="font-size:24px">0 : 0</span>
        <span id="blueName">${cfg.blueName}</span>
        <span class="dot" style="background:${TEAM_COLORS.blue.hex}"></span>
      </div>
      <span class="pill" id="clock">3:00</span>
      <span class="pill" id="goatState">羊在场地中间</span>
      <span style="margin-left:auto" class="muted" id="riderInfo"></span>
    </div>

    <div class="match-shell">
      <div>
        <div class="stage" id="stage" style="height:min(62vh,640px);min-height:380px"></div>
        <div class="card" style="margin-top:12px">
          <div class="controls-help">
            <b>操作（接管红队任意骑手）：</b>
            <span class="kbd">W</span>/<span class="kbd">↑</span> 加速
            <span class="kbd">S</span>/<span class="kbd">↓</span> 减速（抓羊要放慢）
            <span class="kbd">A</span><span class="kbd">D</span>/<span class="kbd">←</span><span class="kbd">→</span> 转向
            <span class="kbd">Shift</span> 冲刺（更耗体力）
            <span class="kbd">Q</span> 弯腰抓羊（贴近且马速够低时）
            <span class="kbd">E</span> 把羊传给最近的空位队友
            <span class="kbd">Tab</span>/<span class="kbd">1-4</span> 切换接管骑手
            <span class="kbd">空格</span> 暂停
          </div>
        </div>
      </div>

      <div class="side-panel">
        <div class="card">
          <div class="section-title">
            <h3 style="margin:0">红队骑手（点击接管）</h3>
          </div>
          <div id="riderList"></div>
        </div>
        <div class="card">
          <h3 style="margin-top:0">比赛事件</h3>
          <div class="event-log" id="eventLog"></div>
        </div>
        <div style="display:flex;gap:8px">
          <button id="pauseBtn" style="flex:1">暂停</button>
          <button id="quitBtn" class="ghost">放弃比赛</button>
        </div>
      </div>
    </div>
  `;

  const stageEl = root.querySelector<HTMLElement>('#stage')!;
  const scoreEl = root.querySelector<HTMLElement>('#score')!;
  const clockEl = root.querySelector<HTMLElement>('#clock')!;
  const goatEl = root.querySelector<HTMLElement>('#goatState')!;
  const riderInfoEl = root.querySelector<HTMLElement>('#riderInfo')!;
  const riderListEl = root.querySelector<HTMLElement>('#riderList')!;
  const logEl = root.querySelector<HTMLElement>('#eventLog')!;

  const sim = new MatchSim(cfg);
  const recorder = new ReplayRecorder(sim);
  let app: Application | null = null;
  let renderer: MatchRenderer | null = null;
  let destroyed = false;
  let paused = false;
  let savedRecord: MatchRecord | null = null;
  let endShown = false;

  // 玩家默认接管红队第一个骑手
  sim.playerRider = sim.teamOf('red')[0].id;

  // ---------- 键盘 ----------
  const keys = new Set<string>();
  const onKeyDown = (e: KeyboardEvent): void => {
    if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.code === 'Space') {
      paused = !paused;
      return;
    }
    if (e.code === 'Tab') {
      cycleRider();
      return;
    }    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.slice(5));
      if (n >= 1 && n <= 4) {
        const reds = sim.teamOf('red');
        if (reds[n - 1]) sim.playerRider = reds[n - 1].id;
      }
    }
    keys.add(e.code);
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    keys.delete(e.code);
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  function cycleRider(): void {
    const reds = sim.teamOf('red');
    const idx = reds.findIndex((r) => r.id === sim.playerRider);
    sim.playerRider = reds[(idx + 1) % reds.length].id;
  }

  function readPlayerInput(): void {
    const inp = neutralInput();
    const up = keys.has('KeyW') || keys.has('ArrowUp');
    const down = keys.has('KeyS') || keys.has('ArrowDown');
    const left = keys.has('KeyA') || keys.has('ArrowLeft');
    const right = keys.has('KeyD') || keys.has('ArrowRight');
    if (up) inp.throttle = 1;
    else if (down) inp.throttle = -1;
    if (left) inp.steer -= 1;
    if (right) inp.steer += 1;
    inp.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
    inp.pickup = keys.has('KeyQ');

    // E：传给最近的、路线不被拦的空位队友
    if (keys.has('KeyE')) {
      const holder = sim.carrier();
      if (holder && holder.id === sim.playerRider) {
        const mate = pickPassMate(holder.id);
        if (mate >= 0) inp.passTo = mate;
      }
    }
    sim.playerInput = inp;
  }

  function pickPassMate(holderId: number): number {
    const holder = sim.riders[holderId];
    const open = sim.findOpenMate(holder);
    if (open && !sim.isPassLaneBlocked(holder, open)) return open.id;
    // 没有严格空位时，选路线没被拦的最近队友
    const mates = sim.riders
      .filter((r) => r.team === holder.team && r.id !== holder.id)
      .sort((a, b) => dist2(a, holder) - dist2(b, holder));
    for (const m of mates) {
      if (!sim.isPassLaneBlocked(holder, m)) return m.id;
    }
    return -1;
  }

  function dist2(a: { x: number; y: number }, b: { x: number; y: number }): number {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
  }

  // ---------- Pixi 应用 ----------
  app = new Application({
    antialias: true,
    background: 0x0e140f,
    resizeTo: stageEl,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true
  });
  stageEl.appendChild(app.view as HTMLCanvasElement);

  renderer = new MatchRenderer(cfg, sim.fieldW, sim.fieldH, visualsFromRiders(sim.riders));
  app.stage.addChild(renderer.root);
  const doFit = () => renderer?.fit(stageEl.clientWidth, stageEl.clientHeight);
  doFit();
  window.addEventListener('resize', doFit);

  // 固定步长累加器：渲染 60fps，模拟严格 30Hz，保证回放可复现
  const stepMs = SIM.dt * 1000;
  let acc = 0;
  let last = performance.now();
  let logCount = 0;

  const ticker = (now: number): void => {
    if (destroyed || !app || !renderer) return;
    let frame = Math.min(100, now - last);
    last = now;
    if (paused) frame = 0;

    if (!sim.finished) {
      acc += frame;
      let guard = 0;
      while (acc >= stepMs && guard < 8) {
        readPlayerInput();
        sim.step();
        recorder.record();
        acc -= stepMs;
        guard++;
      }
    } else if (!endShown) {
      endShown = true;
      savedRecord = saveMatch(recorder.build());
      showEndOverlay();
    }

    const alpha = acc / stepMs;
    renderer.renderSim(sim.riders, sim.goat, sim.time, alpha, sim.playerRider, sim.events);
    updateHud();
    updateRiderList();
    updateLog();
  };
  app.ticker.add(ticker);

  function fmtClock(t: number): string {
    const remain = Math.max(0, Math.ceil(cfg.duration - t));
    const m = Math.floor(remain / 60);
    const s = remain % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  function updateHud(): void {
    scoreEl.textContent = `${sim.redScore} : ${sim.blueScore}`;
    clockEl.textContent = fmtClock(sim.time);
    const carrier = sim.carrier();
    if (sim.goat.phase === 'carried' && carrier) {
      const teamName = carrier.team === 'red' ? cfg.redName : cfg.blueName;
      goatEl.textContent = `羊：${carrier.name}（${teamName}）`;
    } else if (sim.goat.phase === 'airborne') {
      goatEl.textContent = '羊：传球飞行中';
    } else {
      goatEl.textContent = sim.goat.cooldown > 0 ? '羊：刚落地' : '羊：在地上，谁近谁抓';
    }
    const me = sim.riders[sim.playerRider];
    if (me) {
      riderInfoEl.textContent = `接管：${me.name} / ${me.horseName} · 速度 ${me.speed.toFixed(1)}m/s · 体力 ${Math.round(me.stamina * 100)}%`;
    }
  }

  function updateRiderList(): void {
    const reds = sim.teamOf('red');
    const html = reds
      .map((r) => {
        const active = r.id === sim.playerRider;
        const hasGoat = sim.goat.phase === 'carried' && sim.goat.carrier === r.id;
        return `
          <div data-rider="${r.id}" style="display:flex;justify-content:space-between;align-items:center;
            padding:8px 10px;margin-bottom:6px;border-radius:8px;cursor:pointer;
            border:1px solid ${active ? 'var(--accent)' : 'var(--line)'};
            background:${active ? 'rgba(224,168,78,0.12)' : 'transparent'}">
            <div>
              <div style="font-weight:600">${r.name} ${hasGoat ? '🐑' : ''}</div>
              <div class="muted" style="font-size:12px">${r.horseName} · ${r.riderTypeName}</div>
            </div>
            <div style="width:80px">
              <div class="bar" style="margin:0"><i style="width:${Math.round(r.stamina * 100)}%"></i></div>
              <div class="muted" style="font-size:11px;text-align:right">${r.speed.toFixed(0)}m/s</div>
            </div>
          </div>`;
      })
      .join('');
    if (riderListEl.innerHTML !== html) {
      riderListEl.innerHTML = html;
      riderListEl.querySelectorAll<HTMLElement>('[data-rider]').forEach((el) => {
        el.addEventListener('click', () => {
          sim.playerRider = Number(el.dataset.rider);
        });
      });
    }
  }

  function updateLog(): void {
    if (sim.events.length === logCount) return;
    const fresh = sim.events.slice(logCount);
    logCount = sim.events.length;
    for (const e of fresh) {
      const div = document.createElement('div');
      div.className = 'ev';
      const mm = Math.floor(e.t / 60);
      const ss = Math.floor(e.t % 60).toString().padStart(2, '0');
      div.innerHTML = `<span class="muted">[${mm}:${ss}]</span> <b>${e.text}</b>`;
      logEl.appendChild(div);
      logEl.scrollTop = logEl.scrollHeight;
    }
  }

  function showEndOverlay(): void {
    const redWin = sim.redScore > sim.blueScore;
    const blueWin = sim.blueScore > sim.redScore;
    const title = redWin ? `${cfg.redName} 获胜！` : blueWin ? `${cfg.blueName} 获胜！` : '平局';
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="box">
        <h2 style="margin-top:0">终场哨响</h2>
        <div style="font-size:34px;font-weight:800;margin:8px 0">${sim.redScore} : ${sim.blueScore}</div>
        <p class="muted">${title}</p>
        <div style="display:flex;gap:10px;justify-content:center;margin-top:18px;flex-wrap:wrap">
          <button class="primary" id="viewReplay">看回放与统计</button>
          <button id="againBtn">再来一场</button>
          <button id="lineupBtn" class="ghost">回阵容页</button>
        </div>
      </div>`;
    stageEl.appendChild(overlay);
    overlay.querySelector('#viewReplay')?.addEventListener('click', () => {
      if (savedRecord) go(`/replay/${savedRecord.id}`);
    });
    overlay.querySelector('#againBtn')?.addEventListener('click', () => go('/match'));
    overlay.querySelector('#lineupBtn')?.addEventListener('click', () => go('/lineup'));
  }

  root.querySelector('#pauseBtn')?.addEventListener('click', () => {
    paused = !paused;
    root.querySelector<HTMLElement>('#pauseBtn')!.textContent = paused ? '继续' : '暂停';
  });
  root.querySelector('#quitBtn')?.addEventListener('click', () => go('/lineup'));

  // 清理：离开页面时销毁 Pixi 与监听
  const cleanup = (): void => {
    destroyed = true;
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('resize', doFit);
    app?.destroy(false, { children: true });
    renderer?.dispose();
  };
  (root as HTMLElement & { __cleanup?: () => void }).__cleanup = cleanup;
}
