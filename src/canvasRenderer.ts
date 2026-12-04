import { ATLAS_CELL, LEVELS, Pyramid, TILE, pickLevel } from "./assets";
import { BUCKET, DASH, Icon, ICON_KINDS, ICON_SIZE, LABEL_MIN, LABEL_SIZE, Scene, SHEET_H, SHEET_W, View, visibleBuckets } from "./scene";
import type { Options, Renderer } from "./renderer";

// Native Canvas 2D, no scene graph. Shared by the direct and the cached variant.

interface Stroke { style: string; width: number; dashed: boolean; path: Path2D }
interface Prepared { strokes: Stroke[][]; rot: OffscreenCanvas }

const hex = (c: number) => "#" + c.toString(16).padStart(6, "0");

// Ducts are grouped per bucket by (color, width rounded to 0.5 pt, dashed) into one Path2D each.
function prepare(scene: Scene, atlas: OffscreenCanvas): Prepared {
  const strokes = scene.buckets.map((b) => {
    const groups = new Map<string, Stroke>();
    for (const d of b.ducts) {
      const width = Math.max(0.5, Math.round(d.width * 2) / 2);
      const key = `${d.color}:${width}:${d.dashed}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { style: hex(d.color), width, dashed: d.dashed, path: new Path2D() }));
      g.path.moveTo(d.pts[0], d.pts[1]);
      for (let i = 2; i < d.pts.length; i += 2) g.path.lineTo(d.pts[i], d.pts[i + 1]);
    }
    return [...groups.values()];
  });
  // Atlas with the four 90-degree rotations as rows, so icons never need a per-icon transform.
  const rot = new OffscreenCanvas(ATLAS_CELL * ICON_KINDS, ATLAS_CELL * 4);
  const rc = rot.getContext("2d")!;
  for (let q = 0; q < 4; q++)
    for (let k = 0; k < ICON_KINDS; k++) {
      rc.save();
      rc.translate(k * ATLAS_CELL + ATLAS_CELL / 2, q * ATLAS_CELL + ATLAS_CELL / 2);
      rc.rotate((q * Math.PI) / 2);
      rc.drawImage(atlas, k * ATLAS_CELL, 0, ATLAS_CELL, ATLAS_CELL, -ATLAS_CELL / 2, -ATLAS_CELL / 2, ATLAS_CELL, ATLAS_CELL);
      rc.restore();
    }
  return { strokes, rot };
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// Draws the sheet tiles and markup inside the page rect [x0, y0, x1, y1]. The context transform maps page pts to pixels.
function drawRegion(ctx: Ctx, scene: Scene, prep: Prepared, pyr: Pyramid, level: number, pxPerPt: number,
  rect: [number, number, number, number], opts: Options, skip?: Set<Icon>) {
  const [x0, y0, x1, y1] = rect;
  for (const t of pyr.levels[level]) {
    const tw = t.bmp.width / t.level, th = t.bmp.height / t.level;
    if (t.x < x1 && t.x + tw > x0 && t.y < y1 && t.y + th > y0) ctx.drawImage(t.bmp, t.x, t.y, tw, th);
  }
  const pad = 400;
  const c0 = Math.max(0, Math.floor((x0 - pad) / BUCKET)), c1 = Math.min(scene.cols - 1, Math.floor((x1 + pad) / BUCKET));
  const r0 = Math.max(0, Math.floor((y0 - pad) / BUCKET)), r1 = Math.min(scene.rows - 1, Math.floor((y1 + pad) / BUCKET));
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++)
      for (const s of prep.strokes[r * scene.cols + c]) {
        ctx.strokeStyle = s.style;
        ctx.lineWidth = s.width;
        ctx.setLineDash(opts.rich && s.dashed ? DASH : []);
        ctx.stroke(s.path);
      }
  ctx.setLineDash([]);
  const labels = opts.rich && pxPerPt >= LABEL_MIN;
  if (labels) { ctx.font = `${LABEL_SIZE}px sans-serif`; ctx.fillStyle = "#222"; }
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++)
      for (const ic of scene.buckets[r * scene.cols + c].icons) {
        if (skip?.has(ic)) continue;
        drawIcon(ctx, prep, ic, labels, rect);
      }
}

function drawIcon(ctx: Ctx, prep: Prepared, ic: Icon, labels: boolean, [x0, y0, x1, y1]: [number, number, number, number]) {
  const half = ICON_SIZE / 2;
  if (ic.x + half + (labels ? 40 : 0) < x0 || ic.x - half > x1 || ic.y + half < y0 || ic.y - half > y1) return;
  ctx.drawImage(prep.rot, ic.kind * ATLAS_CELL, (ic.rot / 90) * ATLAS_CELL, ATLAS_CELL, ATLAS_CELL,
    ic.x - half, ic.y - half, ICON_SIZE, ICON_SIZE);
  if (labels) ctx.fillText(ic.label, ic.x + half + 1, ic.y + LABEL_SIZE / 2);
}

function setup(el: HTMLDivElement) {
  const w = el.clientWidth, h = el.clientHeight, dpr = window.devicePixelRatio;
  const cv = document.createElement("canvas");
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  cv.style.width = w + "px";
  cv.style.height = h + "px";
  el.appendChild(cv);
  const ctx = cv.getContext("2d", { alpha: false })!;
  return { w, h, dpr, cv, ctx };
}

function countVisible(scene: Scene, v: View, w: number, h: number) {
  let n = 0;
  visibleBuckets(scene, v, w, h).forEach((on, i) => { if (on) n += scene.buckets[i].icons.length + scene.buckets[i].ducts.length; });
  return n;
}

// Redraws every visible bucket each frame.
export async function createCanvas2d(el: HTMLDivElement, scene: Scene, pyr: Pyramid, atlas: OffscreenCanvas, opts: Options): Promise<Renderer> {
  const { w, h, dpr, cv, ctx } = setup(el);
  const prep = prepare(scene, atlas);
  let view: View = { x: 0, y: 0, scale: 1 };
  return {
    name: "canvas2d",
    setView(v) { view = v; },
    render() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.x, dpr * view.y);
      const rect: [number, number, number, number] = [-view.x / view.scale, -view.y / view.scale, (w - view.x) / view.scale, (h - view.y) / view.scale];
      drawRegion(ctx, scene, prep, pyr, pickLevel(view.scale, dpr), view.scale, rect, opts);
    },
    visibleItems: () => countVisible(scene, view, w, h),
    moveIcon(i, x, y) { scene.icons[i].x = x; scene.icons[i].y = y; },
    destroy() { cv.remove(); },
  };
}

const CT = 256; // cache tile size in device px
const MAX_TILES = 400; // about 100 MB of RGBA
const BUDGET_MS = 6; // raster time allowed per frame before falling back to coarser tiles

// Rasterizes sheet + markup into 256 px tiles at power-of-two zoom levels and composites cached bitmaps.
// While a tile is missing it draws the matching part of its parent level; a frame with neither counts as a hole.
export async function createCanvas2dCache(el: HTMLDivElement, scene: Scene, pyr: Pyramid, atlas: OffscreenCanvas, opts: Options): Promise<Renderer> {
  const { w, h, dpr, cv, ctx } = setup(el);
  const prep = prepare(scene, atlas);
  const cache = new Map<string, ImageBitmap>(); // insertion order = LRU order
  let view: View = { x: 0, y: 0, scale: 1 };
  let holes = 0;
  // Icons being edited are drawn live over the cached tiles instead of being baked into them.
  const live = new Set<Icon>();

  const get = (key: string) => {
    const b = cache.get(key);
    if (b) { cache.delete(key); cache.set(key, b); }
    return b;
  };
  const put = (key: string, b: ImageBitmap) => {
    cache.set(key, b);
    while (cache.size > MAX_TILES) {
      const [k, old] = cache.entries().next().value as [string, ImageBitmap];
      old.close();
      cache.delete(k);
    }
  };
  const raster = (k: number, tx: number, ty: number) => {
    const z = 2 ** k, span = CT / z;
    const oc = new OffscreenCanvas(CT, CT);
    const c = oc.getContext("2d", { alpha: false })!;
    c.fillStyle = "#fff";
    c.fillRect(0, 0, CT, CT);
    c.setTransform(z, 0, 0, z, -tx * CT, -ty * CT);
    const level = LEVELS.findIndex((l) => l >= z);
    drawRegion(c, scene, prep, pyr, level === -1 ? LEVELS.length - 1 : level, z / dpr,
      [tx * span, ty * span, (tx + 1) * span, (ty + 1) * span], opts, live);
    return oc.transferToImageBitmap();
  };

  return {
    name: "canvas2d-cache",
    setView(v) { view = v; },
    render() {
      const start = performance.now();
      const k = Math.max(-4, Math.min(4, Math.ceil(Math.log2(view.scale * dpr))));
      const z = 2 ** k, span = CT / z, px = CT * (view.scale * dpr) / z; // on-screen size of one cache tile
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.imageSmoothingEnabled = true;
      const p0x = -view.x / view.scale, p0y = -view.y / view.scale;
      const tx0 = Math.max(0, Math.floor(p0x / span)), ty0 = Math.max(0, Math.floor(p0y / span));
      const tx1 = Math.min(Math.ceil(SHEET_W / span) - 1, Math.floor(((w - view.x) / view.scale) / span));
      const ty1 = Math.min(Math.ceil(SHEET_H / span) - 1, Math.floor(((h - view.y) / view.scale) / span));
      holes = 0;
      for (let ty = ty0; ty <= ty1; ty++)
        for (let tx = tx0; tx <= tx1; tx++) {
          const sx = (tx * span * view.scale + view.x) * dpr, sy = (ty * span * view.scale + view.y) * dpr;
          const key = `${k}:${tx}:${ty}`;
          let b = get(key);
          if (!b && performance.now() - start < BUDGET_MS) { b = raster(k, tx, ty); put(key, b); }
          if (b) { ctx.drawImage(b, sx, sy, px, px); continue; }
          const parent = get(`${k - 1}:${tx >> 1}:${ty >> 1}`);
          if (parent) ctx.drawImage(parent, (tx & 1) * CT / 2, (ty & 1) * CT / 2, CT / 2, CT / 2, sx, sy, px, px);
          else holes++;
        }
      if (live.size) {
        ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.x, dpr * view.y);
        const labels = opts.rich && view.scale >= LABEL_MIN;
        if (labels) { ctx.font = `${LABEL_SIZE}px sans-serif`; ctx.fillStyle = "#222"; }
        const rect: [number, number, number, number] = [p0x, p0y, (w - view.x) / view.scale, (h - view.y) / view.scale];
        for (const ic of live) drawIcon(ctx, prep, ic, labels, rect);
      }
    },
    visibleItems: () => countVisible(scene, view, w, h),
    moveIcon(i, x, y) {
      const ic = scene.icons[i];
      if (!live.has(ic)) {
        // First edit of this icon: drop the tiles it is baked into, once. Later moves only redraw the live layer.
        live.add(ic);
        const ext = ICON_SIZE / 2 + (opts.rich ? 40 : 1);
        for (const key of [...cache.keys()]) {
          const [k, tx, ty] = key.split(":").map(Number);
          const span = CT / 2 ** k;
          if (ic.x + ext > tx * span && ic.x - ext < (tx + 1) * span && ic.y + ext > ty * span && ic.y - ext < (ty + 1) * span) {
            cache.get(key)!.close();
            cache.delete(key);
          }
        }
      }
      ic.x = x; ic.y = y;
    },
    holes: () => holes,
    destroy() { cache.forEach((b) => b.close()); cv.remove(); },
  };
}
