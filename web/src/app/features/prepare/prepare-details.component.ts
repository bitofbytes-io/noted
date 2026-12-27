import { ComposerFieldComponent } from '../composers/composer-field.component';
import { chosenIMSLPWork, imslpFileMatch } from './prepare-imslp';
import { computed, Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PrepareStore } from './prepare.store';

/** The Details step: the piece's metadata form and a last look at the first page. */
@Component({
  selector: 'section[appPrepareDetails]',
  imports: [FormsModule, ComposerFieldComponent],
  templateUrl: './prepare-details.component.html',
  styleUrl: './prepare-details.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { class: 'details' },
})
export class PrepareDetailsComponent {
  protected readonly store = inject(PrepareStore);
  protected readonly editionNotes = computed(() => {
    const d = this.store.draft();
    const work = chosenIMSLPWork(d);
    if (!d || !work) return [];
    const used = new Set(d.manifest.pages.map((p) => p.sourceId));
    return d.sources
      .filter((s) => s.mime === 'application/pdf' && used.has(s.id))
      .map((s) => {
        const match = imslpFileMatch(s.filename, work);
        return [s.filename, match, 'Check it is an edition of the chosen work.']
          .filter(Boolean)
          .join(' ');
      });
  });
}
