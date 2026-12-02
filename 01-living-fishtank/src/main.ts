// Living fishtank: five fish whose colours and habits are borrowed from a famous arcade maze.
// One yellow fish eats the food you drop. The other four steer towards a target point, each worked out by its
// own rule, and switch between scattering to their corner of the tank and chasing the yellow fish.
import './style.css';

type Vec = { x: number; y: number };
const v = (x: number, y: number): Vec => ({ x, y });
const add = (a: Vec, b: Vec): Vec => v(a.x + b.x, a.y + b.y);
const sub = (a: Vec, b: Vec): Vec => v(a.x - b.x, a.y - b.y);
const mul = (a: Vec, k: number): Vec => v(a.x * k, a.y * k);
const len = (a: Vec): number => Math.hypot(a.x, a.y);
const norm = (a: Vec): Vec => {
  const l = len(a);
  return l > 1e-6 ? v(a.x / l, a.y / l) : v(1, 0);
};
const limit = (a: Vec, max: number): Vec => (len(a) > max ? mul(norm(a), max) : a);
const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

type Corner = 'tl' | 'tr' | 'bl' | 'br';
// A chaser's place on the hidden rails: on the edge from node `from` to node `to`, `prog` of the way along.
type Rail = { from: number; to: number; prog: number };
type Role = 'chomper' | 'chaser' | 'ambusher' | 'flanker' | 'shy';

interface Fish {
  name: string;
  role: Role;
  rule: string;
  body: string;
  dark: string;
  light: string;
  corner: Corner | null;
  size: number; // in tank units (T)
  speed: number; // in T per second
  pos: Vec;
  vel: Vec;
  target: Vec;
  tail: number;
  chomp: number;
  frightened: number; // seconds left
  homeward: number; // seconds left swimming home after being caught
  wander: Vec;
  bolt: number; // seconds left of a startled dart (chomper only)
  rail: Rail | null; // the four chasers ride hidden rails; Sunny swims free
}

type FishKind = Pick<Fish, 'name' | 'role' | 'rule' | 'body' | 'dark' | 'light' | 'corner' | 'size' | 'speed'>;

interface Food {
  pos: Vec;
  vy: number;
  power: boolean;
  settled: number;
  seed: number;
}

interface Bubble {
  pos: Vec;
  r: number;
  vy: number;
  seed: number;
}

interface Weed {
  x: number;
  h: number;
  segs: number;
  hue: number;
  width: number;
  phase: number;
}

interface Rock {
  x: number;
  w: number;
  h: number;
  shade: number;
}

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');

const canvas = document.createElement('canvas');
canvas.setAttribute('role', 'img');
canvas.setAttribute('aria-label', 'An aquarium with five fish. Click the water to drop food.');
const maybeCtx = canvas.getContext('2d');
if (maybeCtx === null) throw new Error('No 2D canvas');
const ctx: CanvasRenderingContext2D = maybeCtx;

// ---- layout --------------------------------------------------------------------------------------------------
let W = 0;
let H = 0;
let T = 24; // one "tile": every distance and speed is measured in it
let surface = 0;
let sandTop = 0;
let weeds: Weed[] = [];
let rocks: Rock[] = [];
let fish: Fish[] = [];
let now = 0;

function layout(): void {
  const oldW = W;
  const oldH = H;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  T = clamp(Math.min(W, H * 1.6) / 30, 14, 34);
  surface = H * 0.07;
  sandTop = H - clamp(H * 0.13, 50, 120);

  if (oldW > 0) {
    for (const f of fish) f.pos = v((f.pos.x / oldW) * W, (f.pos.y / oldH) * H);
  }
  weeds = [];
  const n = Math.max(5, Math.round(W / 110));
  for (let i = 0; i < n; i++) {
    weeds.push({
      x: (W * (i + rand(0.15, 0.85))) / n,
      h: rand(0.25, 0.55) * (sandTop - surface),
      segs: 9,
      hue: rand(95, 150),
      width: rand(T * 0.25, T * 0.5),
      phase: rand(0, Math.PI * 2),
    });
  }
  rocks = [];
  const r = Math.max(3, Math.round(W / 260));
  for (let i = 0; i < r; i++) {
    rocks.push({ x: rand(0.05, 0.95) * W, w: rand(1.5, 3.5) * T, h: rand(0.8, 1.8) * T, shade: rand(0, 1) });
  }
  rocks.sort((a, b) => b.h - a.h);
  buildRails();
  for (const f of fish) if (f.role !== 'chomper') placeOnRails(f);
}

// The water the fish may swim in, kept a little away from the glass, the surface and the sand.
const water = () => ({ l: T * 1.2, r: W - T * 1.2, t: surface + T * 1.2, b: sandTop - T });
const keepIn = (p: Vec): Vec => {
  const w = water();
  return v(clamp(p.x, w.l, w.r), clamp(p.y, w.t, w.b));
};
const cornerPoint = (c: Corner): Vec => {
  const w = water();
  return v(c[1] === 'l' ? w.l + T * 2 : w.r - T * 2, c[0] === 't' ? w.t + T * 1.5 : w.b - T * 1.5);
};
const pickWander = (): Vec => {
  const w = water();
  return v(rand(w.l, w.r), rand(w.t, w.b));
};

