/**
 * The concrete block between lanes in front of a ramp's island (pipeline/noses.ts places them): sides sloped like
 * C5's barrier, edges knocked off, openings under it for a lift truck's forks, two small reflectors on top. Its paint, old
 * black and white over gray concrete, is one picture: both sides share its upper part, the ends its lowest part.
 */
import { BufferAttribute, BufferGeometry, CanvasTexture, MeshLambertMaterial, SRGBColorSpace } from 'three';
import { DRESSING } from '../geometry/dressing';

const SIZE = 512;
/** How much of the picture the sides take, from its top. */
const SIDE = 0.8;
const [LONG, WIDE, HIGH] = DRESSING.separator.size;
/** Half its shape across, from the foot up: how far out, how high. */
const HALF: [number, number][] = [[WIDE / 2, 0], [WIDE / 2, 0.085], [WIDE / 2 - 0.02, 0.115], [0.125, 0.33], [0.092, HIGH - 0.05], [0.062, HIGH - 0.012], [0, HIGH]];
const BEVEL = 0.028;

export function separatorModel(): { material: MeshLambertMaterial; geometry: BufferGeometry } {
  const texture = new CanvasTexture(paint());
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return { material: new MeshLambertMaterial({ map: texture, vertexColors: true }), geometry: shape() };
}

type V3 = [number, number, number];

