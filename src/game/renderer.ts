// PixiJS 渲染器：把模拟状态（或回放帧）画成草场、终点圈、马匹骑手与羊
// 渲染层只读状态，不修改模拟；实时比赛在两次 30Hz 模拟之间做插值，回放直接按帧播放。
// 约定：马匹图形统一朝"上"(-y)画，容器 rotation 直接等于物理朝向 facing。

import { Container, Graphics, Text } from 'pixi.js';
import { SIM, TEAM_COLORS } from './constants';
import { getField, getHorse, getRiderType } from './data';
import type { GoatState, MatchConfig, RiderState, TeamId } from './types';
import type { UnpackedFrame } from './replay';
import { clamp } from './vec';

export interface RiderVisual {
  id: number;
  team: TeamId;
  name: string;
  coat: number;
  mane: number;
  riderColor: number;
}

interface RiderView {
  root: Container;
  legFL: Graphics;
  legFR: Graphics;
  legBL: Graphics;
  legBR: Graphics;
  ring: Graphics;
  barBg: Graphics;
  bar: Graphics;
  pickupRing: Graphics;
  label: Text;
  id: number;
  team: TeamId;
  phase: number;
}

export interface RenderFrame {
  riders: {
    id: number;
    x: number;
    y: number;
    facing: number;
    speed: number;
    stamina: number;
    pickup: number;
  }[];
  goatPhase: 0 | 1 | 2;
  gx: number;
  gy: number;
  carrier: number;
  time: number;
}

const fromSim = (riders: RiderState[], goat: GoatState, time: number): RenderFrame => ({
  riders: riders.map((r) => ({
    id: r.id,
    x: r.x,
    y: r.y,
    facing: r.facing,
    speed: r.speed,
    stamina: r.stamina,
    pickup: r.pickupTimer > 0 ? 1 - r.pickupTimer / r.pickupDuration : 0
  })),
  goatPhase: goat.phase === 'carried' ? 1 : goat.phase === 'airborne' ? 2 : 0,
  gx: goat.x,
  gy: goat.y,
  carrier: goat.carrier,
  time
});

/** 浮字与粒子事件（实时用模拟事件，回放用重放的事件） */
interface RenderEvent {
  t: number;
  type: string;
  x?: number;
  y?: number;
  text: string;
}

const SHORT_FLOAT: Record<string, string> = {
  pickup: '抓到羊',
  pass: '传球',
  intercept: '拦截',
  steal: '抢羊',
  drop: '羊掉了',
  score: '得分！'
};

export class MatchRenderer {
  readonly root = new Container();
  private fieldLayer = new Container();
  private riderLayer = new Container();
  private fxLayer = new Container();
  private views = new Map<number, RiderView>();
  private goatG = new Graphics();
  private goatShadow = new Graphics();
  private particles: { g: Graphics; vx: number; vy: number; life: number; max: number }[] = [];
  private floats: { text: Text; life: number; max: number }[] = [];
  private scale = 4;
  private cfg: MatchConfig;
  private goalR: number;
  private prev: RenderFrame | null = null;
  private visualById: Map<number, RiderVisual>;
  private lastEventCount = 0;

  constructor(
    config: MatchConfig,
    readonly width: number,
    readonly height: number,
    visuals: RiderVisual[]
  ) {
    this.cfg = config;
    this.goalR = getField(config.fieldId).goalRadius;
    this.visualById = new Map(visuals.map((vv) => [vv.id, vv]));
    this.root.addChild(this.fieldLayer, this.riderLayer, this.fxLayer);
    this.drawField();
    this.fxLayer.addChild(this.goatShadow, this.goatG);
  }

  /** 根据画布可用尺寸计算缩放，保证整块草场都能看见 */
  fit(canvasW: number, canvasH: number): number {
    const pad = 24;
    this.scale = Math.min(
      (canvasW - pad * 2) / this.width,
      (canvasH - pad * 2) / this.height
    );
    this.root.scale.set(this.scale);
    this.root.position.set(
      (canvasW - this.width * this.scale) / 2,
      (canvasH - this.height * this.scale) / 2
    );
    return this.scale;
  }

