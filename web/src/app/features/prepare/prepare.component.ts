import {
  Component,
  afterRenderEffect,
  viewChild,
  ElementRef,
  HostListener,
  ViewChild,
  inject,
  ChangeDetectionStrategy,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LeaveGuarded } from '../../core/leave.guard';
import { PrepareAdjustmentsComponent } from './prepare-adjustments.component';
import { PrepareDetailsComponent } from './prepare-details.component';
import { PrepareFileInputsComponent } from './prepare-file-inputs.component';
import { PreparePageListComponent } from './prepare-page-list.component';
import { PreparePreviewComponent } from './prepare-preview.component';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { PrepareSourceComponent } from './prepare-source.component';
import { PrepareStore } from './prepare.store';

/**
 * The Prepare page. It frames the draft (heading, notices, footer, completion) and
 * picks the step to show; the steps and their state live in the child components
 * and the `PrepareStore` they share.
 */
@Component({
  selector: 'app-prepare',
  imports: [
    RouterLink,
    PrepareAdjustmentsComponent,
    PrepareDetailsComponent,
    PrepareFileInputsComponent,
    PreparePageListComponent,
    PreparePreviewComponent,
    PrepareSourceComponent,
  ],
  templateUrl: './prepare.component.html',
  styleUrl: './prepare.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [PrepareStore],
})
export class PrepareComponent implements LeaveGuarded {
  protected readonly store = inject(PrepareStore);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly alert = viewChild<ElementRef<HTMLElement>>('alert');

  constructor() {
    let previous = this.store.step();
    afterRenderEffect(() => {
      const step = this.store.step();
      if (step !== previous) {
        this.heading()?.nativeElement.focus({ preventScroll: true });
        document.scrollingElement?.scrollTo?.(0, 0);
        previous = step;
      }
      if (this.store.error()) this.alert()?.nativeElement.scrollIntoView?.({ block: 'nearest' });
    });
  }

  @HostListener('document:dragover', ['$event'])
  @HostListener('document:drop', ['$event'])
  onFiles(event: DragEvent) {
    if (
      this.store.step() !== 'source' ||
      this.store.completed() ||
      !Array.from(event.dataTransfer?.types ?? []).includes('Files')
    )
      return;
    event.preventDefault();
    if (event.type === 'drop') void this.store.transfer.drop(event);
  }

  @ViewChild('completionHeading') set completionHeading(
    heading: ElementRef<HTMLElement> | undefined,
  ) {
    this.store.views.completionHeading = heading;
  }

  canLeave(): Promise<boolean> {
    return this.store.canLeave();
  }

  @HostListener('window:beforeunload', ['$event'])
  warnBeforeUnload(event: BeforeUnloadEvent) {
    this.store.warnBeforeUnload(event);
  }
}

// Angular reuses the route when "Finish it" changes just the ID. Give each
// draft its own store, worker and pending saves.
@Component({
  imports: [PrepareComponent],
  template: `@for (id of [draftId()]; track id) {
    <app-prepare />
  }`,
})
export class PrepareRoute implements LeaveGuarded {
  protected readonly draftId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('draftId'))),
    { requireSync: true },
  );
  @ViewChild(PrepareComponent) page?: PrepareComponent;
  canLeave() {
    return this.page?.canLeave() ?? true;
  }
}