// ---- the side tunnels ---------------------------------------------------------------------------------------
// Openings in the side glass at these heights (fractions of the way down the water). Sunny can swim out of one
// side and in at the other; the chasers' rails do not wrap, so they never can.
const TUNNELS = [0.15, 0.42];
const tunnelYs = (): number[] => {
  const w = water();
  return TUNNELS.map((k) => w.t + (w.b - w.t) * k);
};
const mouthHalf = (): number => T * 1.3; // half the height of a tunnel mouth
const laneHalf = (): number => T * 0.7; // how far off a tunnel's centre line Sunny may be and still pass

function nearestTunnel(y: number): number {
  let best = 0;
  for (const ty of tunnelYs()) if (Math.abs(y - ty) < Math.abs(y - best)) best = ty;
  return best;
}
const inLane = (y: number): boolean => Math.abs(y - nearestTunnel(y)) < laneHalf();

// Where Sunny should head to reach `to`: straight there, or into a tunnel when going round is clearly shorter.
function routeTo(from: Vec, to: Vec): Vec {
  let best = to;
  let bestCost = len(sub(to, from)) * 0.8;
  for (const ty of tunnelYs()) {
    for (const goLeft of [true, false]) {
      const cost = len(sub(v(goLeft ? 0 : W, ty), from)) + len(sub(to, v(goLeft ? W : 0, ty)));
      if (cost >= bestCost) continue;
      bestCost = cost;
      // Line up with the mouth first, then swim through it.
      const lined = Math.abs(from.y - ty) < laneHalf() * 0.6;
      best = lined ? v(goLeft ? -T * 3 : W + T * 3, ty) : v(goLeft ? T * 2 : W - T * 2, ty);
    }
  }
  return best;
}

// ---- the hidden rails ----------------------------------------------------------------------------------------
// Like the arcade maze, the chasers move along a grid of corridors. At each junction they take the next node
// closest to their target, never turning back, so they cannot cut corners and are easy to outswim.
let cols = 2;
let rows = 2;
let links: Set<number>[] = [];

const nodeAt = (i: number, j: number): number => j * cols + i;
// The rails keep the big chasers' noses and tails off the glass.
const railBox = () => {
  const w = water();
  return { l: w.l + T * 0.8, r: w.r - T * 0.8, t: w.t, b: w.b };
};
function nodePos(n: number): Vec {
  const w = railBox();
  const i = n % cols;
  const j = Math.floor(n / cols);
  return v(w.l + ((w.r - w.l) * i) / (cols - 1), w.t + ((w.b - w.t) * j) / (rows - 1));
}
function gridNeighbours(n: number): number[] {
  const i = n % cols;
  const j = Math.floor(n / cols);
  const out: number[] = [];
  // Order matters: ties are broken up, left, down, right, as in the arcade.
  if (j > 0) out.push(nodeAt(i, j - 1));
  if (i > 0) out.push(nodeAt(i - 1, j));
  if (j < rows - 1) out.push(nodeAt(i, j + 1));
  if (i < cols - 1) out.push(nodeAt(i + 1, j));
  return out;
}
const linksOf = (n: number): Set<number> => links[n] ?? new Set<number>();
const join = (a: number, b: number): void => {
  linksOf(a).add(b);
  linksOf(b).add(a);
};

function buildRails(): void {
  const w = railBox();
  const gap = T * 3.2;
  cols = Math.max(3, Math.round((w.r - w.l) / gap) + 1);
  rows = Math.max(3, Math.round((w.b - w.t) / gap) + 1);
  const count = cols * rows;
  links = Array.from({ length: count }, () => new Set<number>());
  // A random spanning tree, so every node is reachable...
  const seen = new Set<number>([0]);
  const stack = [0];
  while (stack.length > 0) {
    const n = stack[stack.length - 1] ?? 0;
    const fresh = gridNeighbours(n).filter((m) => !seen.has(m));
    if (fresh.length === 0) {
      stack.pop();
      continue;
    }
    const m = fresh[Math.floor(Math.random() * fresh.length)] ?? n;
    join(n, m);
    seen.add(m);
    stack.push(m);
  }
  // ...plus plenty of loops...
  for (let n = 0; n < count; n++) {
    for (const m of gridNeighbours(n)) if (m > n && Math.random() < 0.45) join(n, m);
  }
  // ...and no dead ends, because a chaser may never turn back.
  for (let n = 0; n < count; n++) {
    if (linksOf(n).size >= 2) continue;
    const spare = gridNeighbours(n).filter((m) => !linksOf(n).has(m));
    const m = spare[Math.floor(Math.random() * spare.length)];
    if (m !== undefined) join(n, m);
  }
}

