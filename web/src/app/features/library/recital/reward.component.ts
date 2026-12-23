import { Component, ElementRef, afterRenderEffect, inject, input, untracked } from '@angular/core';
import { NewPractice } from '../../../core/practice.service';
import { LibraryStore } from '../library.store';
import { PosterComponent } from './poster.component';
import { draw } from './painting-canvas';
import { progress, STROKES } from './painting';
import { daysSince, readiness } from './readiness';

const RETURN = 2100;
const JOIN = RETURN + 850;

@Component({
  selector: 'app-practice-reward',
  host: { 'aria-hidden': 'true' },
  template: '<div></div><figure><canvas></canvas><figcaption></figcaption></figure>',
  styles: `
    :host {
      position: fixed;
      inset: 0;
      z-index: 40;
      pointer-events: none;
    }
    div {
      position: absolute;
      inset: 0;
      background: #111;
      opacity: 0;
    }
    figure {
      position: absolute;
      top: 0;
      left: 0;
      margin: 0;
      transform-origin: 0 0;
      opacity: 0;
    }
    canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
    figcaption {
      margin-top: 16px;
      color: white;
      font-size: clamp(18px, 4vw, 26px);
      font-weight: 800;
      letter-spacing: -0.02em;
    }
  `,
})
export class RewardComponent {
  readonly poster = input.required<PosterComponent>();
  private readonly store = inject(LibraryStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private stop?: () => void;

  constructor() {
    afterRenderEffect(() => {
      const event = this.store.newPractice();
      if (!event || this.store.loading()) return;
      this.store.newPractice.set(null);
      untracked(() => this.play(event));
    });
  }

  ngOnDestroy() {
    this.stop?.();
  }

  private play({ id, date }: NewPractice) {
    this.stop?.();
    const piece = this.store.allPieces().find((item) => item.id === id);
    if (!piece?.practiceDays?.includes(date) || !piece.practiceCount) return;
    const poster = this.poster();
    const before = readiness(
      piece.practiceDays
        .filter((day) => day !== date)
        .map((day) => daysSince(day, this.store.today())),
    );
    const joining = !before.ready && this.store.ready().some((item) => item.id === id);
    const narrow = window.innerWidth <= 900;
    if (!this.host.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (joining && narrow) poster.expanded.set(true);
      return;
    }

    const root = this.host.closest('.library-page')!;
    const matching = (key: string) =>
      [...root.querySelectorAll<HTMLElement>('[data-' + key + ']')].find(
        (el) => el.dataset[key] === id,
      );
    const row = matching('row'),
      tile = matching('tile'),
      entry = matching('poster');
    const bounds = root.querySelector('main')!.getBoundingClientRect();
    const visible = (element?: HTMLElement) => {
      if (!element) return false;
      const box = element.getBoundingClientRect();
      return (
        box.width &&
        box.top >= bounds.top &&
        box.bottom <= bounds.bottom &&
        box.left >= bounds.left &&
        box.right <= bounds.right
      );
    };
    // Keep the restored reading position whenever a source is already on screen.
    const source = visible(tile)
      ? tile
      : visible(row)
        ? row
        : entry?.offsetWidth
          ? entry
          : (row ?? tile);
    if (source && !visible(source)) source.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const origin =
      source?.querySelector('canvas,app-rings') ?? source ?? root.querySelector('aside')!;
    const box = origin.getBoundingClientRect();
    const side = Math.min(440, innerWidth * 0.7, innerHeight * 0.6);
    const scale = Math.min(box.width, box.height) / side;
    const start = 'translate(' + box.left + 'px,' + box.top + 'px) scale(' + scale + ')';
    const center =
      'translate(' + (innerWidth - side) / 2 + 'px,' + ((innerHeight - side) / 2 - 24) + 'px)';
    const frame = this.host.querySelector('figure')!;
    const canvas = this.host.querySelector('canvas')!;
    const caption = this.host.querySelector('figcaption')!;
    frame.style.width = frame.style.height = side + 'px';
    const count = piece.practiceCount;
    const { index, strokes } = progress(count);
    caption.textContent =
      (index ? 'Painting ' + (index + 1) + ', stroke ' : 'Stroke ') + strokes + ' of ' + STROKES;
    draw(canvas, id, count, 0, side);
    if (joining) poster.joining.set(id);
    const animations: Animation[] = [];
    const animate = (
      el: Element,
      frames: Keyframe[],
      timing: number | KeyframeAnimationOptions = RETURN,
    ) => animations.push(el.animate(frames, timing));
    animate(this.host.querySelector('div')!, [
      { opacity: 0 },
      { opacity: 0.72, offset: 0.19 },
      { opacity: 0.72, offset: 0.8 },
      { opacity: 0 },
    ]);
    animate(caption, [
      { opacity: 0 },
      { opacity: 0, offset: 0.24 },
      { opacity: 1, offset: 0.4 },
      { opacity: 1, offset: 0.76 },
      { opacity: 0, offset: 0.82 },
      { opacity: 0 },
    ]);
    animate(frame, [
      { transform: start, opacity: 0, easing: 'cubic-bezier(.3,0,.1,1)' },
      { transform: center, opacity: 1, offset: 400 / RETURN },
      { transform: center, opacity: 1, offset: 1700 / RETURN, easing: 'cubic-bezier(.5,0,.2,1)' },
      { transform: start, opacity: 0 },
    ]);
    for (const el of [row, tile]) {
      el?.querySelectorAll('.ink').forEach((arc, i) => {
        const old = 100 * (1 - Math.max(0, Math.min(1, before.rings - i)));
        animate(
          arc,
          [
            { strokeDashoffset: String(old) },
            { strokeDashoffset: arc.getAttribute('stroke-dashoffset')! },
          ],
          { delay: RETURN, duration: 900, fill: 'backwards', easing: 'ease-out' },
        );
      });
    }
    const started = performance.now();
    let raf = 0;
    const stroke = (now: number) => {
      const part = Math.min(1, Math.max(0, (now - started - 500) / 850));
      draw(canvas, id, count, 1 - (1 - part) ** 2, side);
      if (part < 1) raf = requestAnimationFrame(stroke);
    };
    const begin = setTimeout(() => (raf = requestAnimationFrame(stroke)), 500);
    const reveal = setTimeout(() => {
      if (!joining) return;
      poster.joining.set('');
      if (narrow) poster.expanded.set(true);
      raf = requestAnimationFrame(() => {
        const button = matching('poster');
        if (!button) return;
        // Reveal the heading too when the complete compact poster fits.
        const panel = button.closest('aside');
        const target = narrow && panel && panel.clientHeight <= bounds.height ? panel : button;
        target.scrollIntoView({ block: 'nearest' });
        animate(
          button,
          [
            { transform: 'translateX(30%)', opacity: 0, backgroundColor: 'white', color: '#111' },
            {
              transform: 'translateX(0)',
              opacity: 1,
              offset: 0.4,
              backgroundColor: 'white',
              color: '#111',
            },
            { backgroundColor: 'transparent', color: 'white' },
          ],
          800,
        );
      });
    }, JOIN);
    const events = new AbortController();
    const end = () => {
      events.abort();
      clearTimeout(begin);
      clearTimeout(reveal);
      clearTimeout(finish);
      cancelAnimationFrame(raf);
      animations.forEach((animation) => animation.cancel());
      poster.joining.set('');
      this.stop = undefined;
    };
    const finish = setTimeout(end, joining ? JOIN + 850 : RETURN + 950);
    this.stop = end;
    for (const type of ['pointerdown', 'keydown', 'resize', 'wheel'])
      window.addEventListener(type, end, { capture: true, passive: true, signal: events.signal });
  }
}
