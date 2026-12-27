import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import { ReaderState } from './models';

@Injectable({ providedIn: 'root' })
export class ReaderSaveEvents {
  // A final page save can finish after the library has begun loading.
  readonly readerSaved = new Subject<Pick<ReaderState, 'pieceId' | 'lastPage' | 'updatedAt'>>();
}
