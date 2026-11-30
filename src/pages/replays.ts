// 回放与统计页：历史比赛列表 + 队伍/骑手技术统计 + 可拖动进度的回放播放器

import { Application } from 'pixi.js';
import { TEAM_COLORS } from '../game/constants';
import { MatchRenderer, visualsFromConfig } from '../game/renderer';
import { deleteMatch, loadMatches, unpackFrame } from '../game/replay';
import type { MatchRecord, ReplayData, RiderStats, TeamStats } from '../game/types';
import { go, onRouteChange } from '../router';

const fmtTime = (sec: number): string => {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
};

const fmtDate = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours().toString().padStart(2, '0')}:${d
    .getMinutes()
    .toString()
    .padStart(2, '0')}`;
};

function teamStatsTable(name: string, color: string, st: TeamStats): string {
  return `
    <div class="card">
      <h3 style="margin-top:0;color:${color}">${name}</h3>
      <table>
        <tbody>
          <tr><td>得分</td><td><b>${st.score}</b></td></tr>
          <tr><td>冲进终点次数</td><td>${st.shots}</td></tr>
          <tr><td>控球时长</td><td>${fmtTime(st.possessionTime)}</td></tr>
          <tr><td>传球</td><td>${st.passes}</td></tr>
          <tr><td>拦截传球</td><td>${st.intercepts}</td></tr>
          <tr><td>挤撞抢羊</td><td>${st.steals}</td></tr>
        </tbody>
      </table>
    </div>`;
}

function riderTable(replay: ReplayData): string {
  return `
    <div class="card" style="overflow-x:auto">
      <h3 style="margin-top:0">骑手技术统计</h3>
      <table>
        <thead>
          <tr>
            <th>骑手</th><th>马 / 风格</th><th>抓羊</th><th>传球</th><th>拦截</th>
            <th>抢羊</th><th>掉羊</th><th>挤赢</th><th>挤输</th><th>控球</th><th>里程</th>
          </tr>
        </thead>
        <tbody>
          ${replay.result.riderResults
            .map((r) => {
              const s: RiderStats = r.stats;
              const c = TEAM_COLORS[r.team].hex;
              return `
              <tr>
                <td><span style="color:${c}">●</span> ${r.name}</td>
                <td class="muted">${r.horseName} / ${r.riderTypeName}</td>
                <td>${s.pickups}</td>
                <td>${s.passes}</td>
                <td>${s.intercepts}</td>
                <td>${s.steals}</td>
                <td>${s.drops}</td>
                <td>${s.shovesWon}</td>
                <td>${s.shovesLost}</td>
                <td>${fmtTime(s.possessionTime)}</td>
                <td>${Math.round(s.distance)}m</td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </div>`;
}

/** 历史比赛列表（没有选中具体场次时显示） */
export function renderReplayList(root: HTMLElement): void {
  const matches = loadMatches();
  root.innerHTML = `
    <div class="section-title">
      <h1>回放与统计</h1>
      <span class="pill">本地保留最近 ${matches.length} 场</span>
    </div>
    ${
      matches.length === 0
        ? `<div class="card" style="text-align:center;padding:40px">
             <p class="muted">还没有比赛记录。先去阵容页打一场叼羊吧。</p>
             <button class="primary" id="goLineup">去组队开赛</button>
           </div>`
        : `<div class="cards">
             ${matches
               .map(
                 (m) => `
               <div class="card">
                 <div class="section-title">
                   <h3 style="margin:0">${m.redName} ${m.redScore} : ${m.blueScore} ${m.blueName}</h3>
                   <span class="pill">${fmtDate(m.playedAt)}</span>
                 </div>
                 <div class="statline">
                   <span>草场 <b>${m.fieldName}</b></span>
                   <span>时长 <b>${fmtTime(m.duration)}</b></span>
                 </div>
                 <div style="display:flex;gap:8px;margin-top:12px">
                   <button class="primary" data-open="${m.id}" style="flex:1">看回放/统计</button>
                   <button data-del="${m.id}" class="ghost">删除</button>
                 </div>
               </div>`
               )
               .join('')}
           </div>`
    }
  `;
  root.querySelector('#goLineup')?.addEventListener('click', () => go('/lineup'));
  root.querySelectorAll<HTMLElement>('[data-open]').forEach((b) =>
    b.addEventListener('click', () => go(`/replay/${b.dataset.open}`))
  );
  root.querySelectorAll<HTMLElement>('[data-del]').forEach((b) =>
    b.addEventListener('click', () => {
      deleteMatch(b.dataset.del!);
      renderReplayList(root);
    })
  );
}

/** 单场回放播放器 + 统计 */
export function renderReplayViewer(root: HTMLElement, recordId: string): void {
  const record = loadMatches().find((m) => m.id === recordId);
  if (!record) {
    renderReplayList(root);
    return;
  }
  const replay = record.replay;

  root.innerHTML = `
    <div class="section-title">
      <h1>${record.redName} ${record.redScore} : ${record.blueScore} ${record.blueName}</h1>
      <button class="ghost" id="backList">← 返回列表</button>
    </div>

    <div class="hud">
      <span class="pill" id="rpClock">0:00</span>
      <span class="pill" id="rpScore">0 : 0</span>
      <span class="pill" id="rpEvent">准备播放</span>
    </div>

    <div class="stage" id="rpStage" style="aspect-ratio:${replay.width} / ${replay.height}"></div>

    <div class="card" style="margin-top:12px">
      <div class="replay-controls">
        <button id="rpPlay" class="primary">▶ 播放</button>
        <button id="rpSlow">0.5×</button>
        <input type="range" id="rpSeek" min="0" max="${replay.frames.length - 1}" value="0" />
        <span class="muted" id="rpFrame">1 / ${replay.frames.length}</span>
      </div>
    </div>

    <div class="grid" style="grid-template-columns:1fr 1fr;margin-top:14px">
      ${teamStatsTable(record.redName, TEAM_COLORS.red.hex, replay.result.redStats)}
      ${teamStatsTable(record.blueName, TEAM_COLORS.blue.hex, replay.result.blueStats)}
    </div>
    ${riderTable(replay)}

    <h2>比赛事件流水</h2>
    <div class="card event-log" style="height:auto;max-height:320px">
      ${replay.events
        .map((e) => {
          const color = e.team ? TEAM_COLORS[e.team].hex : 'var(--muted)';
          return `<div class="ev"><span class="muted">[${fmtTime(e.t)}]</span> <b style="color:${color}">${e.text}</b></div>`;
        })
        .join('')}
    </div>
  `;

  root.querySelector('#backList')?.addEventListener('click', () => go('/replays'));
  startPlayer(root, record);
}

function startPlayer(root: HTMLElement, record: MatchRecord): void {
  const replay = record.replay;
  const stageEl = root.querySelector<HTMLElement>('#rpStage')!;
  const clockEl = root.querySelector<HTMLElement>('#rpClock')!;
  const scoreEl = root.querySelector<HTMLElement>('#rpScore')!;
  const eventEl = root.querySelector<HTMLElement>('#rpEvent')!;
  const frameEl = root.querySelector<HTMLElement>('#rpFrame')!;
  const seekEl = root.querySelector<HTMLInputElement>('#rpSeek')!;
  const playBtn = root.querySelector<HTMLElement>('#rpPlay')!;
  const slowBtn = root.querySelector<HTMLElement>('#rpSlow')!;

  const app = new Application({
    antialias: true,
    background: 0x0e140f,
    resizeTo: stageEl,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true
  });
  stageEl.appendChild(app.view as HTMLCanvasElement);

  const renderer = new MatchRenderer(
    replay.config,
    replay.width,
    replay.height,
    visualsFromConfig(replay.config)
  );
  app.stage.addChild(renderer.root);
  const fit = () => renderer.fit(stageEl.clientWidth, stageEl.clientHeight);
  fit();
  window.addEventListener('resize', fit);

  let index = 0;
  let playing = false;
  let speedMul = 1;
  let acc = 0;
  let last = performance.now();

  const eventsUntil = (t: number) => replay.events.filter((e) => e.t <= t);

  function drawFrame(i: number): void {
    index = Math.max(0, Math.min(replay.frames.length - 1, i));
    const frame = unpackFrame(replay.frames[index]);
    // 事件游标：让粒子/浮字在对应时刻触发
    renderer.resetEventCursor();
    renderer.renderReplay(frame, -1, eventsUntil(frame.time));
    clockEl.textContent = fmtTime(frame.time);
    frameEl.textContent = `${index + 1} / ${replay.frames.length}`;
    seekEl.value = String(index);

    // 比分取当前时间之前最近的得分事件
    const scores = replay.events.filter((e) => e.type === 'score' && e.t <= frame.time);
    let red = 0;
    let blue = 0;
    for (const s of scores) (s.team === 'red' ? red++ : blue++);
    scoreEl.textContent = `${red} : ${blue}`;

    const lastEv = replay.events.filter((e) => e.t <= frame.time).pop();
    eventEl.textContent = lastEv ? lastEv.text : '比赛未开始';
  }

  const tick = (now: number): void => {
    const delta = now - last;
    last = now;
    if (playing) {
      acc += delta * speedMul;
      const frameMs = replay.dt * 1000;
      while (acc >= frameMs && index < replay.frames.length - 1) {
        acc -= frameMs;
        index++;
      }
      if (index >= replay.frames.length - 1) {
        playing = false;
        playBtn.textContent = '▶ 重播';
      }
      drawFrame(index);
    }
  };
  app.ticker.add(tick);
  drawFrame(0);

  playBtn.addEventListener('click', () => {
    if (index >= replay.frames.length - 1) {
      index = 0;
      renderer.resetEventCursor();
    }
    playing = !playing;
    playBtn.textContent = playing ? '⏸ 暂停' : '▶ 播放';
    last = performance.now();
  });

  slowBtn.addEventListener('click', () => {
    speedMul = speedMul === 1 ? 0.5 : speedMul === 0.5 ? 2 : 1;
    slowBtn.textContent = `${speedMul}×`;
  });

  seekEl.addEventListener('input', () => {
    playing = false;
    playBtn.textContent = '▶ 播放';
    drawFrame(Number(seekEl.value));
  });

  // 路由切走时清理
  const off = onRouteChange(() => {
    window.removeEventListener('resize', fit);
    app.destroy(false, { children: true });
    renderer.dispose();
    off();
  });
}
