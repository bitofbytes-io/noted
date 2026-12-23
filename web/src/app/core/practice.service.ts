import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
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

  async take(): Promise<NewPractice | null> {
    const pending = this.pending;
    this.pending = undefined;
    if (!pending) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        pending,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 2000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