function shape(): BufferGeometry {
  const [pos, uv, col, nor]: number[][] = [[], [], [], []];
  const quad = (q: V3[], t: [number, number][], c: V3) => {
    const [a, b, d] = [q[0], q[1], q[2]];
    const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - a[0], d[1] - a[1], d[2] - a[2]]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...q[i]); uv.push(...t[i]); col.push(...c); nor.push(n[0] / l, n[1] / l, n[2] / l); }
  };
  const white: V3 = [1, 1, 1];
  // Along it: the end, drawn in a little; the whole shape; the same at the other end.
  const cuts = [[-LONG / 2, BEVEL], [-LONG / 2 + BEVEL, 0], [LONG / 2 - BEVEL, 0], [LONG / 2, BEVEL]];
  const at = (k: number, i: number, s: number): V3 => { const [x, less] = cuts[k]; const [z, y] = HALF[i]; return [x, Math.max(0, i > 3 ? y - less * 0.8 : y), s * Math.max(0, z - less)]; };
  const tex = (k: number, i: number): [number, number] => [(cuts[k][0] + LONG / 2) / LONG, 1 - SIDE + (HALF[i][1] / HIGH) * SIDE * 0.985];
  for (const s of [1, -1]) for (let k = 0; k < 3; k++) for (let i = 0; i + 1 < HALF.length; i++) {
    const q: V3[] = [at(k, i, s), at(k + 1, i, s), at(k + 1, i + 1, s), at(k, i + 1, s)];
    const t = [tex(k, i), tex(k + 1, i), tex(k + 1, i + 1), tex(k, i + 1)];
    if (s > 0) quad(q, t, white);
    else quad([q[1], q[0], q[3], q[2]], [t[1], t[0], t[3], t[2]], white);
  }
  // The two ends: bare concrete.
  for (const [k, s] of [[0, -1], [3, 1]]) for (let i = 0; i + 1 < HALF.length; i++) {
    const q: V3[] = [at(k, i, s), at(k, i, -s), at(k, i + 1, -s), at(k, i + 1, s)];
    const t = q.map((p): [number, number] => [0.5 + (p[2] / WIDE) * 0.5, 0.01 + (p[1] / HIGH) * (1 - SIDE - 0.03)]);
    quad(q, t, white);
  }
  // Reflectors: thin amber plates across the top on a dark foot.
  const box = (x: number, y0: number, y1: number, hx: number, hz: number, c: V3) => {
    const w: [number, number][] = [[0.5, 0.1], [0.5, 0.1], [0.5, 0.1], [0.5, 0.1]];
    for (const s of [1, -1]) {
      quad([[x + s * hx, y0, s * hz], [x + s * hx, y0, -s * hz], [x + s * hx, y1, -s * hz], [x + s * hx, y1, s * hz]], w, c);
      quad([[x - s * hx, y0, s * hz], [x + s * hx, y0, s * hz], [x + s * hx, y1, s * hz], [x - s * hx, y1, s * hz]], w, c);
    }
    quad([[x - hx, y1, hz], [x + hx, y1, hz], [x + hx, y1, -hz], [x - hx, y1, -hz]], w, c);
  };
  for (const x of [-LONG * 0.31, LONG * 0.31]) {
    box(x, HIGH - 0.02, HIGH + 0.012, 0.03, 0.045, [0.12, 0.12, 0.12]);
    box(x, HIGH + 0.012, HIGH + 0.062, 0.012, 0.038, [2.2, 0.62, 0.05]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.computeBoundingSphere();
  return g;
}

function paint(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d')!;
  // The same every time.
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const side = SIZE * SIDE;
  // Paint first, on nothing, with its chips cut out; the concrete goes in under it after.
  const bands = 4;
  const step = SIZE / bands;
  const lean = step * 0.85;
  for (let k = -1; k <= bands; k++) {
    g.fillStyle = k & 1 ? '#d9d5c9' : '#34332f';
    g.beginPath();
    g.moveTo(k * step + lean, 0);
    g.lineTo((k + 1) * step + lean + 1, 0);
    for (let e = 1; e <= 12; e++) g.lineTo((k + 1) * step + lean * (1 - e / 12) + (rnd() - 0.5) * 5 + 1, (side * e) / 12);
    g.lineTo(k * step, side);
    g.closePath();
    g.fill();
  }
  g.globalCompositeOperation = 'destination-out';
  const chip = (x: number, y: number, r: number, a: number) => {
    g.globalAlpha = a;
    g.beginPath();
    const n = 7;
    for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; const q = r * (0.55 + rnd() * 0.75); g.lineTo(x + Math.cos(t) * q * 1.5, y + Math.sin(t) * q); }
    g.closePath();
    g.fill();
  };
  for (let i = 0; i < 260; i++) chip(rnd() * SIZE, rnd() * side, 0.6 + rnd() * rnd() * 2.6, 0.3 + rnd() * 0.5);
  // A few bigger bare patches, each made of many small chips.
  for (let i = 0; i < 9; i++) { const [x, y, r] = [rnd() * SIZE, side * (0.25 + rnd() * 0.6), 14 + rnd() * 26]; for (let k = 0; k < 46; k++) { const [a, d] = [rnd() * Math.PI * 2, r * rnd()]; chip(x + Math.cos(a) * d * 1.8, y + Math.sin(a) * d * 0.7, 1 + rnd() * 3.5, 0.55); } }
  // Scrapes along it, where cars brushed by.
  for (let i = 0; i < 70; i++) { g.globalAlpha = 0.25 + rnd() * 0.4; const [x, y, l] = [rnd() * SIZE, side * (0.3 + rnd() * 0.6), 20 + rnd() * 110]; g.fillRect(x, y, l, 0.8 + rnd() * 1.8); }
  // Most of it is gone at the foot, along the top edge and at the corners, where tires and forks rub.
  for (let i = 0; i < 260; i++) chip(rnd() * SIZE, side - rnd() * rnd() * 90, 2 + rnd() * 7, 0.6);
  for (let i = 0; i < 60; i++) chip(rnd() * SIZE, rnd() * 26, 2 + rnd() * 6, 0.75);
  for (let i = 0; i < 60; i++) chip(rnd() < 0.5 ? rnd() * 16 : SIZE - rnd() * 16, rnd() * side, 2 + rnd() * 8, 0.8);
  // The concrete.
  g.globalCompositeOperation = 'destination-over';
  g.globalAlpha = 1;
  for (let i = 0; i < 900; i++) { g.globalAlpha = 0.35; g.fillStyle = rnd() < 0.5 ? '#8f8b81' : '#b3aea2'; g.fillRect(rnd() * SIZE, rnd() * SIZE, 2 + rnd() * 5, 2 + rnd() * 4); }
  g.globalAlpha = 1;
  g.fillStyle = '#a19c90';
  g.fillRect(0, 0, SIZE, SIZE);
  // Over both: soft patches, runs of dirt from the top, dust at the foot, pores.
  g.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 26; i++) {
    const [x, y, r] = [rnd() * SIZE, rnd() * SIZE, 30 + rnd() * 70];
    const c = g.createRadialGradient(x, y, 0, x, y, r);
    const tone = rnd() < 0.6 ? '58,52,44' : '190,182,165';
    c.addColorStop(0, `rgba(${tone},0.2)`);
    c.addColorStop(1, `rgba(${tone},0)`);
    g.fillStyle = c;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  for (let i = 0; i < 34; i++) {
    const [x, l, w] = [rnd() * SIZE, 60 + rnd() * 260, 2 + rnd() * 8];
    const c = g.createLinearGradient(0, 0, 0, l);
    c.addColorStop(0, 'rgba(52,46,38,0.34)');
    c.addColorStop(1, 'rgba(52,46,38,0)');
    g.fillStyle = c;
    g.fillRect(x, 0, w, l);
  }
  const foot = g.createLinearGradient(0, side - 130, 0, side);
  foot.addColorStop(0, 'rgba(70,62,50,0)');
  foot.addColorStop(1, 'rgba(70,62,50,0.62)');
  g.fillStyle = foot;
  g.fillRect(0, side - 130, SIZE, 130);
  for (let i = 0; i < 420; i++) { g.fillStyle = rnd() < 0.7 ? 'rgba(40,37,32,0.4)' : 'rgba(225,220,205,0.3)'; const r = 0.6 + rnd() * 1.6; g.fillRect(rnd() * SIZE, rnd() * SIZE, r, r); }
  // Openings for the forks.
  g.fillStyle = '#1d1b18';
  for (const x of [0.24, 0.76]) g.fillRect(SIZE * x - 34, side - side * (0.075 / HIGH), 68, side * (0.075 / HIGH) + 2);
  return canvas;
}
