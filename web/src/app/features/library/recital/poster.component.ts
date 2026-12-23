import { Component, computed, inject, output, signal } from '@angular/core';
import { PieceSummary } from '../../../core/models';
import { LibraryStore } from '../library.store';
import { dateDay } from './readiness';
@Component({
  selector: 'app-poster',
  template: ` <aside aria-labelledby="poster-heading" [class.expanded]="expanded()">
    <svg viewBox="-200 -200 400 400" aria-hidden="true">
      @for (day of week(); track $index) {
        <circle [attr.r]="day.radius" stroke="white" stroke-opacity=".17" />
        @if (day.arc) {
          <circle
            [attr.r]="day.radius"
            stroke="#111"
            [attr.transform]="'rotate(' + (-218 + $index * 17) + ')'"
            pathLength="100"
            [attr.stroke-dasharray]="day.arc + ' 100'"
          />
        }
      }
    </svg>
    <div class="content">
      <h2 id="poster-heading">Tonight you could play</h2>
      <p>
        @if (ready().length) {
          {{ ready().length }} {{ ready().length === 1 ? 'piece' : 'pieces' }}, {{ pages() }}
          {{ pages() === 1 ? 'page' : 'pages' }}
        } @else {
          Nothing is ready yet. Five recent practices earn a piece its place here.
        }
      </p>
      <button
        class="show"
        aria-controls="ready"
        [attr.aria-expanded]="expanded()"
        (click)="expanded.set(!expanded())"
      >
        {{ expanded() ? 'Hide' : 'Show all' }}
      </button>
      <div id="ready">
        <!-- Reserve the arrival slot so dismissing the reward never moves a tap target. -->
        @for (piece of store.ready(); track piece.id) {
          <button
            class="piece"
            [style.visibility]="piece.id === joining() ? 'hidden' : null"
            [attr.data-poster]="piece.id"
            (click)="opened.emit(piece)"
          >
            <strong>{{ piece.title }}</strong><span>{{ piece.composer }}</span>
          </button>
        }
      </div>
    </div>
    <div class="week">
      @if (dayCount()) {
        You practiced on {{ dayCount() }} {{ dayCount() === 1 ? 'day' : 'days' }} this week. Each
        black ring is a day.
      } @else {
        Practice today to start this week’s first ring.
      }
    </div>
  </aside>`,
  styleUrl: './poster.component.scss',
})
export class PosterComponent {
  protected readonly store = inject(LibraryStore);
  readonly opened = output<PieceSummary>();
  readonly expanded = signal(false);
  readonly joining = signal('');
  readonly ready = computed(() =>
    this.store.ready().filter((piece) => piece.id !== this.joining()),
  );
  readonly pages = computed(() =>
    this.ready().reduce((total, p) => total + (p.pdf?.pageCount ?? 0), 0),
  );
  readonly week = computed(() => {
    const today = this.store.today();
    const weekday = (today + 3) % 7;
    const counts = Array<number>(7).fill(0);
    for (const piece of this.store.allPieces())
      for (const date of piece.practiceDays ?? []) {
        const index = dateDay(date) - (today - weekday);
        if (index >= 0 && index <= weekday) counts[index]++;
      }
    return counts.map((count, index) => ({
      radius: 44 + index * 22,
      arc: count ? Math.min(82, 16 + 11 * count) : 0,
    }));
  });
  readonly dayCount = computed(() => this.week().filter((d) => d.arc).length);
}
