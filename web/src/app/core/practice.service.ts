import { Injectable, inject } from '@angular/core';
import { ReaderState } from './models';
import { firstValueFrom, Subject } from 'rxjs';
import { ApiService } from './api.service';

export function localDate(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface NewPractice {
  id: string;
  date: string;
}

@Injectable({ providedIn: 'root' })
export class PracticeService {
  private readonly api = inject(ApiService);
  // A final page save can finish after the library has begun loading.
  readonly readerSaved = new Subject<Pick<ReaderState, 'pieceId' | 'lastPage' | 'updatedAt'>>();
  private pending?: Promise<NewPractice | null>;

  // Keep the request alive across route changes. Only a 201 earns a reward.
  opened(id: string): () => void {
    const date = localDate();
    const record = async () => firstValueFrom(this.api.recordPractice(id, date));
    const attempt = record();
    // Handle a failure immediately even if the reader stays open for hours.
    void attempt.catch(() => {});
    return () => {
      this.pending = attempt.catch(record).then(
        (created) => (created ? { id, date } : null),
        () => null,
      );
    };
  }

  take() {
    const pending = this.pending;
    this.pending = undefined;
    return pending ?? null;
  }
}
