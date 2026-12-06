/**
 * The parking decks' textures, painted once on canvases at run time (no image files): the
 * atlas (geometry/parkingMesh.ts `DECK_ATLAS` says where each cell is), a rough concrete
 * floor tile and a ceiling tile (beams on the column lines, a sprinkler pipe). The signs
 * use the bundled road sign font; the atlas is painted again once it has loaded.
 */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import { DECK, seeded } from '../geometry/parkingDecks';

/** The level colours: P1 to P4 (signs and column bands). */
export const LEVEL_COLORS = ['#1d4f91', '#0b6b3a', '#c46a12', '#7a2a8c'];
const FONT = "'Overpass Variable', 'Helvetica Neue', Arial, sans-serif";
const YELLOW = '#f2c230';
const BLACK = '#1f2226';

type G = CanvasRenderingContext2D;

function grain(g: G, x: number, y: number, w: number, h: number, n: number, dark: boolean, rand: () => number) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = dark ? `rgba(40,44,50,${0.05 + rand() * 0.08})` : `rgba(255,255,255,${0.04 + rand() * 0.06})`;
    g.fillRect(x + rand() * w, y + rand() * h, 1 + rand() * 2, 1 + rand() * 2);
  }
}

function hazard(g: G, x: number, y: number, w: number, h: number) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = YELLOW;
  g.fillRect(x, y, w, h);
  g.fillStyle = BLACK;
  for (let i = -h; i < w; i += 28) {
    g.beginPath();
    g.moveTo(x + i, y + h);
    g.lineTo(x + i + 14, y + h);
    g.lineTo(x + i + 14 + h, y);
    g.lineTo(x + i + h, y);
    g.closePath();
    g.fill();
  }
  g.restore();
}

function roundRect(g: G, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function sign(g: G, x: number, y: number, w: number, h: number, bg: string, text: string, fg: string, size: number) {
  g.fillStyle = bg;
  roundRect(g, x + 4, y + 4, w - 8, h - 8, 12);
  g.fill();
  g.strokeStyle = fg;
  g.lineWidth = 5;
  roundRect(g, x + 11, y + 11, w - 22, h - 22, 8);
  g.stroke();
  g.fillStyle = fg;
  g.font = `900 ${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x + w / 2, y + h / 2 + size * 0.06);
}

function canvas(w: number, h: number): [HTMLCanvasElement, G] {
  const c = document.createElement('canvas');
  [c.width, c.height] = [w, h];
  return [c, c.getContext('2d')!];
}

/** The atlas: 1024 square, rows of 128 px (see `DECK_ATLAS`). */
function paintAtlas(g: G) {
  const rand = seeded(3);
  g.clearRect(0, 0, 1024, 1024);
  // Row 0: the edge pillar every 5 m (the strip's width), lit face and shaded side, a beam along the top; clear between.
  const pg = g.createLinearGradient(0, 0, 92, 0);
  pg.addColorStop(0, '#c9cdd1');
  pg.addColorStop(0.8, '#b3b7bc');
  pg.addColorStop(1, '#8f949a');
  g.fillStyle = pg;
  g.fillRect(0, 0, 92, 128);
  grain(g, 0, 0, 92, 128, 60, true, rand);
  g.fillStyle = '#9a9fa5';
  g.fillRect(0, 0, 1024, 13);
  g.fillStyle = '#7d8288';
  g.fillRect(0, 13, 1024, 3);
  // Row 2: the ramp's grooved surface (4 m a repeat), yellow edges.
  g.fillStyle = '#868b91';
  g.fillRect(0, 256, 1024, 128);
  grain(g, 0, 256, 1024, 128, 900, true, rand);
  for (let x = 0; x < 1024; x += 40) {
    g.fillStyle = '#6c7177';
    g.fillRect(x, 262, 7, 116);
    g.fillStyle = '#9ca1a6';
    g.fillRect(x + 7, 262, 2, 116);
  }
  g.fillStyle = YELLOW;
  g.fillRect(0, 256, 1024, 6);
  g.fillRect(0, 378, 1024, 6);
  // Row 4: level signs P1 to P4, EXIT, SLOW.
  for (let i = 0; i < 4; i++) sign(g, i * 128, 512, 128, 128, LEVEL_COLORS[i], `P${i + 1}`, '#fff', 56);
  sign(g, 512, 512, 256, 128, '#0b6b3a', 'EXIT', '#fff', 60);
  sign(g, 768, 512, 256, 128, YELLOW, 'SLOW', BLACK, 60);
  // Row 5: the ramp arrow.
  g.fillStyle = '#f4f4f4';
  g.beginPath();
  g.moveTo(128, 648);
  g.lineTo(200, 712);
  g.lineTo(156, 712);
  g.lineTo(156, 764);
  g.lineTo(100, 764);
  g.lineTo(100, 712);
  g.lineTo(56, 712);
  g.closePath();
  g.fill();
  // Rows 6 and 7: the column faces (hazard base, level band and label), ENTRANCE, the boom arm, the wheel stops.
  for (let i = 0; i < 4; i++) {
    const [x, y] = [i * 64, 768];
    const cg = g.createLinearGradient(x, 0, x + 64, 0);
    cg.addColorStop(0, '#c4c8cc');
    cg.addColorStop(1, '#a9adb2');
    g.fillStyle = cg;
    g.fillRect(x, y, 64, 256);
    grain(g, x, y, 64, 256, 120, true, rand);
    hazard(g, x, y + 202, 64, 54);
    g.fillStyle = LEVEL_COLORS[i];
    g.fillRect(x, y + 85, 64, 46);
    g.fillStyle = '#fff';
    g.font = `900 28px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(`P${i + 1}`, x + 32, y + 110);
    g.fillStyle = 'rgba(255,255,255,.35)';
    g.fillRect(x, y, 3, 256);
    g.fillRect(x + 61, y, 3, 256);
  }
  sign(g, 256, 768, 384, 128, '#0b6b3a', 'ENTRANCE', '#fff', 58);
  hazard(g, 256, 900, 384, 28);
  hazard(g, 256, 934, 384, 28);
  // The bay marks, lit and unlit, square (two stalls wide): chevrons pointing in, away from the aisle.
  const bay = (x: number, y: number, lit: boolean) => {
    const size = 188;
    const ink = lit ? '#033a1a' : '#d9dcdf';
    g.fillStyle = lit ? '#00e65c' : '#6d7378';
    g.fillRect(x, y, size, size);
    g.strokeStyle = ink;
    g.lineWidth = 9;
    g.strokeRect(x + 11, y + 11, size - 22, size - 22);
    g.lineWidth = 11;
    g.lineJoin = 'miter';
    for (const cy of [y + 50, y + 80]) {
      g.beginPath();
      g.moveTo(x + size / 2 - 36, cy + 16);
      g.lineTo(x + size / 2, cy - 14);
      g.lineTo(x + size / 2 + 36, cy + 16);
      g.stroke();
    }
    g.fillStyle = ink;
    g.font = `900 54px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('BAY', x + size / 2, y + 138);
  };
  bay(642, 770, true);
  bay(834, 770, false);
}

/** The floor: rough concrete, two stalls (5 m) by one period of stall rows and aisle; the markings are real geometry. */
function paintFloor(g: G, w: number, h: number) {
  const rand = seeded(9);
  g.fillStyle = '#8c9197';
  g.fillRect(0, 0, w, h);
  grain(g, 0, 0, w, h, 2600, true, rand);
  grain(g, 0, 0, w, h, 900, false, rand);
  g.fillStyle = 'rgba(60,64,70,.35)';
  g.fillRect(0, 0, w, 3);
  g.fillRect(0, h - 3, w, 3);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(60,64,70,${0.04 + rand() * 0.06})`;
    g.fillRect(rand() * w, rand() * h, 2 + rand() * 9, 1 + rand() * 3);
  }
}

