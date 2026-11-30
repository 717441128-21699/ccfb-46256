// 极简 hash 路由：#/lineup | #/match | #/replays | #/replay/:id

export type Route =
  | { name: 'lineup' }
  | { name: 'match' }
  | { name: 'replays' }
  | { name: 'replay'; id: string };

export function parseHash(): Route {
  const h = location.hash.replace(/^#/, '') || '/lineup';
  const parts = h.split('/').filter(Boolean);
  if (parts[0] === 'match') return { name: 'match' };
  if (parts[0] === 'replays') return { name: 'replays' };
  if (parts[0] === 'replay' && parts[1]) return { name: 'replay', id: parts[1] };
  return { name: 'lineup' };
}

export function go(path: string): void {
  location.hash = path;
}

export function onRouteChange(cb: (r: Route) => void): () => void {
  const handler = () => cb(parseHash());
  window.addEventListener('hashchange', handler);
  return () => window.removeEventListener('hashchange', handler);
}
