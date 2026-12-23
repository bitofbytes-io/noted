import { Component, computed, input } from '@angular/core';
@Component({
  selector: 'app-rings',
  host: { 'aria-hidden': 'true' },
  template: `<svg viewBox="0 0 46 46">
    @for (arc of arcs; track $index) {
      <path [attr.d]="arc.path" />
      <path
        class="ink"
        [attr.d]="arc.path"
        pathLength="100"
        stroke-dasharray="100 101"
        [attr.stroke-dashoffset]="offsets()[$index]"
      />
    }
  </svg>`,
  styles: `
    :host {
      flex: none;
      display: block;
      width: var(--ring-size, 46px);
    }
    svg {
      display: block;
      width: 100%;
      overflow: visible;
    }
    path {
      fill: none;
      stroke: var(--ring-empty, #dfdfdb);
      stroke-width: 6.6;
    }
    .ink {
      stroke: var(--ring-ink, #111);
    }
  `,
})
export class RingsComponent {
  readonly value = input.required<number>();
  readonly arcs = Array.from({ length: 5 }, (_, i) => {
    const r = 4.6 + i * 8.8;
    return { path: `M0 ${46 - r}A${r} ${r} 0 0 1 ${r} 46` };
  });
  readonly offsets = computed(() =>
    this.arcs.map((_, i) => 100 * (1 - Math.max(0, Math.min(1, this.value() - i)))),
  );
}
