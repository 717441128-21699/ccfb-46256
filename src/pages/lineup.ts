// 队伍阵容页：挑马种、配骑手类型、编辑四人阵容、选草场，然后开赛

import { FIELDS, HORSE_BREEDS, RIDER_TYPES } from '../game/data';
import { SIM, TEAM_COLORS } from '../game/constants';
import type { HorseBreed, MatchConfig, RiderConfig, RiderType, TeamId } from '../game/types';
import { defaultConfig, loadLineup, saveLineup, validateLineup } from '../state';
import { go } from '../router';

const pct = (v: number, max: number): number => Math.round((v / max) * 100);

function statBar(label: string, value: number, max: number, unit = ''): string {
  return `
    <div>
      <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muted)">
        <span>${label}</span><span style="color:var(--fg)">${value}${unit}</span>
      </div>
      <div class="bar"><i style="width:${pct(value, max)}%"></i></div>
    </div>`;
}

function horseCard(h: HorseBreed, selected: boolean): string {
  return `
    <div class="card ${selected ? 'selected' : ''}" data-horse="${h.id}">
      <div class="section-title">
        <h3 style="margin:0">${h.name}</h3>
        <span class="pill">${h.weight}kg</span>
      </div>
      <p class="muted" style="font-size:13px;min-height:38px">${h.desc}</p>
      ${statBar('最高速度', h.topSpeed, 18, ' m/s')}
      ${statBar('加速', h.accel, 5.5, ' m/s²')}
      ${statBar('灵活(越大越灵)', h.agility, 1.4)}
      ${statBar('体力容量', h.stamina, 120)}
      <div class="statline"><span>最小弯基准 <b>${h.minTurnRadius}m</b></span></div>
    </div>`;
}

function riderCard(r: RiderType, selected: boolean): string {
  return `
    <div class="card ${selected ? 'selected' : ''}" data-rider="${r.id}">
      <div class="section-title">
        <h3 style="margin:0">${r.name}</h3>
        <span class="pill">勇猛 ${Math.round(r.aggression * 100)}</span>
      </div>
      <p class="muted" style="font-size:13px;min-height:38px">${r.desc}</p>
      ${statBar('速度修正', r.speedMul, 1.15, '×')}
      ${statBar('灵活修正', r.agilityMul, 1.2, '×')}
      ${statBar('抓羊速度(越小越快)', 1.15 - r.pickupTimeMul, 0.5)}
      ${statBar('传球速度', r.passSpeedMul, 1.2, '×')}
    </div>`;
}

