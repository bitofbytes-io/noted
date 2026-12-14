import {
  Component,
  ElementRef,
  Injector,
  ViewChild,
  afterNextRender,
  inject,
  output,
  ChangeDetectionStrategy,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideExternalLink } from '@lucide/angular';
import { errorMessage } from '../../core/api.service';
import { IMSLPWork } from '../../core/models';
import { chosenIMSLPWork, imslpProvenance, prefillIMSLPField } from './prepare-imslp';
import { PrepareStore } from './prepare.store';

/**
 * The IMSLP source panel: live work search, the chosen work, and the drop target
 * for the PDF downloaded from IMSLP. Its search state lives in the store's
 * `ImslpSearch`, so it survives the panel closing.
 */
@Component({
  selector: 'article[appPrepareImslp]',
  imports: [FormsModule, LucideExternalLink],
  templateUrl: './prepare-imslp.component.html',
  styleUrl: './prepare-imslp.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  host: {
    '[class.drop-hot]': 'imslp.dropHot()',
    '(dragover)': 'dragOver($event)',
    '(dragleave)': 'dragLeave($event)',
    '(drop)': 'drop($event)',
  },
})
export class PrepareImslpComponent {
  protected readonly store = inject(PrepareStore);
  private readonly injector = inject(Injector);
  readonly imslp = this.store.imslp;
  /** Add downloaded PDF opens the page's shared PDF file input. */
  readonly addPdf = output<void>();
  @ViewChild('imslpSearchInput') imslpSearchInput?: ElementRef<HTMLInputElement>;

  /** The work whose link the draft holds, parsed the same way as a pasted link. */
  get chosenWork(): IMSLPWork | null {
    return chosenIMSLPWork(this.store.draft());
  }

  /** The provenance line appears only for fields IMSLP filled and nobody edited since. */
  get provenance(): string {
    return imslpProvenance(this.store.draft());
  }

  /** One tap stores the link, prefills details and opens the work on IMSLP. */
  async selectWork(work: IMSLPWork) {
    const store = this.store;
    if (
      !store.draft() ||
      store.busy() ||
      store.finalizing() ||
      this.imslp.resultsStale() ||
      !this.imslp.results().includes(work)
    )
      return;
    this.imslp.link = work.url;
    const d = store.draft()!;
    d.metadata.sourceUrl = work.url;
    prefillIMSLPField(d, 'title', work.title);
    prefillIMSLPField(d, 'composer', work.composer);
    store.draft.update((current) =>
      current
        ? {
            ...current,
            metadata: { ...current.metadata },
            imslpAutoFill: { ...current.imslpAutoFill },
          }
        : null,
    );
    store.mark();
    this.imslp.changing.set(false);
    this.imslp.opened.set(true);
    // Still inside the click handler, so iPad Safari treats it as a user gesture.
    window.open(work.url, '_blank', 'noopener,noreferrer');
    try {
      await store.persist();
    } catch (e) {
      store.error.set(errorMessage(e));
    }
  }

  changeWork() {
    this.imslp.changing.set(true);
    afterNextRender(() => this.imslpSearchInput?.nativeElement.focus(), {
      injector: this.injector,
    });
  }

  async openLink() {
    try {
      const url = this.store.applyIMSLP();
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer');
        this.imslp.changing.set(false);
        this.imslp.opened.set(true);
      }
      await this.store.persist();
    } catch (e) {
      this.store.error.set(errorMessage(e));
    }
  }

  dragOver(event: DragEvent) {
    if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = this.store.busy() ? 'none' : 'copy';
    this.imslp.dropHot.set(!this.store.busy());
  }

  dragLeave(event: DragEvent) {
    const panel = event.currentTarget as HTMLElement | null;
    if (event.relatedTarget instanceof Node && panel?.contains(event.relatedTarget)) return;
    this.imslp.dropHot.set(false);
  }

  async drop(event: DragEvent) {
    event.preventDefault();
    this.imslp.dropHot.set(false);
    if (this.store.busy()) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    const pdfs = files.filter(
      (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name),
    );
    await this.store.transfer.uploadFiles(pdfs);
    // uploadFiles clears earlier errors, so the skipped-file note is added afterwards.
    if (pdfs.length < files.length) {
      const warning = 'Only PDF files can be dropped here.';
      const error = this.store.error;
      error.set(error() ? `${error()} ${warning}` : warning);
    }
  }
}
