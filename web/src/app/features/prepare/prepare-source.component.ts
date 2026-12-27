import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { LibraryIconComponent } from '../library/library-icon.component';
import { draftDescription, hasDraftContent } from '../../core/import-drafts';
import { toSignal } from '@angular/core/rxjs-interop';
import { map, catchError, of } from 'rxjs';
import { PrepareImslpComponent } from './prepare-imslp.component';
import { PrepareStore } from './prepare.store';

/** The Source step: choose where the score comes from, or hand off to the IMSLP panel. */
@Component({
  selector: 'app-prepare-source',
  imports: [PrepareImslpComponent, LibraryIconComponent],
  templateUrl: './prepare-source.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './prepare-source.component.scss',
})
export class PrepareSourceComponent {
  protected readonly store = inject(PrepareStore);
  protected readonly draftDescription = draftDescription;
  protected readonly others = toSignal(
    this.store.api.imports().pipe(
      map((drafts) => drafts.filter((d) => d.id !== this.store.draft()?.id && hasDraftContent(d))),
      catchError(() => of([])),
    ),
    { initialValue: [] },
  );
  protected readonly choices = [
    {
      icon: 'camera',
      kind: 'photos',
      title: 'Photograph your book',
      note: 'One photo per page. You trim the edges next.',
    },
    {
      icon: 'file',
      kind: 'pdf',
      title: 'Choose a PDF',
      note: 'From Files, or drop one anywhere on this page.',
    },
    {
      icon: 'globe',
      kind: 'imslp',
      title: 'Find it on IMSLP',
      note: 'Pick an edition there, then add it here.',
    },
  ] as const;
}