  private drawField(): void {
    const f = getField(this.cfg.fieldId);
    const g = new Graphics();
    g.beginFill(f.ground).drawRect(0, 0, this.width, this.height).endFill();
    for (let i = 0; i < this.width; i += 10) {
      if (Math.floor(i / 10) % 2 === 0) {
        g.beginFill(f.groundDark, 0.35).drawRect(i, 0, 10, this.height).endFill();
      }
    }
    g.lineStyle(0.35, 0x4a3520, 1).drawRect(1, 1, this.width - 2, this.height - 2);
    g.moveTo(this.width / 2, 0).lineTo(this.width / 2, this.height);
    g.drawCircle(this.width / 2, this.height / 2, 9);
    g.drawCircle(this.width / 2, this.height / 2, 1.2);
    this.fieldLayer.addChild(g);

    (['red', 'blue'] as TeamId[]).forEach((team) => {
      const cx = team === 'red' ? this.width - 4 : 4;
      const cy = this.height / 2;
      const col = TEAM_COLORS[team];
      const cg = new Graphics();
      cg.beginFill(col.main, 0.18).lineStyle(0.4, col.light, 0.95).drawCircle(cx, cy, this.goalR);
      cg.endFill();
      cg.lineStyle(0.25, col.light, 0.7).drawCircle(cx, cy, this.goalR * 0.55);
      const t = new Text(team === 'red' ? this.cfg.redName : this.cfg.blueName, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: 3.0,
        fill: col.light,
        align: 'center'
      });
      t.anchor.set(0.5);
      t.position.set(cx, cy - this.goalR - 2.4);
      this.fieldLayer.addChild(cg, t);
    });
  }

  private ensureRider(vv: RiderVisual): RiderView {
    const existing = this.views.get(vv.id);
    if (existing) return existing;

    const root = new Container();
    const col = TEAM_COLORS[vv.team];

    // 马腿：枢轴在马身连接处，朝下（+y）画，旋转即摆腿
    const mkLeg = (x: number) => {
      const lg = new Graphics();
      lg.beginFill(0x2c2118).drawRoundedRect(-0.16, 0, 0.32, 1.5, 0.12).endFill();
      lg.position.set(x, 0.85);
      return lg;
    };
    const legFL = mkLeg(0.85);
    const legFR = mkLeg(0.85);
    const legBL = mkLeg(-0.85);
    const legBR = mkLeg(-0.85);

    const horse = new Graphics();
    // 马身，头朝 -y（上）
    horse.beginFill(vv.coat).drawRoundedRect(-0.85, -1.5, 1.7, 3.0, 0.55).endFill();
    // 脖子与头（上方）
    horse.beginFill(vv.coat).drawPolygon([-0.7, -1.1, -1.25, -2.0, -0.75, -2.25, -0.2, -1.35]).endFill();
    horse.beginFill(vv.coat).drawRoundedRect(-1.5, -2.25, 0.85, 0.55, 0.2).endFill();
    // 耳朵
    horse.beginFill(vv.mane).drawRect(-1.65, -2.25, 0.3, 0.16).drawRect(-1.62, -2.36, 0.28, 0.16).endFill();
    // 鬃毛
    horse.beginFill(vv.mane).drawPolygon([-0.85, -1.15, -1.25, -1.55, -0.8, -1.7]).endFill();
    // 尾巴（下方）
    horse.beginFill(vv.mane).drawRoundedRect(-0.5, 1.4, 1.1, 0.35, 0.15).endFill();
    // 眼睛
    horse.beginFill(0x111111).drawCircle(-1.15, -2.25, 0.11).endFill();

    // 骑手：上身 + 头盔，队伍色袖标
    const rider = new Graphics();
    rider.beginFill(vv.riderColor).drawRoundedRect(-0.45, -1.7, 0.9, 0.95, 0.25).endFill();
    rider.beginFill(col.main).drawRoundedRect(-0.5, -1.25, 1.0, 0.32, 0.12).endFill();
    rider.beginFill(col.dark).drawCircle(0, -1.95, 0.33).endFill();
    rider.beginFill(0xf2d3b3).drawCircle(0, -1.92, 0.2).endFill();

    const ring = new Graphics();
    ring.lineStyle(0.18, 0xffffff, 0.9).drawCircle(0, 0, 2.0);
    ring.visible = false;

    const barBg = new Graphics();
    barBg.beginFill(0x000000, 0.45).drawRoundedRect(-1.3, -3.1, 2.6, 0.34, 0.12).endFill();
    const bar = new Graphics();

    const label = new Text(vv.name, {
      fontFamily: 'system-ui, sans-serif',
      fontSize: 1.5,
      fill: col.light,
      stroke: 0x000000,
      strokeThickness: 0.3
    });
    label.anchor.set(0.5, 1);
    label.position.set(0, -3.3);

    const pickupRing = new Graphics();
    pickupRing.visible = false;

    root.addChild(legBL, legBR, legFL, legFR, horse, rider, ring, barBg, bar, pickupRing, label);
    this.riderLayer.addChild(root);

    const view: RiderView = {
      root,
      legFL,
      legFR,
      legBL,
      legBR,
      ring,
      barBg,
      bar,
      pickupRing,
      label,
      id: vv.id,
      team: vv.team,
      phase: 0
    };
    this.views.set(vv.id, view);
    return view;
  }

  /** 实时模式：从模拟取状态，并在 prev/curr 间插值 */
  renderSim(
    riders: RiderState[],
    goat: GoatState,
    time: number,
    alpha: number,
    selectedId: number,
    events: RenderEvent[]
  ): void {
    const curr = fromSim(riders, goat, time);
    const frame = this.prev ? this.interpolate(this.prev, curr, alpha) : curr;
    this.consumeEvents(events);
    this.drawFrame(frame, selectedId, goat.phase);
    this.prev = curr;
  }

  /** 回放模式：喂入解码帧与该时间点之前应触发的事件 */
  renderReplay(frame: UnpackedFrame, selectedId: number, events: RenderEvent[]): void {
    this.consumeEvents(events);
    this.drawFrame(
      {
        riders: frame.riders,
        goatPhase: frame.goatPhase,
        gx: frame.gx,
        gy: frame.gy,
        carrier: frame.carrier,
        time: frame.time
      },
      selectedId,
      frame.goatPhase === 1 ? 'carried' : frame.goatPhase === 2 ? 'airborne' : 'loose'
    );
  }

  resetEventCursor(): void {
    this.lastEventCount = 0;
    this.prev = null;
  }

  private consumeEvents(evs: RenderEvent[]): void {
    for (let i = this.lastEventCount; i < evs.length; i++) {
      const e = evs[i];
      if (e.x === undefined || e.y === undefined) continue;
      if (e.type === 'collision') this.spawnBurst(e.x, e.y, 0xffd9a0, 7);
      if (e.type === 'steal' || e.type === 'intercept') this.spawnBurst(e.x, e.y, 0xffd166, 10);
      if (e.type === 'score') this.spawnBurst(e.x, e.y, 0xffe066, 16);
      if (e.type === 'drop') this.spawnBurst(e.x, e.y, 0xf0e6d2, 6);
      const short = SHORT_FLOAT[e.type];
      if (short) this.spawnFloat(e.x, e.y, short);
    }
    this.lastEventCount = evs.length;
  }

  private interpolate(a: RenderFrame, b: RenderFrame, t: number): RenderFrame {
    return {
      ...b,
      riders: b.riders.map((rb) => {
        const ra = a.riders.find((x) => x.id === rb.id);
        if (!ra) return rb;
        return { ...rb, x: ra.x + (rb.x - ra.x) * t, y: ra.y + (rb.y - ra.y) * t };
      }),
      gx: a.gx + (b.gx - a.gx) * t,
      gy: a.gy + (b.gy - a.gy) * t
    };
  }

  private drawFrame(frame: RenderFrame, selectedId: number, goatPhase: GoatState['phase']): void {
    for (const rd of frame.riders) {
      const vv = this.visualById.get(rd.id);
      if (!vv) continue;
      const view = this.ensureRider(vv);
      view.root.position.set(rd.x, rd.y);
      view.root.rotation = rd.facing;
      view.ring.visible = rd.id === selectedId;

      view.phase += rd.speed * 0.18;
      const swing = Math.sin(view.phase) * clamp(rd.speed / 8, 0.15, 1) * 0.55;
      view.legFL.rotation = swing;
      view.legBR.rotation = swing;
      view.legFR.rotation = -swing;
      view.legBL.rotation = -swing;

      view.bar.clear();
      const st = clamp(rd.stamina, 0, 1);
      const col = st > 0.65 ? 0x7ed957 : st > SIM.staminaHalf ? 0xffd166 : 0xff6b5c;
      view.bar.beginFill(col).drawRoundedRect(-1.26, -3.06, 2.52 * st, 0.26, 0.1).endFill();

      view.pickupRing.clear();
      if (rd.pickup > 0) {
        view.pickupRing
          .lineStyle(0.22, 0x9be564, 1)
          .arc(0, 0, 1.9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * rd.pickup);
        view.pickupRing.visible = true;
      } else {
        view.pickupRing.visible = false;
      }
    }

    this.drawGoat(frame, goatPhase);
    this.updateParticles();
    this.updateFloats();
  }

  private drawGoat(frame: RenderFrame, phase: GoatState['phase']): void {
    this.goatG.clear();
    this.goatShadow.clear();
    const { gx, gy } = frame;

    this.goatShadow.beginFill(0x000000, 0.22).drawEllipse(gx, gy + 0.5, 1.0, 0.45).endFill();

    if (phase === 'carried') {
      // 羊夹在持羊者马身侧（世界坐标即模拟里的羊坐标）
      this.goatG.beginFill(0xf2efe6).drawEllipse(gx, gy, 0.95, 0.6).endFill();
      this.goatG.beginFill(0x2b2b2b).drawCircle(gx + 0.8, gy - 0.1, 0.28).endFill();
      this.goatG.lineStyle(0.12, 0x2b2b2b).moveTo(gx - 0.8, gy + 0.2).lineTo(gx - 1.3, gy + 0.6);
      return;
    }

    if (phase === 'airborne') {
      this.goatG.beginFill(0xf2efe6).drawEllipse(gx, gy - 1.2, 0.8, 0.5).endFill();
      this.goatG
        .lineStyle(0.14, 0x888888)
        .arc(gx - 0.2, gy - 1.2, 0.5, Math.PI * 0.1, Math.PI * 0.9)
        .arc(gx + 0.2, gy - 1.2, 0.5, Math.PI * 0.1, Math.PI * 0.9);
      return;
    }

    // 地上的羊
    this.goatG.beginFill(0xf2efe6).drawEllipse(gx, gy, 1.0, 0.62).endFill();
    this.goatG.beginFill(0x2b2b2b).drawCircle(gx + 0.85, gy - 0.1, 0.3).endFill();
    this.goatG.lineStyle(0.12, 0x2b2b2b).moveTo(gx - 0.9, gy).lineTo(gx - 1.35, gy + 0.35);
    this.goatG.lineStyle(0.15, 0xffe066, 0.8).drawEllipse(gx, gy, 1.5, 1.0);
  }

  private spawnBurst(x: number, y: number, color: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const g = new Graphics();
      g.beginFill(color).drawCircle(0, 0, 0.16 + Math.random() * 0.12).endFill();
      g.position.set(x, y);
      const a = Math.random() * Math.PI * 2;
      const sp = 2 + Math.random() * 3.5;
      this.fxLayer.addChild(g);
      this.particles.push({ g, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.6, max: 0.6 });
    }
  }

  private spawnFloat(x: number, y: number, text: string): void {
    const t = new Text(text, {
      fontFamily: 'system-ui, sans-serif',
      fontSize: 1.8,
      fill: 0xffffff,
      stroke: 0x000000,
      strokeThickness: 0.35
    });
    t.anchor.set(0.5);
    t.position.set(x, y - 2.5);
    this.fxLayer.addChild(t);
    this.floats.push({ text: t, life: 1.0, max: 1.0 });
  }

  private updateParticles(): void {
    const dt = SIM.dt;
    for (const p of this.particles) {
      p.life -= dt;
      p.g.position.x += p.vx * dt;
      p.g.position.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
      p.g.alpha = clamp(p.life / p.max, 0, 1);
    }
    for (const p of this.particles.filter((x) => x.life <= 0)) {
      this.fxLayer.removeChild(p.g);
      p.g.destroy();
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  private updateFloats(): void {
    const dt = SIM.dt;
    for (const f of this.floats) {
      f.life -= dt;
      f.text.alpha = clamp(f.life / f.max, 0, 1);
      f.text.position.y -= dt * 1.4;
    }
    for (const f of this.floats.filter((x) => x.life <= 0)) {
      this.fxLayer.removeChild(f.text);
      f.text.destroy();
    }
    this.floats = this.floats.filter((f) => f.life > 0);
  }

  dispose(): void {
    this.root.destroy({ children: true });
  }
}

/** 从实时骑手状态构造外观表 */
export const visualsFromRiders = (riders: RiderState[]): RiderVisual[] =>
  riders.map((r) => ({
    id: r.id,
    team: r.team,
    name: r.name,
    coat: r.coat,
    mane: r.mane,
    riderColor: r.riderColor
  }));

/** 从比赛配置构造外观表（回放用） */
export const visualsFromConfig = (config: MatchConfig): RiderVisual[] => {
  const out: RiderVisual[] = [];
  let id = 0;
  const push = (team: TeamId, cfgs: MatchConfig['redTeam']) => {
    for (const c of cfgs) {
      const h = getHorse(c.horseId);
      const rt = getRiderType(c.riderTypeId);
      out.push({
        id: id++,
        team,
        name: c.name,
        coat: h.coat,
        mane: h.mane,
        riderColor: rt.color
      });
    }
  };
  push('red', config.redTeam);
  push('blue', config.blueTeam);
  return out;
};
