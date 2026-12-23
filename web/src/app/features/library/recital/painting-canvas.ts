import { Directive, ElementRef, afterRenderEffect, inject, input, signal } from '@angular/core';
import { painting, progress } from './painting';

let grain: HTMLCanvasElement | undefined;
function texture() {
  if (grain) return grain;
  const tile = document.createElement('canvas');
  tile.width = tile.height = 160;
  const context = tile.getContext('2d')!;
  const image = context.createImageData(160, 160);
  let seed = 9;
  for (let y = 0; y < 160; y++) {
    let shade = 0;
    for (let x = 0; x < 160; x++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      shade = shade * 0.82 + seed / 4294967296 - 0.5;
      const value = 128 + shade * 52 + (Number(x % 3 === 0) - Number(y % 3 === 0)) * 9;
      image.data.set([value, value, value, 54], (y * 160 + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  grain = tile;
  return tile;
}

export function draw(
  canvas: HTMLCanvasElement,
  id: string,
  count: number,
  part = 1,
  size = canvas.clientWidth,
) {
  const { index, strokes } = progress(count);
  const px = Math.round(size * devicePixelRatio);
  if (!px) return;
  if (canvas.width !== px || canvas.height !== px) canvas.width = canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const art = painting(id, index);
  ctx.setTransform(px / 240, 0, 0, px / 240, 0, 0);
  ctx.fillStyle = art.paper;
  ctx.fillRect(0, 0, 240, 240);
  art.strokes.forEach((stroke, i) => {
    const path = new Path2D(stroke.path);
    ctx.save();
    if (i >= strokes) {
      ctx.strokeStyle = '#33383d';
      ctx.globalAlpha = 0.3;
      ctx.lineWidth = 0.8;
      ctx.stroke(path);
    } else {
      if (i === strokes - 1 && part < 1) {
        const [x, y, w, h, vertical] = stroke.bounds;
        ctx.beginPath();
        ctx.rect(x, y, vertical ? w : w * part, vertical ? h * part : h);
        ctx.clip();
      }
      if (stroke.width) {
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.width;
        ctx.stroke(path);
        ctx.globalAlpha = 0.16;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth *= 0.18;
        ctx.stroke(path);
      } else {
        ctx.fillStyle = stroke.color;
        ctx.fill(path);
      }
    }
    ctx.restore();
  });
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = ctx.createPattern(texture(), 'repeat')!;
  ctx.fillRect(0, 0, 240, 240);
  ctx.globalCompositeOperation = 'source-over';
}

@Directive({ selector: 'canvas[painting]', host: { 'aria-hidden': 'true' } })
export class PaintingCanvas {
  readonly painting = input.required<string>();
  readonly count = input.required<number>();
  private readonly canvas = inject<ElementRef<HTMLCanvasElement>>(ElementRef).nativeElement;
  private readonly visible = signal(false);
  constructor() {
    afterRenderEffect((cleanup) => {
      if (typeof IntersectionObserver === 'undefined') return;
      const observer = new IntersectionObserver((entries) =>
        this.visible.set(entries[0].isIntersecting),
      );
      observer.observe(this.canvas);
      cleanup(() => observer.disconnect());
    });
    afterRenderEffect((cleanup) => {
      if (!this.visible()) return;
      const id = this.painting(),
        count = this.count();
      const resize = new ResizeObserver(() => draw(this.canvas, id, count));
      resize.observe(this.canvas);
      cleanup(() => resize.disconnect());
    });
  }
}
