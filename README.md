# renderer-bakeoff

Konva 9, Pixi v8 and plain Canvas 2D (direct and tile-cached) for a takeoff-style sheet viewer: a PDF tile pyramid with thousands of icons and duct runs on top. It answers one question for the next-gen web app RFC: which renderer holds the pan/zoom frame budget on a p99 document?

All data is synthetic. No customer drawings belong in this repo.

## What is compared

All variants draw the same scene from the same seed and use the same culling, so the renderer is the only difference.

| | Konva 9 | Pixi v8 (WebGL2) | `canvas2d` | `canvas2d-cache` |
| --- | --- | --- | --- | --- |
| Sheet | `Konva.Image` per 512 px tile, one group per pyramid level | `Sprite` per tile, one container per level | `drawImage` per visible tile | same, rasterized into cached tiles |
| Icons | `Konva.Image` cropped from one atlas | `Sprite` from one atlas texture (batched) | `drawImage` from a pre-rotated atlas | same, into cached tiles |
| Ducts | `Konva.Line` per run | one `Graphics` per 256 pt bucket | one `Path2D` per bucket per stroke style | same, into cached tiles |
| Labels (rich) | `Konva.Text` per icon | `BitmapText` per icon | `fillText` | `fillText`, into cached tiles |
| Culling | 256 pt buckets, group hidden when off screen | same buckets, container hidden | same buckets, skipped | same buckets per tile |
| Per frame | `stage.draw()` | `app.render()` | clear and redraw the view | blit 256 px tiles; rasterize missing tiles for up to 6 ms in an `OffscreenCanvas`; show the parent level where a tile is missing |

`canvas2d-cache` keeps up to 400 `ImageBitmap` tiles in an LRU at power-of-two zoom levels. Moving an icon invalidates every cached tile that covers its old or new position.

`?scene=rich` adds what a real takeoff draws: dashed ducts (one in four) and a tag label on each icon (`VAV-12`), shown from 2× zoom.

The scene is an ARCH D sheet (2592 × 1728 pt) with a drafting grid, 160 rooms and 4,000 text-like strokes rasterized at 0.5×, 1× and 2×. Icons cluster in rooms; ducts are orthogonal runs of 1 to 3 legs, one per four icons.

## Camera path

Each run renders 60 warm-up frames, then 600 measured frames:

1. `fit`: the whole sheet with a small jitter. Nothing is culled, so this is the worst case.
2. `zoom`: zoom from fit to 4× while drifting.
3. `pan3x`: pan across the sheet at 3×.
4. `edit`: a slow pan at 3× while one of up to 64 visible icons moves each frame, as in a drag or a collaborator's edit.

## Metrics

- **frame p50/p95/p99**: time between `requestAnimationFrame` callbacks. With vsync at 60 Hz, 16.7 ms means the budget was met.
- **% frames > 21 ms**: frames that missed vsync by more than 25%.
- **render CPU**: time inside the synchronous draw call (`stage.draw()` / `app.render()`). For Pixi this excludes GPU execution, which shows up in the frame interval instead.
- **% frames with holes**: `canvas2d-cache` only. Frames where at least one visible tile was missing at both its level and the parent level, so part of the view was blank.
- **build ms**: time to create the renderer and draw the first frame.

## Results (2026-12-03, Apple M5 Pro)

Frame p95 in ms for the worst segment (16.7 = 60 fps held), median of 3 runs at DPR 2. Full tables: [results/results.md](results/results.md) (basic scene), [results/results-rich.md](results/results-rich.md) (rich scene), [results/software-rich.md](results/software-rich.md) (no GPU). "DNF" = did not finish in 180 s.

### Basic scene, GPU

| icons / ducts | CPU | Konva | Pixi | `canvas2d` | `canvas2d-cache` (worst holes %) |
| --- | --- | --- | --- | --- | --- |
| 5,000 / 1,250 | 1× | 16.8 | 16.7 | 16.8 | 16.8 (1) |
| 5,000 / 1,250 | 4× | 83 | 16.8 | 33 (fit) | 16.8 (18) |
| 20,000 / 5,000 | 1× | 133 | 16.8 | 33 (fit, zoom) | 16.8 (2.5) |
| 20,000 / 5,000 | 4× | 483 | 16.8 | 100 (fit) | 16.8 (29) |
| 50,000 / 12,500 | 1× | 300 | 16.8 | 50 (fit, zoom) | 16.8 (5) |
| 50,000 / 12,500 | 4× | DNF | 16.8 | 267 (fit) | 16.8 (90) |

### Rich scene (dashes and labels), GPU

| icons / ducts | CPU | Konva | Pixi | `canvas2d` | `canvas2d-cache` (worst holes %) |
| --- | --- | --- | --- | --- | --- |
| 5,000 / 1,250 | 1× | 33 | 16.8 | 16.8 | 16.8 (1.5) |
| 5,000 / 1,250 | 4× | 150 | 16.8 | 16.8 | 16.8 (27) |
| 20,000 / 5,000 | 1× | 133 | 16.8 | 33 (fit) | 16.8 (7) |
| 20,000 / 5,000 | 4× | DNF | 83 (pan) | 100 (fit) | 16.8 (100, edit) |
| 50,000 / 12,500 | 1× | DNF | 50 (pan) | 50 (fit, zoom) | 16.8 (75, edit) |
| 50,000 / 12,500 | 4× | DNF | 267 (pan) | 250 (fit) | 16.8 (100) |

