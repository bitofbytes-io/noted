import { Component, ElementRef, inject, input, output, computed } from '@angular/core';
import { PieceSummary } from '../../core/models';
import { libraryElement, libraryPieceRows, librarySearchInput } from './library-dom';
import { LibraryIconComponent } from './library-icon.component';
import { LibraryStore } from './library.store';
import { matchParts } from './library.utils';
import { MatchPartsPipe } from './match-parts.pipe';

@Component({
  selector: 'app-library-list-item',
  imports: [LibraryIconComponent, MatchPartsPipe],
  templateUrl: './library-list-item.component.html',
  styleUrl: './library-list-item.component.scss',
})
export class LibraryListItemComponent {
  protected readonly store = inject(LibraryStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly piece = input.required<PieceSummary>();
  readonly opened = output<PieceSummary>();
  readonly details = output<PieceSummary>();
  protected readonly query = this.store.query;
  protected readonly subtitle = computed(() => {
    const p = this.piece();
    const alias =
      this.store.searching() &&
      p.aliases &&
      matchParts(p.aliases, this.query()).some((part) => part.mark);
    return alias ? p.aliases : p.opus || p.musicKey;
  });
  /** Up and Down move between rows, Up from the first back to the search; Escape clears it. */
  protected rowKey(event: KeyboardEvent): void {
    const root = libraryElement(this.host.nativeElement);
    const rows = libraryPieceRows(root);
    const at = rows.indexOf(event.currentTarget as HTMLElement);
    let next: HTMLElement | undefined;
    if (event.key === 'ArrowDown') {
      next = rows[at + 1];
    } else if (event.key === 'ArrowUp') {
      next = at > 0 ? rows[at - 1] : (librarySearchInput(root) ?? undefined);
    } else if (event.key === 'Escape') {
      this.store.query.set('');
      const input = librarySearchInput(root);
      if (input) input.value = '';
      next = input ?? undefined;
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
  }
}