function nearestNode(p: Vec): number {
  let best = 0;
  let bestD = Infinity;
  for (let n = 0; n < cols * rows; n++) {
    const d = len(sub(nodePos(n), p));
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

function placeOnRails(f: Fish): void {
  const from = nearestNode(f.pos);
  const options = [...linksOf(from)];
  f.rail = { from, to: options[Math.floor(Math.random() * options.length)] ?? from, prog: 0 };
  f.pos = nodePos(from);
}

function reverseRail(f: Fish): void {
  if (f.rail === null) return;
  const { from, to, prog } = f.rail;
  f.rail = { from: to, to: from, prog: 1 - prog };
}

function chooseNext(at: number, cameFrom: number, target: Vec, randomly: boolean): number {
  const all = gridNeighbours(at).filter((m) => linksOf(at).has(m));
  const ahead = all.filter((m) => m !== cameFrom);
  const options = ahead.length > 0 ? ahead : all;
  if (randomly) return options[Math.floor(Math.random() * options.length)] ?? cameFrom;
  let best = options[0] ?? cameFrom;
  let bestD = Infinity;
  for (const m of options) {
    const d = len(sub(nodePos(m), target));
    if (d < bestD - 0.5) {
      bestD = d;
      best = m;
    }
  }
  return best;
}

// Moves a chaser along its rails, and lets its body follow the rail point with a little lag so turns curve.
function ride(f: Fish, speed: number, dt: number): void {
  if (f.rail === null) placeOnRails(f);
  const r = f.rail;
  if (r === null) return;
  let budget = speed * dt;
  for (let guard = 0; budget > 0 && guard < 8; guard++) {
    const edge = Math.max(1, len(sub(nodePos(r.to), nodePos(r.from))));
    const left = (1 - r.prog) * edge;
    if (budget < left) {
      r.prog += budget / edge;
      budget = 0;
    } else {
      budget -= left;
      const next = chooseNext(r.to, r.from, f.target, f.frightened > 0 && f.homeward <= 0);
      r.from = r.to;
      r.to = next;
      r.prog = 0;
    }
  }
  const a = nodePos(r.from);
  const point = add(a, mul(sub(nodePos(r.to), a), r.prog));
  const moved = mul(sub(point, f.pos), 1 - Math.exp(-dt * 7));
  if (dt > 0 && len(moved) > 0.01) f.vel = mul(moved, 1 / dt);
  f.pos = add(f.pos, moved);
}

// ---- the fish ------------------------------------------------------------------------------------------------
function makeFish(kind: FishKind): Fish {
  const start = v(rand(0.25, 0.75) * W, rand(0.3, 0.6) * H);
  return {
    ...kind,
    pos: start,
    vel: v(rand(-1, 1) * T, rand(-0.3, 0.3) * T),
    target: start,
    tail: rand(0, 6),
    chomp: 0,
    frightened: 0,
    homeward: 0,
    wander: start,
    bolt: 0,
    rail: null,
  };
}

layout();
const sunny = makeFish({
    name: 'Sunny',
    role: 'chomper',
    rule: 'Follows your cursor while it is in the tank, and can slip through the tunnels in the side glass, which the others cannot. Otherwise eats whatever you drop, and darts off when anyone gets too close.',
    body: '#ffd21f',
    dark: '#c99a00',
    light: '#fff2a6',
    corner: null,
    size: 1.7,
    speed: 4.4,
});
const ember = makeFish({
    name: 'Ember',
    role: 'chaser',
    rule: 'Heads straight for Sunny. Scatters to the top right.',
    body: '#ff2a1f',
    dark: '#a3120c',
    light: '#ff9d8c',
    corner: 'tr',
    size: 2.6,
    speed: 3.1,
});
const blush = makeFish({
    name: 'Blush',
    role: 'ambusher',
    rule: 'Aims four lengths ahead of Sunny, to meet it. Scatters to the top left.',
    body: '#ffb3e0',
    dark: '#d46aa8',
    light: '#ffe3f4',
    corner: 'tl',
    size: 2.6,
    speed: 2.8,
});
const frost = makeFish({
    name: 'Frost',
    role: 'flanker',
    rule: 'Takes the line from Ember to just ahead of Sunny and doubles it, to cut Sunny off. Scatters to the bottom right.',
    body: '#22e6ff',
    dark: '#0a93ad',
    light: '#b8f7ff',
    corner: 'br',
    size: 2.6,
    speed: 2.8,
});
const tango = makeFish({
    name: 'Tango',
    role: 'shy',
    rule: 'Chases Sunny, but loses its nerve within eight lengths and heads for the bottom left.',
    body: '#ffb347',
    dark: '#c9741a',
    light: '#ffe0b0',
    corner: 'bl',
    size: 2.6,
    speed: 2.8,
});
fish = [sunny, ember, blush, frost, tango];
for (const f of fish) if (f.role !== 'chomper') placeOnRails(f);

// ---- modes ---------------------------------------------------------------------------------------------------
type Mode = 'scatter' | 'chase';
const SCATTER_SECONDS = 7;
const CHASE_SECONDS = 20;
let mode: Mode = 'scatter';
let modeLeft = SCATTER_SECONDS;

function switchMode(): void {
  mode = mode === 'scatter' ? 'chase' : 'scatter';
  modeLeft = mode === 'chase' ? CHASE_SECONDS : SCATTER_SECONDS;
  // As in the arcade, a change of mode makes everyone turn round.
  for (const f of fish) if (f !== sunny && f.frightened <= 0 && f.homeward <= 0) reverseRail(f);
}

// ---- food and bubbles ----------------------------------------------------------------------------------------
// Where the viewer's pointer is over the water, or null when it is elsewhere. Sunny swims to it.
let cursor: Vec | null = null;

const food: Food[] = [];
const bubbles: Bubble[] = [];
const POWER_EVERY = 5;
let drops = 0;
let bubbleTimer = 0;
const AUTO_FEED_AFTER = 30; // seconds with no food before the tank feeds itself
let emptyFor = 0;

function sprinkle(at: Vec): void {
  const n = 3 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    food.push({
      pos: v(at.x + rand(-T, T), at.y + rand(-T * 0.4, T * 0.4)),
      vy: rand(18, 30),
      power: false,
      settled: 0,
      seed: rand(0, 9),
    });
  }
}

function drop(x: number, y: number): void {
  drops++;
  const at = v(clamp(x, T, W - T), clamp(y, surface + 4, sandTop - T * 2));
  if (drops % POWER_EVERY === 0) food.push({ pos: at, vy: rand(14, 20), power: true, settled: 0, seed: rand(0, 9) });
  else sprinkle(at);
  updateHint();
}

// Feeds the tank when it has had no food for a while. Not counted towards the glowing pellet.
function autoFeed(dt: number): void {
  if (food.length > 0) {
    emptyFor = 0;
    return;
  }
  emptyFor += dt;
  if (emptyFor < AUTO_FEED_AFTER) return;
  emptyFor = 0;
  sprinkle(v(rand(0.15, 0.85) * W, surface + T * 0.5));
}

// Keeps the items for which keep() is true, in place.
function prune<I>(list: I[], keep: (item: I) => boolean): void {
  let j = 0;
  for (const item of list) if (keep(item)) list[j++] = item;
  list.length = j;
}

function puff(at: Vec, n: number): void {
  for (let i = 0; i < n; i++) {
    bubbles.push({ pos: v(at.x + rand(-4, 4), at.y + rand(-4, 4)), r: rand(1.5, 3.5), vy: rand(30, 60), seed: rand(0, 9) });
  }
}

// ---- steering ------------------------------------------------------------------------------------------------
const heading = (f: Fish): Vec => norm(f.vel);

function nearest<I extends { pos: Vec }>(from: Vec, list: I[]): I | null {
  let best: I | null = null;
  let bestD = Infinity;
  for (const item of list) {
    const d = len(sub(item.pos, from));
    if (d < bestD) {
      bestD = d;
      best = item;
    }
  }
  return best;
}

function scatterTarget(f: Fish): Vec {
  // A point just past the fish's corner: it can never get there, so it loops round the nearby corridors.
  const w = water();
  const c = f.corner ?? 'tl';
  return v(c[1] === 'l' ? w.l - T : w.r + T, c[0] === 't' ? w.t - T : w.b + T);
}

function chaseTarget(f: Fish): Vec {
  const ahead = heading(sunny);
  switch (f.role) {
    case 'chaser':
      return sunny.pos;
    case 'ambusher':
      return add(sunny.pos, mul(ahead, 4 * T));
    case 'flanker': {
      const pivot = add(sunny.pos, mul(ahead, 2 * T));
      return add(ember.pos, mul(sub(pivot, ember.pos), 2));
    }
    case 'shy':
      return len(sub(sunny.pos, f.pos)) > 8 * T ? sunny.pos : scatterTarget(f);
    default:
      return f.pos;
  }
}

// Sets the fish's target and returns how fast it wants to swim, in T per second.
function think(f: Fish, dt: number): number {
  if (f === sunny) {
    f.bolt -= dt;
    if (cursor !== null) {
      f.bolt = 0;
      f.target = keepIn(cursor);
      return f.speed * clamp(len(sub(f.target, f.pos)) / (T * 2), 0, 1);
    }
    const others = fish.filter((o) => o !== sunny && o.frightened <= 0 && o.homeward <= 0);
    const threat = nearest(sunny.pos, others);
    if (threat !== null && len(sub(threat.pos, sunny.pos)) < T * 3 && f.bolt < -1) {
      f.wander = keepIn(add(sunny.pos, mul(norm(sub(sunny.pos, threat.pos)), T * 9)));
      f.bolt = 1.2;
    }
    const prey = nearest(sunny.pos, fish.filter((o) => o.frightened > 0 && o.homeward <= 0));
    const meal = nearest(add(sunny.pos, mul(heading(sunny), T * 2)), food);
    if (f.bolt > 0) {
      f.target = f.wander;
      return f.speed * 1.6;
    }
    if (prey !== null) {
      f.target = prey.pos;
      return f.speed * 1.15;
    }
    if (meal !== null) {
      f.target = meal.pos;
      return f.speed;
    }
    if (len(sub(f.wander, f.pos)) < T * 1.5) f.wander = pickWander();
    f.target = f.wander;
    return f.speed * 0.8;
  }

  if (f.homeward > 0) {
    f.homeward -= dt;
    f.target = cornerPoint(f.corner ?? 'tl');
    return f.speed * 1.5;
  }
  if (f.frightened > 0) {
    f.frightened -= dt; // turns at random at each junction; see ride()
    f.target = f.pos;
    return f.speed * 0.6;
  }
  f.target = mode === 'chase' ? chaseTarget(f) : scatterTarget(f);
  return f.speed;
}

function frighten(): void {
  for (const o of fish) {
    if (o === sunny) continue;
    o.frightened = 7;
    o.homeward = 0;
    reverseRail(o);
  }
}

function step(f: Fish, dt: number): void {
  const maxSpeed = think(f, dt) * T;
  if (f !== sunny) {
    ride(f, maxSpeed, dt);
    f.tail += dt * (3 + (len(f.vel) / T) * 2.2);
    if (Math.random() < dt * 0.08) puff(add(f.pos, mul(heading(f), f.size * T * 0.5)), 1);
    return;
  }
  const to = sub(routeTo(f.pos, f.target), f.pos);
  let force = sub(mul(norm(to), maxSpeed), f.vel);

  // Keep a body length from the others, and off the glass.
  for (const o of fish) {
    if (o === f) continue;
    const away = sub(f.pos, o.pos);
    const d = len(away);
    const room = (f.size + o.size) * T * 0.55;
    if (d < room) force = add(force, mul(norm(away), ((room - d) / room) * maxSpeed * 3));
  }
  const w = water();
  const edge = T * 1.5;
  if (!inLane(f.pos.y)) {
    if (f.pos.x < w.l + edge) force.x += ((w.l + edge - f.pos.x) / edge) * maxSpeed * 2;
    if (f.pos.x > w.r - edge) force.x -= ((f.pos.x - (w.r - edge)) / edge) * maxSpeed * 2;
  }
  if (f.pos.y < w.t + edge) force.y += ((w.t + edge - f.pos.y) / edge) * maxSpeed * 2;
  if (f.pos.y > w.b - edge) force.y -= ((f.pos.y - (w.b - edge)) / edge) * maxSpeed * 2;

  f.vel = limit(add(f.vel, mul(limit(force, T * 9), dt * 2.2)), maxSpeed);
  f.vel.y *= 1 - dt * 0.6; // fish swim mostly level
  f.pos = add(f.pos, mul(f.vel, dt));
  f.pos = v(f.pos.x, clamp(f.pos.y, surface + T * 0.6, sandTop - T * 0.4));
  const inside = f.pos.x >= T * 0.6 && f.pos.x <= W - T * 0.6;
  if (!inside && inLane(f.pos.y)) {
    // In a tunnel: keep to the lane, and come out of the other side.
    const ty = nearestTunnel(f.pos.y);
    const s = f.size * T;
    f.pos.y = clamp(f.pos.y, ty - laneHalf(), ty + laneHalf());
    if (f.pos.x < -s * 0.6) f.pos.x = W + s * 0.5;
    else if (f.pos.x > W + s * 0.6) f.pos.x = -s * 0.5;
  } else if (!inside) {
    f.pos.x = clamp(f.pos.x, T * 0.6, W - T * 0.6);
  }
  f.tail += dt * (3 + (len(f.vel) / T) * 2.2);

  f.chomp = Math.max(0, f.chomp - dt * 3);
  const mouth = add(f.pos, mul(heading(f), f.size * T * 0.45));
  prune(food, (fd) => {
    if (len(sub(fd.pos, mouth)) >= f.size * T * 0.45) return true;
    if (fd.power) frighten();
    f.chomp = 1;
    return false;
  });
  for (const o of fish) {
    if (o.frightened > 0 && o.homeward <= 0 && len(sub(o.pos, mouth)) < (f.size + o.size) * T * 0.4) {
      o.frightened = 0;
      o.homeward = 4;
      f.chomp = 1;
      puff(o.pos, 8);
    }
  }
}

// ---- drawing -------------------------------------------------------------------------------------------------
const surfaceY = (x: number): number => surface + Math.sin(x * 0.03 + now * 2) * 2 + Math.sin(x * 0.011 - now) * 2;

function drawWater(): void {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0f6b8c');
  g.addColorStop(0.45, '#0a4c6e');
  g.addColorStop(1, '#06263d');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Light falling through the surface.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    const x = ((i + 0.5) / 6) * W + Math.sin(now * 0.25 + i * 1.3) * W * 0.05;
    const spread = W * 0.04 + Math.sin(now * 0.4 + i) * W * 0.015;
    const rg = ctx.createLinearGradient(0, surface, 0, sandTop);
    rg.addColorStop(0, 'rgba(180,240,255,0.07)');
    rg.addColorStop(1, 'rgba(180,240,255,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.moveTo(x - spread * 0.4, surface);
    ctx.lineTo(x + spread * 0.4, surface);
    ctx.lineTo(x + spread * 2.2 + W * 0.05, sandTop);
    ctx.lineTo(x - spread * 0.8 + W * 0.05, sandTop);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Air above the water, and the rippling surface.
  ctx.fillStyle = '#0c1a24';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(W, 0);
  for (let x = W; x >= -12; x -= 12) ctx.lineTo(x, surfaceY(x));
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(200,245,255,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= W + 12; x += 12) {
    if (x === 0) ctx.moveTo(x, surfaceY(x));
    else ctx.lineTo(x, surfaceY(x));
  }
  ctx.stroke();
}

function drawTunnels(): void {
  const h = mouthHalf();
  for (const ty of tunnelYs()) {
    for (const left of [true, false]) {
      const x = left ? 0 : W;
      const g = ctx.createRadialGradient(x, ty, 0, x, ty, h * 1.5);
      g.addColorStop(0, 'rgba(2,10,18,0.95)');
      g.addColorStop(0.55, 'rgba(2,10,18,0.75)');
      g.addColorStop(1, 'rgba(2,10,18,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, ty, h * 1.5, h * 1.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,220,255,0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(x, ty, h * 0.8, h, 0, left ? -Math.PI / 2 : Math.PI / 2, left ? Math.PI / 2 : Math.PI * 1.5);
      ctx.stroke();
    }
  }
}

function drawWeeds(back: boolean): void {
  ctx.lineCap = 'round';
  weeds.forEach((wd, i) => {
    if (i % 2 === (back ? 1 : 0)) return;
    let x = wd.x;
    let y = sandTop + 6;
    for (let s = 0; s < wd.segs; s++) {
      const k = (s + 1) / wd.segs;
      const sway = (Math.sin(now * 0.9 + wd.phase + s * 0.45) * 0.35 + Math.sin(now * 0.37 + wd.phase) * 0.2) * T * k * 3;
      const nx = wd.x + sway;
      const ny = sandTop + 6 - wd.h * k;
      ctx.strokeStyle = `hsl(${wd.hue} ${back ? 40 : 55}% ${back ? 20 + k * 10 : 27 + k * 14}%)`;
      ctx.lineWidth = wd.width * (1 - k * 0.55);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(nx, ny);
      ctx.stroke();
      x = nx;
      y = ny;
    }
  });
}

function drawSand(): void {
  const g = ctx.createLinearGradient(0, sandTop - 10, 0, H);
  g.addColorStop(0, '#c9a86a');
  g.addColorStop(1, '#7d6236');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W + 20; x += 20) ctx.lineTo(x, sandTop + Math.sin(x * 0.012) * 6 + Math.sin(x * 0.041) * 2);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  for (const r of rocks) {
    const rg = ctx.createRadialGradient(r.x - r.w * 0.2, sandTop - r.h * 0.4, 2, r.x, sandTop, r.w);
    rg.addColorStop(0, `hsl(200 8% ${48 + r.shade * 12}%)`);
    rg.addColorStop(1, `hsl(205 12% ${18 + r.shade * 8}%)`);
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.ellipse(r.x, sandTop + r.h * 0.25, r.w * 0.5, r.h, 0, Math.PI, 0);
    ctx.fill();
  }
}

function drawFood(): void {
  for (const f of food) {
    if (f.power) {
      const pulse = 0.75 + Math.sin(now * 6 + f.seed) * 0.25;
      const g = ctx.createRadialGradient(f.pos.x, f.pos.y, 0, f.pos.x, f.pos.y, T * 0.9);
      g.addColorStop(0, `rgba(255,240,200,${0.9 * pulse})`);
      g.addColorStop(0.3, `rgba(255,220,150,${0.35 * pulse})`);
      g.addColorStop(1, 'rgba(255,220,150,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(f.pos.x, f.pos.y, T * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff4dc';
      ctx.beginPath();
      ctx.arc(f.pos.x, f.pos.y, T * 0.28, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.save();
      ctx.translate(f.pos.x, f.pos.y);
      ctx.rotate(f.seed + now * 0.6);
      ctx.fillStyle = '#e8b04a';
      ctx.fillRect(-T * 0.12, -T * 0.08, T * 0.24, T * 0.16);
      ctx.restore();
    }
  }
}

function drawBubbles(): void {
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(220,250,255,0.6)';
  ctx.fillStyle = 'rgba(220,250,255,0.12)';
  for (const b of bubbles) {
    ctx.beginPath();
    ctx.arc(b.pos.x, b.pos.y, b.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function palette(f: Fish): { body: string; dark: string; light: string } {
  if (f.homeward > 0) return { body: 'rgba(255,255,255,0.16)', dark: 'rgba(255,255,255,0.1)', light: 'rgba(255,255,255,0.22)' };
  if (f.frightened > 0) {
    const flash = f.frightened < 2 && Math.floor(f.frightened * 4) % 2 === 0;
    return flash ? { body: '#f4f4ff', dark: '#c8c8e8', light: '#ffffff' } : { body: '#2a3be0', dark: '#16208f', light: '#6f7cff' };
  }
  return f;
}

function drawFish(f: Fish): void {
  const s = f.size * T;
  const dir = heading(f);
  const c = palette(f);
  const flip = dir.x < 0;
  ctx.save();
  ctx.translate(f.pos.x, f.pos.y);
  ctx.scale(flip ? -1 : 1, 1);
  ctx.rotate(clamp(Math.atan2(dir.y, Math.abs(dir.x)), -0.6, 0.6)); // tilt a little, never belly-up

  const wag = Math.sin(f.tail) * 0.35;

  // Tail.
  ctx.save();
  ctx.translate(-s * 0.4, 0);
  ctx.rotate(wag);
  ctx.fillStyle = c.dark;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-s * 0.2, -s * 0.05, -s * 0.34, -s * 0.26);
  ctx.quadraticCurveTo(-s * 0.25, 0, -s * 0.34, s * 0.26);
  ctx.quadraticCurveTo(-s * 0.2, s * 0.05, 0, 0);
  ctx.fill();
  ctx.restore();

  // Dorsal fin.
  ctx.fillStyle = c.dark;
  ctx.beginPath();
  ctx.moveTo(-s * 0.18, -s * 0.24);
  ctx.quadraticCurveTo(-s * 0.05, -s * 0.48 - wag * s * 0.05, s * 0.14, -s * 0.26);
  ctx.closePath();
  ctx.fill();

  // Belly fin. The four followers wear a scalloped hem, like a ghost's skirt.
  ctx.beginPath();
  if (f === sunny) {
    ctx.moveTo(-s * 0.15, s * 0.22);
    ctx.quadraticCurveTo(-s * 0.08, s * 0.38, s * 0.06, s * 0.24);
  } else {
    const x0 = -s * 0.26;
    const x1 = s * 0.12;
    const ripple = Math.sin(f.tail * 1.3) * s * 0.02;
    ctx.moveTo(x0, s * 0.18);
    ctx.lineTo(x0, s * 0.36 + ripple);
    const n = 4;
    for (let i = 0; i < n; i++) {
      const a = x0 + ((x1 - x0) * i) / n;
      const b = x0 + ((x1 - x0) * (i + 1)) / n;
      ctx.quadraticCurveTo((a + b) / 2, s * 0.26 + ripple, b, s * 0.36 + ripple);
    }
    ctx.lineTo(x1, s * 0.2);
  }
  ctx.closePath();
  ctx.fill();

  // Body.
  const g = ctx.createLinearGradient(0, -s * 0.3, 0, s * 0.3);
  g.addColorStop(0, c.dark);
  g.addColorStop(0.35, c.body);
  g.addColorStop(1, c.light);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(s * 0.5, 0);
  ctx.bezierCurveTo(s * 0.32, -s * 0.34, -s * 0.3, -s * 0.32, -s * 0.44, 0);
  ctx.bezierCurveTo(-s * 0.3, s * 0.3, s * 0.32, s * 0.32, s * 0.5, 0);
  ctx.fill();

  // Gill line.
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = Math.max(1, s * 0.025);
  ctx.beginPath();
  ctx.arc(s * 0.12, 0, s * 0.2, -0.9, 0.9);
  ctx.stroke();

  // Pectoral fin, paddling.
  ctx.fillStyle = c.dark;
  ctx.beginPath();
  ctx.ellipse(s * 0.06, s * 0.1, s * 0.12, s * 0.05, 0.6 + Math.sin(f.tail * 1.7) * 0.4, 0, Math.PI * 2);
  ctx.fill();

  if (f === sunny) {
    // A wedge of a mouth that opens wide when it eats.
    const open = 0.1 + f.chomp * 0.5 + Math.abs(Math.sin(now * 5)) * 0.08;
    ctx.fillStyle = '#1a1200';
    ctx.beginPath();
    ctx.moveTo(s * 0.3, s * 0.03);
    ctx.lineTo(s * 0.56, s * 0.03 - s * open * 0.5);
    ctx.lineTo(s * 0.56, s * 0.03 + s * open * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(s * 0.24, -s * 0.11, s * 0.055, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(s * 0.255, -s * 0.125, s * 0.018, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Big white eyes with blue pupils that look towards the target.
    const scared = f.frightened > 0 && f.homeward <= 0;
    const look = sub(f.target, f.pos);
    const l = norm(v(look.x * (flip ? -1 : 1), look.y));
    const eyes: [number, number][] = [
      [s * 0.25, -s * 0.1],
      [s * 0.36, -s * 0.08],
    ];
    for (const [ex, ey] of eyes) {
      if (scared) {
        ctx.fillStyle = '#ffd6c8';
        ctx.fillRect(ex - s * 0.025, ey - s * 0.025, s * 0.05, s * 0.05);
        continue;
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(ex, ey, s * 0.055, s * 0.07, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2121de';
      ctx.beginPath();
      ctx.arc(ex + l.x * s * 0.025, ey + l.y * s * 0.035, s * 0.03, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawRails(): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(160,220,255,0.16)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let n = 0; n < cols * rows; n++) {
    for (const m of linksOf(n)) {
      if (m < n) continue;
      const a = nodePos(n);
      const b = nodePos(m);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

function drawTargets(): void {
  ctx.save();
  for (const f of fish) {
    if (f === sunny) continue;
    ctx.strokeStyle = f.body;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(f.pos.x, f.pos.y);
    ctx.lineTo(f.target.x, f.target.y);
    ctx.stroke();
    ctx.setLineDash([]);
    const r = T * 0.35;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(f.target.x - r, f.target.y - r);
    ctx.lineTo(f.target.x + r, f.target.y + r);
    ctx.moveTo(f.target.x + r, f.target.y - r);
    ctx.lineTo(f.target.x - r, f.target.y + r);
    ctx.stroke();
  }
  ctx.restore();
}

function drawGlass(): void {
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,10,20,0.5)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const shine = ctx.createLinearGradient(0, 0, W * 0.25, 0);
  shine.addColorStop(0, 'rgba(255,255,255,0.06)');
  shine.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = shine;
  ctx.fillRect(0, surface, W * 0.25, sandTop - surface);
}

// ---- the panel -----------------------------------------------------------------------------------------------
const panel = document.createElement('aside');
panel.className = 'panel';
panel.innerHTML = `
  <h1>Living fishtank</h1>
  <p class="hint"></p>
  <p class="mode" aria-live="polite"></p>
  <ul class="cast">${fish
    .map((f) => `<li><span class="swatch" style="--c:${f.body};--d:${f.dark}"></span><span><b>${f.name}</b> ${f.rule}</span></li>`)
    .join('')}</ul>
  <label class="toggle"><input type="checkbox" /> Show the hidden rails, and where each fish is aiming <kbd>T</kbd></label>
  <button class="fold" type="button" aria-expanded="true">Hide</button>
`;
const hintEl = panel.querySelector<HTMLElement>('.hint')!;
const modeEl = panel.querySelector<HTMLElement>('.mode')!;
const toggle = panel.querySelector<HTMLInputElement>('input')!;
const fold = panel.querySelector<HTMLButtonElement>('.fold')!;

function updateHint(): void {
  const left = POWER_EVERY - (drops % POWER_EVERY);
  hintEl.textContent =
    left === 1
      ? 'Sunny follows your cursor. Click the water to drop food: the next drop is a glowing pellet. An empty tank is fed after 30 s.'
      : `Sunny follows your cursor. Click the water to drop food: a glowing pellet comes in ${left} drops. An empty tank is fed after 30 s.`;
}

let modeText = '';
function updateMode(): void {
  const text = fish.some((f) => f.frightened > 0)
    ? 'Sunny ate a glowing pellet, and the others are scared.'
    : mode === 'chase'
      ? `Chasing Sunny for ${Math.ceil(modeLeft)} s.`
      : `Scattering to the corners for ${Math.ceil(modeLeft)} s.`;
  if (text !== modeText) modeEl.textContent = modeText = text;
}

fold.addEventListener('click', () => {
  const folded = panel.classList.toggle('folded');
  fold.textContent = folded ? 'Who is who?' : 'Hide';
  fold.setAttribute('aria-expanded', String(!folded));
});
window.addEventListener('keydown', (e) => {
  if (e.key === 't' || e.key === 'T') toggle.checked = !toggle.checked;
});
canvas.addEventListener('pointerdown', (e) => {
  drop(e.clientX, e.clientY);
  if (e.pointerType === 'mouse') cursor = v(e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' || e.buttons > 0) cursor = v(e.clientX, e.clientY);
});
for (const type of ['pointerleave', 'pointercancel'] as const) canvas.addEventListener(type, () => (cursor = null));
canvas.addEventListener('pointerup', (e) => {
  if (e.pointerType !== 'mouse') cursor = null;
});
window.addEventListener('resize', layout);

updateHint();
app.append(canvas, panel);
if (window.innerWidth < 640) fold.click();
if (new URLSearchParams(location.search).has('targets')) toggle.checked = true;

// ---- the loop ------------------------------------------------------------------------------------------------
let last = performance.now();

function frame(t: number): void {
  const dt = Math.min(0.05, Math.max(0, (t - last) / 1000));
  last = t;
  now += dt;

  if (!fish.some((f) => f.frightened > 0)) {
    modeLeft -= dt;
    if (modeLeft <= 0) switchMode();
  }
  for (const f of fish) step(f, dt);

  prune(food, (fd) => {
    if (fd.pos.y < sandTop - 3) {
      fd.pos.y += fd.vy * dt;
      fd.pos.x += Math.sin(now * 1.5 + fd.seed) * dt * 10;
      return true;
    }
    return (fd.settled += dt) < 25;
  });

  autoFeed(dt);

  bubbleTimer -= dt;
  if (bubbleTimer <= 0) {
    bubbleTimer = rand(0.08, 0.25);
    bubbles.push({ pos: v(W * 0.88 + rand(-3, 3), sandTop - 2), r: rand(1.5, 5), vy: rand(50, 90), seed: rand(0, 9) });
  }
  prune(bubbles, (b) => {
    b.pos.y -= b.vy * dt;
    b.pos.x += Math.sin(now * 3 + b.seed) * dt * 14;
    return b.pos.y > surface;
  });

  drawWater();
  drawTunnels();
  drawWeeds(true);
  drawSand();
  drawFood();
  if (toggle.checked) drawRails();
  for (const f of fish) if (f !== sunny) drawFish(f);
  drawFish(sunny);
  drawWeeds(false);
  drawBubbles();
  if (toggle.checked) drawTargets();
  drawGlass();
  updateMode();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
