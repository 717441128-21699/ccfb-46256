// 应用入口：顶部导航 + hash 路由，三个页面（阵容 / 比赛 / 回放统计）

import './styles.css';
import { onRouteChange, parseHash, type Route } from './router';
import { renderLineup } from './pages/lineup';
import { renderMatch } from './pages/match';
import { renderReplayList, renderReplayViewer } from './pages/replays';

const app = document.querySelector<HTMLDivElement>('#app')!;

function shell(active: string): string {
  const link = (hash: string, label: string, key: string) =>
    `<a href="#${hash}" class="${active === key ? 'active' : ''}">${label}</a>`;
  return `
    <div class="topbar">
      <div class="brand">叼羊 · 马背对抗
        <small>按马和骑手的真实本事算速度、转弯、体力与挤撞</small>
      </div>
      <nav class="nav">
        ${link('/lineup', '队伍阵容', 'lineup')}
        ${link('/match', '叼羊比赛', 'match')}
        ${link('/replays', '回放统计', 'replays')}
      </nav>
    </div>
    <div id="page"></div>
  `;
}

let currentShell = '';

function render(route: Route): void {
  const active = route.name === 'replay' ? 'replays' : route.name;
  const shellKey = active;
  const prev = app.querySelector<HTMLElement>('#page');
  // 触发旧页面清理（移除 Pixi 应用与全局监听）
  const cleanup = (prev as (HTMLElement & { __cleanup?: () => void }) | null)?.__cleanup;
  if (cleanup) cleanup();

  if (shellKey !== currentShell) {
    app.innerHTML = shell(active);
    currentShell = shellKey;
  }
  const page = app.querySelector<HTMLElement>('#page')!;

  switch (route.name) {
    case 'lineup':
      renderLineup(page);
      break;
    case 'match':
      renderMatch(page);
      break;
    case 'replays':
      renderReplayList(page);
      break;
    case 'replay':
      renderReplayViewer(page, route.id);
      break;
  }
}

if (!location.hash) location.hash = '/lineup';
onRouteChange(render);
render(parseHash());
