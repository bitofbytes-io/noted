import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideX } from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { Session, ShortcutToken, ShortcutTokenCreated } from '../../core/models';
import { formatDay, lastUsedText } from './library.utils';

/** The Send to Noted section: no token, a token just created (shown once), or an active one. */
type ShortcutState = 'loading' | 'none' | 'created' | 'active';

/** The account dialog: who is signed in, and Send to Noted for this iPad. */
@Component({
  selector: 'app-library-account',
  imports: [LucideX, RouterLink],
  templateUrl: './library-account.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './library-account.component.scss',
})
export class LibraryAccountComponent implements OnDestroy {
  private readonly api = inject(ApiService);
  readonly session = input<Session | null>(null);
  readonly signingOut = input(false);
  readonly signOut = output<void>();
  private readonly account = viewChild<ElementRef<HTMLDialogElement>>('account');
  private readonly tokenText = viewChild<ElementRef<HTMLElement>>('tokenText');
  protected readonly shortcut = signal<ShortcutToken | null>(null);
  /** The plaintext token lives only here, from creation until the dialog closes. */
  protected readonly createdToken = signal<ShortcutTokenCreated | null>(null);
  protected readonly confirming = signal<'replace' | 'off' | null>(null);
  protected readonly shortcutBusy = signal(false);
  protected readonly shortcutError = signal('');
  protected readonly copyNote = signal('');
  protected readonly shortcutState = computed<ShortcutState>(() => {
    if (this.createdToken()) return 'created';
    const token = this.shortcut();
    if (!token) return 'loading';
    return token.active ? 'active' : 'none';
  });
  protected readonly shortcutStatus = computed(() => {
    const token = this.shortcut();
    if (!token?.active || !token.createdAt) return '';
    return `Set up on ${formatDay(token.createdAt)} · last used ${lastUsedText(token.lastUsedAt)}`;
  });
  private copyTimer?: number;
  /** Drops a status read once the dialog opens, closes, or a shortcut write starts. */
  private accountVisit = 0;
  /** Completed shortcut writes. A status read that started before one must not replace it. */
  private shortcutWrites = 0;

  ngOnDestroy(): void {
    if (this.copyTimer) window.clearTimeout(this.copyTimer);
  }

  open(): void {
    this.accountVisit++;
    this.confirming.set(null);
    this.shortcutError.set('');
    this.copyNote.set('');
    this.account()?.nativeElement.showModal();
    void this.loadShortcut(this.accountVisit);
  }

  protected close(): void {
    this.account()?.nativeElement.close();
  }

  /** Runs on every close, including Escape: the token is never shown again. */
  protected closed(): void {
    this.accountVisit++;
    this.createdToken.set(null);
    this.confirming.set(null);
    this.copyNote.set('');
    if (this.copyTimer) window.clearTimeout(this.copyTimer);
  }

  /** Creates the token, or replaces the current one after its inline confirm. */
  async createShortcut(): Promise<void> {
    if (this.shortcutBusy()) return;
    this.shortcutBusy.set(true);
    this.shortcutError.set('');
    const visit = ++this.accountVisit;
    try {
      const created = await firstValueFrom(this.api.createShortcutToken());
      this.shortcut.set({ active: true, createdAt: created.createdAt, lastUsedAt: null });
      this.shortcutWrites++;
      // A dialog closed meanwhile never shows the token; Replace issues another.
      if (visit !== this.accountVisit) return;
      this.createdToken.set(created);
      this.confirming.set(null);
      this.copyNote.set('');
    } catch (error) {
      this.shortcutError.set(errorMessage(error));
    } finally {
      this.shortcutBusy.set(false);
    }
  }

  protected async turnOffShortcut(): Promise<void> {
    if (this.shortcutBusy()) return;
    this.shortcutBusy.set(true);
    this.shortcutError.set('');
    const visit = ++this.accountVisit;
    try {
      await firstValueFrom(this.api.deleteShortcutToken(), { defaultValue: undefined });
      this.shortcut.set({ active: false, createdAt: null, lastUsedAt: null });
      this.shortcutWrites++;
      if (visit === this.accountVisit) this.confirming.set(null);
    } catch (error) {
      this.shortcutError.set(errorMessage(error));
    } finally {
      this.shortcutBusy.set(false);
    }
  }

  /** Copies the token; where the clipboard is refused, selects it for a manual copy. */
  protected async copyToken(): Promise<void> {
    const token = this.createdToken()?.token;
    if (!token) return;
    if (this.copyTimer) window.clearTimeout(this.copyTimer);
    try {
      if (!navigator.clipboard) throw Error('Clipboard unavailable');
      await navigator.clipboard.writeText(token);
      this.copyNote.set('Copied');
      this.copyTimer = window.setTimeout(() => this.copyNote.set(''), 2000);
    } catch {
      const text = this.tokenText()?.nativeElement;
      const selection = window.getSelection();
      if (text && selection) {
        selection.removeAllRanges();
        selection.selectAllChildren(text);
      }
      this.copyNote.set('The token is selected. Copy it from the menu.');
    }
  }

  private async loadShortcut(visit: number): Promise<void> {
    const writes = this.shortcutWrites;
    try {
      const token = await firstValueFrom(this.api.shortcutToken());
      if (visit === this.accountVisit && writes === this.shortcutWrites) this.shortcut.set(token);
    } catch (error) {
      if (visit === this.accountVisit && writes === this.shortcutWrites) {
        this.shortcutError.set(errorMessage(error));
      }
    }
  }
}
