import { Application, BitmapFont, BitmapText, Container, Graphics, Rectangle, Sprite, Texture } from "pixi.js";
import { ATLAS_CELL, Pyramid, pickLevel } from "./assets";
import { ICON_KINDS, ICON_SIZE, Icon, LABEL_MIN, LABEL_SIZE, Scene, View, dashSegments, visibleBuckets } from "./scene";
import type { Options, Renderer } from "./renderer";

// Pixi v8 on WebGL2: tiles as sprites, icons as sprites from one atlas texture (batched),
// ducts as one Graphics per 256pt bucket. Same bucket culling as the Konva variant.
export async function createPixi(el: HTMLDivElement, scene: Scene, pyr: Pyramid, atlas: OffscreenCanvas, opts: Options): Promise<Renderer> {
  const w = el.clientWidth, h = el.clientHeight;
  const app = new Application();
  await app.init({
    width: w, height: h, antialias: true, background: "#ffffff",
    resolution: window.devicePixelRatio, autoDensity: true, autoStart: false, preference: "webgl",
  });
  el.appendChild(app.canvas);
  app.stage.eventMode = "none";

  const world = new Container();
  app.stage.addChild(world);

  const levelGroups = pyr.levels.map((tiles) => {
    const c = new Container({ visible: false });
    for (const t of tiles) {
      const s = new Sprite(Texture.from(t.bmp));
      s.position.set(t.x, t.y);
      s.scale.set(1 / t.level);
      c.addChild(s);
    }
    world.addChild(c);
    return c;
  });

  const atlasTex = Texture.from(await createImageBitmap(atlas));
  const iconTex = Array.from({ length: ICON_KINDS }, (_, k) =>
    new Texture({ source: atlasTex.source, frame: new Rectangle(k * ATLAS_CELL, 0, ATLAS_CELL, ATLAS_CELL) }));

  if (opts.rich)
    BitmapFont.install({ name: "lbl", style: { fontFamily: "sans-serif", fontSize: 32, fill: "#222222" },
      chars: [["A", "Z"], ["0", "9"], "-"], resolution: 2 });
  const half = ICON_SIZE / 2;
  const nodes = new Map<Icon, { sprite: Sprite; text?: BitmapText }>();
  const labelGroups: Container[] = [];
  const groups = scene.buckets.map((b) => {
    const c = new Container({ visible: false });
    const g = new Graphics();
    for (const d of b.ducts) {
      if (opts.rich && d.dashed) { // Pixi v8 has no dashed strokes: emit each dash as its own segment
        const seg = dashSegments(d.pts);
        for (let i = 0; i < seg.length; i += 4) g.moveTo(seg[i], seg[i + 1]).lineTo(seg[i + 2], seg[i + 3]);
        g.stroke({ width: d.width, color: d.color, cap: "butt" });
        continue;
      }
      g.moveTo(d.pts[0], d.pts[1]);
      for (let i = 2; i < d.pts.length; i += 2) g.lineTo(d.pts[i], d.pts[i + 1]);
      g.stroke({ width: d.width, color: d.color, cap: "butt", join: "miter" });
    }
    c.addChild(g);
    const lc = new Container({ visible: false });
    for (const ic of b.icons) {
      const s = new Sprite(iconTex[ic.kind]);
      s.anchor.set(0.5);
      s.position.set(ic.x, ic.y);
      s.width = ICON_SIZE;
      s.height = ICON_SIZE;
      s.angle = ic.rot;
      c.addChild(s);
      let text: BitmapText | undefined;
      if (opts.rich) {
        text = new BitmapText({ text: ic.label, style: { fontFamily: "lbl", fontSize: LABEL_SIZE } });
        text.position.set(ic.x + half + 1, ic.y - LABEL_SIZE / 2);
        lc.addChild(text);
      }
      nodes.set(ic, { sprite: s, text });
    }
    c.addChild(lc);
    labelGroups.push(lc);
    world.addChild(c);
    return c;
  });

  let level = -1;
  let visible = 0;
  return {
    name: "pixi",
    setView(v: View) {
      world.position.set(v.x, v.y);
      world.scale.set(v.scale);
      const lv = pickLevel(v.scale, window.devicePixelRatio);
      if (lv !== level) {
        if (level >= 0) levelGroups[level].visible = false;
        levelGroups[lv].visible = true;
        level = lv;
      }
      const vis = visibleBuckets(scene, v, w, h);
      visible = 0;
      const labels = opts.rich && v.scale >= LABEL_MIN;
      vis.forEach((on, i) => {
        groups[i].visible = on;
        labelGroups[i].visible = on && labels;
        if (on) visible += scene.buckets[i].icons.length + scene.buckets[i].ducts.length;
      });
    },
    render() { app.render(); },
    visibleItems: () => visible,
    moveIcon(i, x, y) {
      const ic = scene.icons[i], n = nodes.get(ic)!;
      ic.x = x; ic.y = y;
      n.sprite.position.set(x, y);
      n.text?.position.set(x + half + 1, y - LABEL_SIZE / 2);
    },
    destroy() { app.destroy(true); },
  };
}