### Rich scene, no GPU (`--software`, CPU 1×)

SwiftShader WebGL for Pixi, CPU-raster Canvas 2D for the others, as in a VDI session.

| icons / ducts | Konva | Pixi | `canvas2d` | `canvas2d-cache` (worst holes %) |
| --- | --- | --- | --- | --- |
| 5,000 / 1,250 | 67 | 183 | 33 | 33 (100) |
| 20,000 / 5,000 | 267 | 367 | 67 | 16.8 (100) |
| 50,000 / 12,500 | DNF | DNF | 483 | 33 (100; 1 of 3 runs DNF) |

### Cached tiles with a live edit layer

`canvas2d-cache` now draws edited icons live over the cached tiles. The first move of an icon drops the tiles it is baked into, once; later moves only redraw the live layer. Re-run for `canvas2d-cache` only, median of 3 runs ([results/results-live.md](results/results-live.md), [results/results-live-rich.md](results/results-live-rich.md), [results/software-live-rich.md](results/software-live-rich.md)). Frame p95 stayed at 16.8 ms in every GPU configuration.

% frames with holes, rich scene, GPU:

| icons / ducts | CPU | pan3x before → after | edit before → after |
| --- | --- | --- | --- |
| 5,000 / 1,250 | 1× | 1 → 0.5 | 1.5 → 1.5 |
| 5,000 / 1,250 | 4× | 11 → 14 | 26.5 → 72.5 |
| 20,000 / 5,000 | 1× | 7 → 3 | 4.5 → 3 |
| 20,000 / 5,000 | 4× | 55.5 → 73 | 100 → 100 |
| 50,000 / 12,500 | 1× | 12 → 12 | 75 → 22 |
| 50,000 / 12,500 | 4× | 99 → 98.5 | 100 → 100 |

- On a fast CPU the live layer works: at 50k, edit holes drop from 75% to 22%.
- On a 4× slower CPU, holes come from raster throughput, not invalidation. The 6 ms budget fills too few tiles for a 3× pan, so the live layer does not help. The 5k / 4× edit result got worse (26.5 → 72.5); I can't explain it yet. One candidate: dropping the baked tiles for each of the 64 icons when it is first edited happens all at once at the start of the segment.
- Without a GPU, pan and edit show holes in every frame, as before.
- The next fixes to try are rasterizing in a worker, prefetching tiles in the pan direction, and drawing a coarser level before the target level.

### What this shows

- **Konva is out.** It misses the budget at 20k icons on a fast machine in both scenes.
- **Pixi wins the basic scene** everywhere, but labels change that. With a `BitmapText` per icon it misses at 20k on a 4× slower CPU (pan p95 83 ms) and at 50k on a fast one, and its heap grows from 57 MB to 213 MB (20k) and 568 MB (50k). Its frame time is CPU-bound on scene-graph upkeep, not on the GPU.
- **`canvas2d` holds pan and edit** up to 20k at 4× and 50k at 1× in the rich scene, with 8–18 MB of heap and 11–240 ms builds. It misses on `fit` and early `zoom`, where every item is visible, and that cost scales with the item count.
- **`canvas2d-cache` holds 60 fps in every GPU configuration** with render CPU p95 under 11 ms, because a frame is only blits plus a fixed 6 ms raster budget. Its cost moves into holes: the budget cannot rasterize new tiles as fast as a fast pan or a slow CPU exposes them. The first version also invalidated tiles on every edit, which gave 75–100% holes in the `edit` segment at 20k–50k. The live edit layer below fixes that on a fast CPU but not on a slow one.
- **Without a GPU** only the Canvas 2D variants are usable at 5k–20k; the cache keeps the frame rate but shows holes most of the time.

## Running

```bash
npm install
npm run dev                    # interactive: ?r=konva|pixi|canvas2d|canvas2d-cache&icons=20000&scene=rich&frame=330
npm run bench                  # full matrix, writes results/results.md
node bench/run.mjs --scene rich               # writes results/results-rich.md
node bench/run.mjs --software --scene rich --throttle 1   # writes results/software-rich.md
node bench/run.mjs --icons 20000 --throttle 1 --reps 1   # quick run
node bench/shots.mjs [--rich]  # parity screenshots in results/
```

The bench uses installed Chrome in new headless mode, which runs on the real GPU (it reports `ANGLE Metal Renderer` on Apple silicon, not SwiftShader). Viewport 1440 × 900 at DPR 2. `--throttle 4` applies CDP CPU throttling to approximate a slower laptop CPU; it does not slow the GPU.

## Caveats

- One machine so far (Apple M5 Pro). The RFC budget is set for a reference laptop with an integrated GPU, so the next step is a run on a typical estimator machine.
- Rendering only. Hit testing and selection are not measured. The `edit` segment measures redraw cost, not tool logic.
- `canvas2d-cache` rasterizes on the main thread. A worker with `OffscreenCanvas` would remove the 6 ms budget from the frame but not make tiles arrive faster.
- Holes are counted per frame, not by area. A frame with one blank tile corner counts the same as a blank screen.
- The Pixi label path is one plausible implementation (`BitmapText` per icon in per-bucket containers). A single batched text mesh could do better.
- Tiles are pre-generated, so tile decode and upload during zoom are not measured.
