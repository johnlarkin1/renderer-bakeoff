import type { View } from "./scene";

export interface Renderer {
  name: string;
  setView(v: View): void;
  render(): void; // synchronous draw/submit of one frame
  visibleItems(): number;
  moveIcon(i: number, x: number, y: number): void; // index into scene.icons
  holes?(): number; // tiles not drawn in the last frame (cached renderers only)
  destroy(): void;
}

export interface Options { rich: boolean } // dashed ducts + icon labels
