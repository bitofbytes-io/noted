import {
  Injectable,
  computed,
  inject,
  signal,
  afterNextRender,
  Injector,
  ElementRef,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService, errorMessage } from '../../../core/api.service';
import { Appearance, AppearanceChange, scenes } from '../../../core/appearance';
import { PieceSummary } from '../../../core/models';
import { LibraryStore } from '../library.store';
import { edition, generate, original, sameEdition } from './edition';

export type Panel = 'library' | 'studio' | 'scenes';

@Injectable()
export class StudioStore {
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly library = inject(LibraryStore);
  private readonly api = inject(ApiService);
  readonly all = this.library.allPieces;
  readonly panel = signal<Panel>('library');
  readonly selected = signal('');
  readonly sequence = computed(() => {
    const continued = this.library.continued();
    return continued ? [continued, ...this.library.listed()] : this.library.visible();
  });
  readonly active = computed(() => {
    const pieces = this.sequence();
    const selected = this.selected();
    const match = pieces.find((p) => p.id === selected);
    if (match || this.library.searching() || this.library.continued()) return match ?? pieces[0];
    // Returning from the reader puts the last played score on the stand without
    // changing the ordering on the shelf.
    return pieces.reduce(
      (latest, p) => ((p.lastPlayedAt ?? '') > (latest?.lastPlayedAt ?? '') ? p : latest),
      pieces[0],
    );
  });
  readonly design = computed(() => (this.active() ? edition(this.active()) : null));
  readonly sky = computed(() => scenes[this.design()?.scene ?? 'moon'][1]);
  readonly motion = signal(readSetting('motion') !== 'off');
  readonly shelf = signal(readSetting('view') !== 'list');
  readonly saving = signal(false);
  readonly failure = signal('');
  readonly past = signal<AppearanceChange[][]>([]);
  readonly future = signal<AppearanceChange[][]>([]);
  readonly customized = computed(() => this.all().some((p) => p.appearance));

  show(panel: Panel) {
    this.panel.set(panel);
  }

  preview(piece: PieceSummary) {
    this.selected.set(piece.id);
    if (this.library.searching()) this.show('studio');
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>('.stand')
          ?.scrollIntoView?.({ block: 'nearest' }),
      { injector: this.injector },
    );
  }

  cycle(direction: number) {
    const sequence = this.sequence();
    const i = sequence.indexOf(this.active());
    this.selected.set(sequence[(i + direction + sequence.length) % sequence.length].id);
  }

  toggleMotion() {
    this.motion.update((v) => !v);
    writeSetting('motion', this.motion() ? 'on' : 'off');
  }
  setShelf(shelf: boolean) {
    this.shelf.set(shelf);
    writeSetting('view', shelf ? 'shelf' : 'list');
  }

  edit(patch: Partial<Appearance>) {
    const piece = this.active();
    void this.commit([piece], (p) => ({ ...edition(p), ...patch }));
  }

  shuffle() {
    this.edit(generate(edition(this.active())));
  }

  bulk(reset: boolean) {
    const pieces = this.all();
    if (
      !window.confirm(
        (reset ? 'Restore the original covers and scenes for' : 'Shuffle the covers of') +
          ' all ' +
          pieces.length +
          ' pieces, including shelved pieces?',
      )
    )
      return;
    void this.commit(pieces, (p) => (reset ? original(p) : generate(edition(p))));
  }

  private async commit(pieces: PieceSummary[], make: (piece: PieceSummary) => Appearance) {
    const changes: AppearanceChange[] = [];
    for (const p of pieces) {
      const design = make(p);
      const before = p.appearance ?? null;
      const after = sameEdition(design, original(p)) ? null : design;
      if (before === after || (before && after && sameEdition(before, after))) continue;
      changes.push({ pieceId: p.id, before, after });
    }
    if (await this.save(changes)) {
      this.past.update((history) => [...history.slice(-29), changes]);
      this.future.set([]);
    }
  }

  async replay(undo: boolean) {
    const [from, to] = undo ? [this.past, this.future] : [this.future, this.past];
    const changes = from().at(-1);
    if (!changes) return;
    const next = undo
      ? changes.map(({ pieceId, before, after }) => ({ pieceId, before: after, after: before }))
      : changes;
    if (await this.save(next)) {
      from.update((stack) => stack.slice(0, -1));
      to.update((stack) => [...stack, changes]);
      if (changes.length === 1) this.selected.set(changes[0].pieceId);
    }
  }

  private async save(changes: AppearanceChange[]) {
    if (!changes.length || this.saving()) return false;
    this.saving.set(true);
    this.failure.set('');
    const apply = (field: 'before' | 'after') => {
      const lookup = new Map(changes.map((c) => [c.pieceId, c[field]]));
      this.all.update((pieces) =>
        pieces.map((p) => (lookup.has(p.id) ? { ...p, appearance: lookup.get(p.id) } : p)),
      );
    };
    apply('after');
    try {
      await firstValueFrom(this.api.saveAppearances(changes));
      return true;
    } catch (error) {
      apply('before');
      this.failure.set('Cover changes could not be saved. ' + errorMessage(error));
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}

// Device display preferences only. Covers belong to the authenticated library.
function readSetting(key: string) {
  try {
    return localStorage.getItem('noted.moonrise.' + key);
  } catch {
    return null;
  }
}
function writeSetting(key: string, value: string) {
  try {
    localStorage.setItem('noted.moonrise.' + key, value);
  } catch {
    /* Session only. */
  }
}
