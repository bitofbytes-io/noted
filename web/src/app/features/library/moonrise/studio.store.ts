import {
  Injectable,
  computed,
  inject,
  signal,
  afterNextRender,
  Injector,
  ElementRef,
} from '@angular/core';
import { cloths } from '../../../core/appearance';
import { PieceSummary } from '../../../core/models';
import { LibraryStore } from '../library.store';
import { edition } from './edition';

@Injectable()
export class StudioStore {
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly library = inject(LibraryStore);
  readonly all = this.library.allPieces;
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
  readonly sky = computed(
    () => `color-mix(in srgb, ${cloths[this.design()?.cloth ?? 'peacock'][1]} 60%, #081417)`,
  );
  readonly shelf = signal(readSetting('view') !== 'list');
  preview(piece: PieceSummary) {
    this.selected.set(piece.id);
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

  setShelf(shelf: boolean) {
    this.shelf.set(shelf);
    writeSetting('view', shelf ? 'shelf' : 'list');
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