export function renderLineup(root: HTMLElement): void {
  let cfg: MatchConfig = loadLineup();

  const draw = (): void => {
    root.innerHTML = `
      <h1>队伍阵容</h1>
      <p class="muted" style="margin-top:-6px">
        每队 4 名骑手，各配一匹马和一种骑手风格。马决定体重、速度、加速、转弯和体力；骑手在马的底子上做修正。
      </p>

      <div class="grid" style="grid-template-columns:1fr 1fr;gap:16px">
        <div class="card">
          <label class="muted" style="font-size:13px">红队队名（攻右侧终点圈）</label>
          <input type="text" id="redName" value="${cfg.redName}" maxlength="10" style="margin-top:6px" />
        </div>
        <div class="card">
          <label class="muted" style="font-size:13px">蓝队队名（电脑，攻左侧终点圈）</label>
          <input type="text" id="blueName" value="${cfg.blueName}" maxlength="10" style="margin-top:6px" />
        </div>
      </div>

      <h2>红队阵容（玩家可接管）</h2>
      <div id="roster-red" class="team-red">${rosterHtml('red', cfg.redTeam)}</div>

      <h2>蓝队阵容（电脑）</h2>
      <div id="roster-blue" class="team-blue">${rosterHtml('blue', cfg.blueTeam)}</div>

      <h2>选择草场</h2>
      <div class="cards">
        ${FIELDS.map(
          (f) => `
          <div class="card ${cfg.fieldId === f.id ? 'selected' : ''}" data-field="${f.id}">
            <div class="section-title"><h3 style="margin:0">${f.name}</h3>
              <span class="pill">${f.width}×${f.height}m</span></div>
            <p class="muted" style="font-size:13px">${f.desc}</p>
            <div class="statline"><span>终点圈半径 <b>${f.goalRadius}m</b></span></div>
          </div>`
        ).join('')}
      </div>

      <h2>马种图鉴</h2>
      <div class="cards">${HORSE_BREEDS.map((h) => horseCard(h, false)).join('')}</div>

      <h2>骑手风格</h2>
      <div class="cards">${RIDER_TYPES.map((r) => riderCard(r, false)).join('')}</div>

      <h2>叼羊规则（按马和骑手的实际本事算）</h2>
      <div class="card" style="line-height:1.9;font-size:14px">
        <ul style="margin:0;padding-left:20px">
          <li>马跑得越快，能拐的<b>最小弯越大</b>；高速冲过来只能走大弯，急弯必须先减速。</li>
          <li>两匹马侧面相挤，比 <b>体重 + 当时速度</b> 的合力，力气小的被挤开、掉速还耗体力。</li>
          <li>夹着羊的马更沉：最高速度打折、转向变笨、<b>体力掉得比空手快</b>；体力低于一半后最高速度下降。</li>
          <li>持羊者被 <b>${SIM.surroundCount} 个以上对手围住</b>、身边又有没人盯的队友时会把羊甩传出去；传球路线上有对手拦截则不能传。</li>
          <li>羊掉地上后，谁先贴近并把马放慢到 ${SIM.pickupMaxSpeed} m/s 以内，谁弯腰抓（抓羊要花约 ${SIM.pickupBaseTime} 秒）。</li>
          <li>任何时候场上只有一只羊、最多一个人拿着；把羊扔进<b>对方终点圈</b>才算得分。</li>
        </ul>
      </div>

      <div style="display:flex;gap:12px;margin:22px 0 10px">
        <button class="primary" id="startBtn">开始叼羊比赛 →</button>
        <button id="resetBtn">恢复默认阵容</button>
        <span class="muted" style="align-self:center" id="errMsg"></span>
      </div>
    `;

    bind();
  };

  function rosterHtml(team: TeamId, riders: RiderConfig[]): string {
    return riders
      .map(
        (rc, i) => `
      <div class="roster-row">
        <div class="idx">${i + 1}</div>
        <input type="text" data-team="${team}" data-kind="name" data-i="${i}" value="${rc.name}" maxlength="8" />
        <select data-team="${team}" data-kind="horse" data-i="${i}">
          ${HORSE_BREEDS.map(
            (h) => `<option value="${h.id}" ${h.id === rc.horseId ? 'selected' : ''}>${h.name} · ${h.weight}kg · ${h.topSpeed}m/s</option>`
          ).join('')}
        </select>
        <select data-team="${team}" data-kind="rider" data-i="${i}">
          ${RIDER_TYPES.map(
            (t) => `<option value="${t.id}" ${t.id === rc.riderTypeId ? 'selected' : ''}>${t.name}</option>`
          ).join('')}
        </select>
        <span style="color:${TEAM_COLORS[team].hex};font-size:12px">${team === 'red' ? '红' : '蓝'}</span>
      </div>`
      )
      .join('');
  }

  function bind(): void {
    root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-team]').forEach((el) => {
      el.addEventListener('change', () => {
        const team = el.dataset.team as TeamId;
        const i = Number(el.dataset.i);
        const kind = el.dataset.kind;
        const target = team === 'red' ? cfg.redTeam : cfg.blueTeam;
        if (kind === 'name') target[i].name = (el as HTMLInputElement).value.trim() || target[i].name;
        if (kind === 'horse') target[i].horseId = (el as HTMLSelectElement).value;
        if (kind === 'rider') target[i].riderTypeId = (el as HTMLSelectElement).value;
        saveLineup(cfg);
      });
    });

    const redName = root.querySelector<HTMLInputElement>('#redName');
    const blueName = root.querySelector<HTMLInputElement>('#blueName');
    redName?.addEventListener('change', () => {
      cfg.redName = redName.value.trim() || cfg.redName;
      saveLineup(cfg);
    });
    blueName?.addEventListener('change', () => {
      cfg.blueName = blueName.value.trim() || cfg.blueName;
      saveLineup(cfg);
    });

    root.querySelectorAll<HTMLElement>('[data-field]').forEach((el) => {
      el.addEventListener('click', () => {
        cfg.fieldId = el.dataset.field!;
        saveLineup(cfg);
        draw();
      });
    });

    root.querySelector('#resetBtn')?.addEventListener('click', () => {
      cfg = defaultConfig();
      saveLineup(cfg);
      draw();
    });

    root.querySelector('#startBtn')?.addEventListener('click', () => {
      const err = validateLineup(cfg);
      const errEl = root.querySelector('#errMsg');
      if (err) {
        if (errEl) errEl.textContent = '⚠ ' + err;
        return;
      }
      saveLineup(cfg);
      go('/match');
    });
  }

  draw();
}
