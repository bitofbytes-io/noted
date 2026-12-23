import {
  Component,
  Injector,
  ElementRef,
  computed,
  inject,
  output,
  signal,
  viewChild,
  afterNextRender,
} from '@angular/core';
import { LucideX } from '@lucide/angular';
import { PIECE_STATUSES, PieceSummary } from '../../../core/models';
import { LibraryStore } from '../library.store';
import { playedText } from '../library.utils';
import { progress, STROKES } from './painting';
import { PaintingCanvas } from './painting-canvas';

@Component({
  selector: 'app-recital-details',
  imports: [PaintingCanvas, LucideX],
  templateUrl: './details.component.html',
  styleUrl: './details.component.scss',
})
export class DetailsComponent {
  protected readonly store = inject(LibraryStore);
  private readonly sheet = viewChild.required<ElementRef<HTMLDialogElement>>('sheet');
  readonly edit = output<PieceSummary>();
  readonly practiced = output<string>();
  readonly selected = signal('');
  protected readonly piece = computed(() =>
    this.store.allPieces().find((p) => p.id === this.selected()),
  );
  protected readonly state = computed(() => this.store.stats().get(this.selected()));
  protected readonly count = computed(() => this.piece()?.practiceCount ?? 0);
  protected readonly progress = computed(() => progress(this.count()));
  protected readonly finished = computed(() =>
    Array.from({ length: this.progress().index }, (_, i) => (i + 1) * STROKES),
  );
  protected readonly statuses = PIECE_STATUSES;
  protected readonly busy = signal(false);
  protected readonly playedText = playedText;
  protected readonly today = computed(() =>
    new Date(this.store.today() * 86400000).toISOString().slice(0, 10),
  );
  protected readonly marked = computed(
    () => this.piece()?.practiceDays?.includes(this.today()) ?? false,
  );
  protected readonly months = computed(() => {
    const today = this.today();
    const [y, m] = today.split('-').map(Number);
    const dates = this.piece()?.practiceDays ?? [];
    return Array.from({ length: 6 }, (_, i) => {
      const last = new Date(Date.UTC(y, m - i, 0));
      const prefix = last.toISOString().slice(0, 7);
      return {
        name: last.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
        length: last.getUTCDate(),
        dates: dates
          .filter((d) => d.startsWith(prefix))
          .map((date) => ({ today: date === today, x: (Number(date.slice(-2)) - 1) * 10 + 2 })),
      };
    });
  });
  private readonly injector = inject(Injector);
  open(piece: PieceSummary) {
    this.store.refreshDay();
    this.selected.set(piece.id);
    this.store.error.set('');
    afterNextRender(
      () => {
        const el = this.sheet().nativeElement;
        el.showModal();
        el.scrollTop = 0;
      },
      { injector: this.injector },
    );
  }
  outside(event: MouseEvent) {
    const el = this.sheet().nativeElement;
    if (event.target !== el) return;
    const rect = el.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      this.close();
  }
  close() {
    this.sheet().nativeElement.close();
    this.selected.set('');
  }
  async practice(piece: PieceSummary) {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      if (await this.store.togglePractice(piece)) {
        if (this.selected() === piece.id) this.close();
        this.practiced.emit(piece.id);
      }
    } finally {
      this.busy.set(false);
    }
  }
}
