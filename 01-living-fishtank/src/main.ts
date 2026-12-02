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
  retarget: number; // seconds until a chaser next works out where to aim
  resting: number; // seconds left circling its corner after catching Sunny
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
  const clearOfHouse = (x: number, room: number): boolean => Math.abs(x - W / 2) > HOUSE_W * T * 0.5 + room;
  weeds = weeds.filter((wd) => clearOfHouse(wd.x, T * 0.5));
  rocks = [];
  const r = Math.max(3, Math.round(W / 260));
  for (let i = 0, tries = 0; i < r && tries < 50; tries++) {
    const rock = { x: rand(0.05, 0.95) * W, w: rand(1.5, 3.5) * T, h: rand(0.8, 1.8) * T, shade: rand(0, 1) };
    if (!clearOfHouse(rock.x, rock.w * 0.5)) continue;
    rocks.push(rock);
    i++;
  }
  rocks.sort((a, b) => b.h - a.h);
  buildHouse();
}

// ---- the rock house ------------------------------------------------------------------------------------------
// A dome of stones at the bottom centre, where Sunny comes back after being caught.
const HOUSE_W = 6; // in T
const HOUSE_H = 3.8; // in T
type Stone = { x: number; y: number; rx: number; ry: number; shade: number };
let stones: Stone[] = [];

const houseDoor = (): Vec => v(W / 2, sandTop - T * 1.1);

function buildHouse(): void {
  stones = [];
  const w = HOUSE_W * T;
  const h = HOUSE_H * T;
  const rows = 4;
  for (let row = 0; row < rows; row++) {
    const k = (row + 0.5) / rows; // 0 at the bottom, 1 at the top
    const y = sandTop + 4 - h * k * 0.92;
    const half = (w / 2) * Math.sqrt(1 - k * k) * 0.95;
    const count = Math.max(2, Math.round((half * 2) / (T * 1.15)));
    for (let i = 0; i < count; i++) {
      const x = W / 2 - half + ((i + 0.5) * half * 2) / count + (row % 2 ? T * 0.3 : 0);
      if (Math.abs(x - W / 2) > half) continue;
      stones.push({ x, y, rx: (half / count) * 1.05, ry: T * 0.5, shade: rand(0, 1) });
    }
  }
}