/**
 * The parking's own lights, baked into a tile (the floor's or the ceiling's, 5 m by one
 * period): a lamp in the tile's middle, on the aisle's line, and its neighbours 5 m either
 * way along it (`DECK.lampEvery`, so the pools line up under the real lamps and the tile
 * repeats without a seam), each a soft pool `reach` m across; `dark` where none reaches.
 */
function bakeLight(g: G, w: number, h: number, dark: number, peak: number, reach: number) {
  const img = g.getImageData(0, 0, w, h);
  const perM = w / DECK.lampEvery;
  for (let y = 0; y < h; y++) {
    const dy = (y - h / 2) / perM;
    for (let x = 0; x < w; x++) {
      let light = 0;
      for (const n of [-2, -1, 0, 1, 2]) {
        const dx = (x - w / 2) / perM + n * DECK.lampEvery;
        light += Math.exp(-(dx * dx + dy * dy) / (reach * reach));
      }
      const f = Math.min(1.35, dark + peak * light);
      const i = (y * w + x) * 4;
      img.data[i] = Math.min(255, img.data[i] * f);
      img.data[i + 1] = Math.min(255, img.data[i + 1] * f);
      img.data[i + 2] = Math.min(255, img.data[i + 2] * f * 1.03);
    }
  }
  g.putImageData(img, 0, 0);
}

/** The ceiling: the same tile; beams on the column lines and a sprinkler pipe (the lights are real). */
function paintCeiling(g: G, w: number, h: number) {
  const rand = seeded(5);
  const y = (v: number) => (1 - (v / DECK.period + 0.5)) * h;
  g.fillStyle = '#5d6268';
  g.fillRect(0, 0, w, h);
  grain(g, 0, 0, w, h, 1500, true, rand);
  g.fillStyle = '#4b5056';
  g.fillRect(0, 0, w, 32);
  g.fillRect(0, h - 32, w, 32);
  g.fillStyle = '#3c4046';
  g.fillRect(0, 32, w, 3);
  g.fillRect(0, h - 35, w, 3);
  g.fillStyle = '#b03a2e';
  g.fillRect(0, y(4.1), w, 4);
  g.fillRect(w / 2 - 2, y(4.1) - 3, 6, 10);
}

function texture(c: HTMLCanvasElement, repeat: boolean): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping;
  if (repeat) t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * The textures: the atlas, the floor out in the daylight, and the floor and the ceiling
 * under the decks with the parking's lights baked in. The atlas is painted again once the
 * sign font is in (the first paint may use a fallback).
 */
export function parkingTextures(): { atlas: CanvasTexture; floor: CanvasTexture; floorLit: CanvasTexture; ceiling: CanvasTexture } {
  const [ac, ag] = canvas(1024, 1024);
  paintAtlas(ag);
  const atlas = texture(ac, false);
  const [fc, fg] = canvas(256, 870);
  paintFloor(fg, 256, 870);
  const [lc, lg] = canvas(256, 870);
  paintFloor(lg, 256, 870);
  bakeLight(lg, 256, 870, 0.62, 0.5, 4.5);
  const [cc, cg] = canvas(256, 870);
  paintCeiling(cg, 256, 870);
  bakeLight(cg, 256, 870, 0.75, 0.55, 2.6);
  if ('fonts' in document) {
    void document.fonts.ready.then(() => {
      paintAtlas(ag);
      atlas.needsUpdate = true;
    });
  }
  return { atlas, floor: texture(fc, true), floorLit: texture(lc, true), ceiling: texture(cc, true) };
}