function drawHouse(): void {
  const w = HOUSE_W * T;
  const h = HOUSE_H * T;
  const base = sandTop + 6;
  const x = W / 2;
  // The dome behind the stones.
  ctx.fillStyle = '#3d4a52';
  ctx.beginPath();
  ctx.moveTo(x - w / 2, base);
  ctx.bezierCurveTo(x - w / 2, base - h * 1.3, x + w / 2, base - h * 1.3, x + w / 2, base);
  ctx.closePath();
  ctx.fill();
  // Stones, lit from above.
  for (const st of stones) {
    const g = ctx.createLinearGradient(0, st.y - st.ry, 0, st.y + st.ry);
    g.addColorStop(0, `hsl(200 8% ${58 + st.shade * 12}%)`);
    g.addColorStop(1, `hsl(205 12% ${28 + st.shade * 8}%)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(st.x, st.y, st.rx, st.ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,20,28,0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  // Moss on top.
  ctx.fillStyle = 'hsl(120 40% 32%)';
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.ellipse(x + i * T * 0.55, base - h + Math.abs(i) * T * 0.28, T * 0.45, T * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // The doorway.
  const dw = T * 1.1;
  const dh = T * 2.3;
  const g = ctx.createLinearGradient(0, base - dh, 0, base);
  g.addColorStop(0, '#050b12');
  g.addColorStop(1, '#0d1a24');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(x - dw, base);
  ctx.lineTo(x - dw, base - dh + dw);
  ctx.arc(x, base - dh + dw, dw, Math.PI, 0);
  ctx.lineTo(x + dw, base);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(200,220,230,0.25)';
  ctx.lineWidth = 2;
  ctx.stroke();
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
// side and in at the other. The chasers are kept off the glass, so they never can.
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

// Which tunnel, if any, makes the trip from `from` to `to` clearly shorter than going straight.
function tunnelFor(from: Vec, to: Vec): { ty: number; goLeft: boolean } | null {
  let best: { ty: number; goLeft: boolean } | null = null;
  let bestCost = len(sub(to, from)) * 0.8;
  for (const ty of tunnelYs()) {
    for (const goLeft of [true, false]) {
      const cost = len(sub(v(goLeft ? 0 : W, ty), from)) + len(sub(to, v(goLeft ? W : 0, ty)));
      if (cost >= bestCost) continue;
      bestCost = cost;
      best = { ty, goLeft };
    }
  }
  return best;
}

// Where Sunny should head to reach `to`: straight there, or into a tunnel when going round is clearly shorter.
function routeTo(from: Vec, to: Vec): Vec {
  const tunnel = tunnelFor(from, to);
  if (tunnel === null) return to;
  const { ty, goLeft } = tunnel;
  // Line up with the mouth first, then swim through it.
  const lined = Math.abs(from.y - ty) < laneHalf() * 0.6;
  return lined ? v(goLeft ? -T * 3 : W + T * 3, ty) : v(goLeft ? T * 2 : W - T * 2, ty);
}

// The whole trip as a path of points, unwrapped: a trip through a tunnel carries on past the glass, and the far
// side is shifted by the tank's width so the path is one continuous line.
function tripPath(from: Vec, to: Vec): Vec[] {
  const tunnel = tunnelFor(from, to);
  if (tunnel === null) return [from, to];
  const { ty, goLeft } = tunnel;
  const shift = goLeft ? -W : W;
  return [from, v(goLeft ? T * 2 : W - T * 2, ty), v(goLeft ? 0 : W, ty), v(to.x + shift, to.y)];
}

// Sunny coming out of a tunnel throws the chasers off: they do not rethink their aim for this long.
const LOST_TIME = 4;
let lostFor = 0;

// Chasers only rethink where to aim this often, and steer at that point in between.
const RETARGET_EVERY = 1.5;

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
    retarget: rand(0, RETARGET_EVERY), // staggered, so they do not all turn at once
    resting: 0,
  };
}

layout();
const sunny = makeFish({
    name: 'Sunny',
    role: 'chomper',
    rule: 'Follows your cursor while it is in the tank, and can slip through the tunnels in the side glass, which the others cannot. Otherwise eats whatever you drop, and darts off when anyone gets too close. If caught, it comes back out of the rock house.',
    body: '#ffd21f',
    dark: '#c99a00',
    light: '#fff2a6',
    corner: null,
    size: 1.7,
    speed: 1.76,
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
    speed: 1.08,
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
    speed: 0.96,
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
    speed: 0.96,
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
    speed: 0.96,
});
fish = [sunny, ember, blush, frost, tango];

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
  for (const f of fish) if (f !== sunny && f.frightened <= 0 && f.homeward <= 0) {
    f.vel = mul(f.vel, -0.8);
    f.retarget = 0; // a new mode means a new target straight away
  }
}

// ---- being caught -------------------------------------------------------------------------------------------
// When a chaser gets Sunny, everything stops while it chomps; then Sunny comes back out of the rock house and
// the chasers go and rest in their corners for a while.
const CHOMP_TIME = 1.2;
const REST_TIME = 4;
const SAFE_TIME = 3; // Sunny cannot be caught again straight away
let caught: { by: Fish; t: number; from: Vec } | null = null;
let safeFor = 0;
let fadeIn = 0;
let timesCaught = 0;

function catchable(o: Fish): boolean {
  return o !== sunny && o.frightened <= 0 && o.homeward <= 0 && o.resting <= 0;
}

function checkCaught(): void {
  if (caught !== null || safeFor > 0) return;
  for (const o of fish) {
    if (!catchable(o)) continue;
    const nose = add(o.pos, mul(heading(o), o.size * T * 0.35));
    if (len(sub(nose, sunny.pos)) < (o.size * 0.25 + sunny.size * 0.3) * T) {
      caught = { by: o, t: 0, from: sunny.pos };
      timesCaught++;
      return;
    }
  }
}

function respawn(): void {
  caught = null;
  sunny.pos = houseDoor();
  sunny.vel = v(0, -T * 2);
  sunny.bolt = 0;
  sunny.wander = pickWander();
  evade = null;
  lostFor = 0;
  safeFor = SAFE_TIME;
  fadeIn = 1;
  for (const o of fish) {
    if (o === sunny) continue;
    o.resting = REST_TIME;
    o.frightened = 0;
    o.homeward = 0;
    o.chomp = 0;
  }
}

// While a chomp is on: the catcher snaps its jaws, Sunny is drawn into its mouth, and everyone else holds still.
function holdForChomp(f: Fish, dt: number): void {
  if (caught === null) return;
  f.tail += dt * 2;
  if (f === caught.by) {
    f.chomp = 1;
  } else if (f === sunny) {
    const mouth = add(caught.by.pos, mul(heading(caught.by), caught.by.size * T * 0.45));
    const k = Math.min(1, caught.t / CHOMP_TIME);
    sunny.pos = add(caught.from, mul(sub(mouth, caught.from), Math.min(1, k * 2)));
  }
}

// ---- food and bubbles ----------------------------------------------------------------------------------------
// Where the viewer's pointer is over the water, or null when it is elsewhere. Sunny swims to it.
let cursor: Vec | null = null;
const overWater = (x: number, y: number): Vec | null => (y > surface && y < sandTop ? v(x, y) : null);

const food: Food[] = [];
const bubbles: Bubble[] = [];
const POWER_EVERY = 5;
let drops = 0;
let bubbleTimer = 0;
const AUTO_FEED_AFTER = 30; // seconds with no food Sunny can reach before the tank feeds itself
const SETTLED_LIFE = 60; // seconds food lasts once it has come to rest
const KEEP_AWAY = 6; // lengths Sunny keeps from the chasers when it has nothing better to do

// Whether Sunny's mouth can get to this food: Sunny is kept to the open water, and can stretch a little beyond.
function canReach(fd: Food): boolean {
  const w = water();
  const stretch = sunny.size * T * 0.35;
  return fd.pos.x > w.l - stretch && fd.pos.x < w.r + stretch && fd.pos.y > w.t - stretch && fd.pos.y < w.b + stretch;
}
let emptyFor = 0;

function sprinkle(at: Vec): void {
  const n = 3 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    food.push({
      pos: v(at.x + rand(-T, T), at.y + rand(-T * 0.4, T * 0.4)),
      vy: rand(9, 15),
      power: false,
      settled: 0,
      seed: rand(0, 9),
    });
  }
}

function drop(x: number, y: number): void {
  drops++;
  const at = v(clamp(x, T, W - T), clamp(y, surface + 4, sandTop - T * 2));
  if (drops % POWER_EVERY === 0) food.push({ pos: at, vy: rand(7, 10), power: true, settled: 0, seed: rand(0, 9) });
  else sprinkle(at);
  updateHint();
}

// Feeds the tank when it has had no food for a while. Not counted towards the glowing pellet.
function autoFeed(dt: number): void {
  if (food.some(canReach)) {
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
  // Loop round the corner instead of parking on it.
  const c = cornerPoint(f.corner ?? 'tl');
  const a = now * 0.9 + fish.indexOf(f) * 1.7;
  return add(c, v(Math.cos(a) * T * 1.6, Math.sin(a) * T * 1.1));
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

// ---- Sunny's escape planning --------------------------------------------------------------------------------
// Sunny looks LOOKAHEAD seconds ahead, assuming each chaser keeps its current course and speed, and judges a route by
// how close any chaser comes to it at any moment along the way, not just by where the chasers end up.
const LOOKAHEAD = 2;
const PLAN_STEP = 0.1; // seconds between the moments checked along a route
const SAFE_CLEARANCE = 3; // lengths: a route that brings a chaser closer than this is not safe
const ahead = (o: Fish, t = LOOKAHEAD): Vec => keepIn(add(o.pos, mul(o.vel, t)));
const wrapX = (p: Vec): Vec => v(p.x < 0 ? p.x + W : p.x > W ? p.x - W : p.x, p.y);

// The closest any chaser comes to Sunny over the next LOOKAHEAD seconds if Sunny swims for `dest` at `speed` (px/s),
// through a tunnel if that is its route, and each chaser keeps its course. Measured to the chaser's body.
function clearance(dest: Vec, speed: number, threats: Fish[]): number {
  if (threats.length === 0) return Infinity;
  const path = tripPath(sunny.pos, dest);
  // Where Sunny will be after swimming `d` along the path.
  const along = (d: number): Vec => {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1] as Vec;
      const b = path[i] as Vec;
      const seg = len(sub(b, a));
      if (d <= seg || i === path.length - 1) return add(a, mul(norm(sub(b, a)), Math.min(d, seg)));
      d -= seg;
    }
    return sunny.pos;
  };
  // While Sunny is inside a tunnel the chasers cannot get at it.
  const hidden = (p: Vec): boolean => p.x < 0 || p.x > W;
  let least = Infinity;
  for (let t = PLAN_STEP; t <= LOOKAHEAD + 1e-6; t += PLAN_STEP) {
    const raw = along(speed * t);
    if (hidden(raw)) continue;
    const me = wrapX(raw);
    for (const o of threats) least = Math.min(least, len(sub(ahead(o, t), me)) - o.size * T * 0.5);
  }
  return least;
}

// The safest way out: of 16 directions, a few random spots and the current plan, the one whose route stays furthest
// from every chaser the whole way. Beyond a comfortable margin shorter trips win, and the current plan gets a small
// bonus so Sunny does not dither between equally good choices.
function bestEscape(threats: Fish[], speed: number, current?: Vec): { spot: Vec; clear: number } {
  const options: Vec[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    options.push(keepIn(add(sunny.pos, v(Math.cos(a) * T * 7, Math.sin(a) * T * 7))));
  }
  for (let i = 0; i < 6; i++) options.push(pickWander());
  // Out through either pair of tunnels, to just inside the far side.
  for (const ty of tunnelYs()) options.push(v(T * 4, ty), v(W - T * 4, ty));
  const score = (clear: number, spot: Vec): number => Math.min(clear, 10 * T) - len(sub(spot, sunny.pos)) * 0.05;
  let best = current ?? pickWander();
  let bestClear = clearance(best, speed, threats);
  let bestScore = score(bestClear, best) + (current ? T * 0.5 : 0);
  for (const spot of options) {
    const clear = clearance(spot, speed, threats);
    const sc = score(clear, spot);
    if (sc > bestScore) {
      best = spot;
      bestClear = clear;
      bestScore = sc;
    }
  }
  return { spot: best, clear: bestClear };
}

const escapeFrom = (threats: Fish[], speed: number, current?: Vec): Vec => bestEscape(threats, speed, current).spot;

// A spot to drift to whose route is clear and which no chaser is heading for; otherwise the safest way out.
function calmSpot(threats: Fish[], speed: number): Vec {
  for (let i = 0; i < 8; i++) {
    const spot = pickWander();
    const headedFor = threats.some((o) => len(sub(ahead(o), spot)) < KEEP_AWAY * T);
    if (!headedFor && clearance(spot, speed, threats) >= SAFE_CLEARANCE * T) return spot;
  }
  return escapeFrom(threats, speed);
}

// Sunny rethinks its route this often: far more often than the chasers rethink their aim.
const REPLAN_EVERY = 0.25;
let replanIn = 0;
// A detour Sunny is taking because its intended route would have run into a chaser, or null.
let evade: Vec | null = null;

// Sets the fish's target and returns how fast it wants to swim, in T per second.
function think(f: Fish, dt: number): number {
  if (f === sunny) {
    f.bolt -= dt;
    if (cursor !== null) {
      // The viewer is steering: go where they say, even into trouble.
      f.bolt = 0;
      evade = null;
      f.target = keepIn(cursor);
      return f.speed * clamp(len(sub(f.target, f.pos)) / (T * 2), 0, 1);
    }
    const others = fish.filter((o) => o !== sunny && o.frightened <= 0 && o.homeward <= 0);
    replanIn -= dt;
    const replan = replanIn <= 0;
    if (replan) replanIn = REPLAN_EVERY;
    const threat = nearest(sunny.pos, others);
    if (threat !== null && len(sub(threat.pos, sunny.pos)) < T * 3 && f.bolt < -1) {
      f.wander = escapeFrom(others, f.speed * 1.6 * T);
      f.bolt = 1.2;
    }
    const prey = nearest(sunny.pos, fish.filter((o) => o.frightened > 0 && o.homeward <= 0));
    const meal = nearest(add(sunny.pos, mul(heading(sunny), T * 2)), food.filter(canReach));

    // What Sunny would like to do...
    let goal: Vec;
    let speed: number;
    if (f.bolt > 0) {
      if (replan) f.wander = escapeFrom(others, f.speed * 1.6 * T, f.wander);
      goal = f.wander;
      speed = f.speed * 1.6;
    } else if (prey !== null) {
      goal = prey.pos;
      speed = f.speed * 1.15;
    } else if (meal !== null) {
      goal = meal.pos;
      speed = f.speed;
    } else {
      // Nothing to eat: drift about, keeping clear of the chasers.
      const tooClose = (p: Vec): boolean => others.some((o) => len(sub(o.pos, p)) < KEEP_AWAY * T);
      const spoiled = (p: Vec): boolean => others.some((o) => len(sub(ahead(o), p)) < KEEP_AWAY * T);
      if (tooClose(f.pos)) {
        if (replan) f.wander = escapeFrom(others, f.speed * T, f.wander);
        speed = f.speed;
      } else {
        if (len(sub(f.wander, f.pos)) < T * 1.5 || (replan && spoiled(f.wander))) f.wander = calmSpot(others, f.speed * T);
        speed = f.speed * 0.8;
      }
      goal = f.wander;
    }

    // ...unless that route runs into a chaser and there is a clearly safer way to go.
    if (replan) {
      const previous = evade;
      evade = null;
      const risk = clearance(goal, speed * T, others);
      if (risk < SAFE_CLEARANCE * T) {
        const out = bestEscape(others, Math.max(speed, f.speed) * T, previous ?? undefined);
        if (out.clear > risk + T) evade = out.spot;
      }
    }
    if (evade !== null) {
      f.target = evade;
      return Math.max(speed, f.speed);
    }
    f.target = goal;
    return speed;
  }

  if (f.resting > 0) {
    f.resting -= dt;
    f.retarget = 0; // aim afresh when the rest is over
    f.target = keepIn(scatterTarget(f));
    return f.speed * 1.3;
  }
  if (f.homeward > 0) {
    f.homeward -= dt;
    f.retarget = 0; // aim afresh once home
    f.target = cornerPoint(f.corner ?? 'tl');
    return f.speed * 1.5;
  }
  if (f.frightened > 0) {
    f.frightened -= dt;
    f.retarget = 0; // aim afresh once over the fright
    if (len(sub(f.wander, f.pos)) < T * 1.5 || Math.random() < dt * 0.4) f.wander = pickWander();
    f.target = f.wander;
    return f.speed * 0.6;
  }
  f.retarget -= dt;
  if (f.retarget <= 0 && lostFor <= 0) {
    f.retarget = RETARGET_EVERY;
    f.target = keepIn(mode === 'chase' ? chaseTarget(f) : scatterTarget(f));
  }
  return f.speed;
}

function frighten(): void {
  for (const o of fish) {
    if (o === sunny) continue;
    o.frightened = 7;
    o.homeward = 0;
    o.vel = mul(o.vel, -1);
    o.wander = pickWander();
  }
}

function step(f: Fish, dt: number): void {
  if (caught !== null) {
    holdForChomp(f, dt);
    return;
  }
  const maxSpeed = think(f, dt) * T;
  const free = f === sunny; // only Sunny may use the tunnels
  const to = sub(free ? routeTo(f.pos, f.target) : f.target, f.pos);
  const arrive = free ? 1 : clamp(len(to) / (T * 2), 0.35, 1);
  let force = sub(mul(norm(to), maxSpeed * arrive), f.vel);

  // Keep a body length from the others, and off the glass. Sunny and the chasers do not shy away from each other:
  // a chaser has to be able to reach Sunny, and Sunny dodges by darting instead.
  for (const o of fish) {
    if (o === f || (f === sunny) !== (o === sunny)) continue;
    const away = sub(f.pos, o.pos);
    const d = len(away);
    const room = (f.size + o.size) * T * 0.55;
    if (d < room) force = add(force, mul(norm(away), ((room - d) / room) * maxSpeed * 3));
  }
  const w = water();
  const edge = Math.max(T * 1.5, f.size * T * 0.6);
  if (!(free && inLane(f.pos.y))) {
    if (f.pos.x < w.l + edge) force.x += ((w.l + edge - f.pos.x) / edge) * maxSpeed * 2;
    if (f.pos.x > w.r - edge) force.x -= ((f.pos.x - (w.r - edge)) / edge) * maxSpeed * 2;
  }
  if (f.pos.y < w.t + edge) force.y += ((w.t + edge - f.pos.y) / edge) * maxSpeed * 2;
  if (f.pos.y > w.b - edge) force.y -= ((f.pos.y - (w.b - edge)) / edge) * maxSpeed * 2;

  f.vel = limit(add(f.vel, mul(limit(force, T * 9), dt * 2.2)), maxSpeed);
  f.vel.y *= 1 - dt * 0.6; // fish swim mostly level
  f.pos = add(f.pos, mul(f.vel, dt));
  f.pos = v(f.pos.x, clamp(f.pos.y, surface + T * 0.6, sandTop - T * 0.4));
  const margin = Math.max(T * 0.6, f.size * T * 0.5);
  const inside = f.pos.x >= margin && f.pos.x <= W - margin;
  if (!inside && free && inLane(f.pos.y)) {
    // In a tunnel: keep to the lane, and come out of the other side.
    const ty = nearestTunnel(f.pos.y);
    const s = f.size * T;
    f.pos.y = clamp(f.pos.y, ty - laneHalf(), ty + laneHalf());
    if (f.pos.x < -s * 0.6) {
      f.pos.x = W + s * 0.5;
      lostFor = LOST_TIME;
    } else if (f.pos.x > W + s * 0.6) {
      f.pos.x = -s * 0.5;
      lostFor = LOST_TIME;
    }
  } else if (!inside) {
    f.pos.x = clamp(f.pos.x, margin, W - margin);
  }
  f.tail += dt * (3 + (len(f.vel) / T) * 2.2);
  if (!free) {
    f.chomp = Math.max(0, f.chomp - dt * 2);
    if (Math.random() < dt * 0.08) puff(add(f.pos, mul(heading(f), f.size * T * 0.5)), 1);
    return;
  }

  f.chomp = Math.max(0, f.chomp - dt * 3);
  checkCaught();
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
    ctx.globalAlpha = clamp((SETTLED_LIFE - f.settled) / 5, 0, 1); // fade out at the end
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
  ctx.globalAlpha = 1;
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

function drawFish(f: Fish, scale = 1, alpha = 1): void {
  const s = f.size * T * scale;
  const dir = heading(f);
  const c = palette(f);
  const flip = dir.x < 0;
  ctx.save();
  ctx.globalAlpha = alpha;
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
    if (f.chomp > 0) {
      // Jaws snapping shut on Sunny.
      const open = f.chomp * (0.08 + Math.abs(Math.sin(now * 16)) * 0.4);
      ctx.fillStyle = '#1a0a10';
      ctx.beginPath();
      ctx.moveTo(s * 0.28, s * 0.06);
      ctx.lineTo(s * 0.54, s * 0.06 - s * open * 0.5);
      ctx.lineTo(s * 0.54, s * 0.06 + s * open * 0.5);
      ctx.closePath();
      ctx.fill();
    }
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

function drawSunny(): void {
  if (caught !== null) {
    // Shrinking into the catcher's mouth.
    const k = Math.min(1, caught.t / CHOMP_TIME);
    drawFish(sunny, 1 - k * 0.85, 1 - k);
    return;
  }
  // Fading in at the rock house door, then blinking while it cannot be caught.
  const blink = safeFor > 0 ? 0.55 + 0.45 * Math.abs(Math.sin(now * 8)) : 1;
  drawFish(sunny, 1, blink * (1 - fadeIn));
}

function drawTargets(): void {
  ctx.save();
  ctx.strokeStyle = sunny.body;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([2, 5]);
  ctx.beginPath();
  ctx.moveTo(sunny.pos.x, sunny.pos.y);
  const way = routeTo(sunny.pos, sunny.target);
  ctx.lineTo(way.x, way.y);
  ctx.stroke();
  ctx.setLineDash([]);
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
    // Where Sunny expects this chaser to be in LOOKAHEAD seconds.
    const p = ahead(f);
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, T * 0.6, 0, Math.PI * 2);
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
  <label class="toggle"><input type="checkbox" /> Show where each fish is aiming <kbd>T</kbd></label>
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
  const resting = Math.max(0, ...fish.map((f) => f.resting));
  const tally = timesCaught === 1 ? 'once' : `${timesCaught} times`;
  const text = caught !== null
    ? `Chomp! ${caught.by.name} caught Sunny.`
    : resting > 0
      ? `Sunny is back at the rock house (caught ${tally}). The others rest in their corners for ${Math.ceil(resting)} s.`
      : lostFor > 0
      ? `Sunny slipped through a pipe: the others have lost track of it for ${Math.ceil(lostFor)} s.`
      : fish.some((f) => f.frightened > 0)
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
  if (e.pointerType === 'mouse') cursor = overWater(e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' || e.buttons > 0) cursor = overWater(e.clientX, e.clientY);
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

  if (caught !== null) {
    caught.t += dt;
    if (Math.random() < dt * 20) puff(sunny.pos, 1);
    if (caught.t >= CHOMP_TIME) respawn();
  }
  safeFor = Math.max(0, safeFor - dt);
  lostFor = Math.max(0, lostFor - dt);
  fadeIn = Math.max(0, fadeIn - dt * 1.5);

  if (caught === null && !fish.some((f) => f.frightened > 0 || f.resting > 0)) {
    modeLeft -= dt;
    if (modeLeft <= 0) switchMode();
  }
  for (const f of fish) step(f, dt);

  prune(food, (fd) => {
    if (fd.pos.y < sandTop - 3) {
      fd.pos.y += fd.vy * dt;
      fd.pos.x += Math.sin(now * 1.5 + fd.seed) * dt * 6;
      return true;
    }
    return (fd.settled += dt) < SETTLED_LIFE;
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
  drawHouse();
  drawFood();
  for (const f of fish) if (f !== sunny) drawFish(f);
  drawSunny();
  drawWeeds(false);
  drawBubbles();
  if (toggle.checked) drawTargets();
  drawGlass();
  updateMode();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
