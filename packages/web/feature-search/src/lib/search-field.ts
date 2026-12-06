import {
  Component,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  Injector,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import {
  MatAutocomplete,
  MatAutocompleteTrigger,
  MatOptgroup,
  MatOption,
  type MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatFormField, MatPrefix } from '@angular/material/form-field';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';
import { search } from '@lister/shared/domain';
import {
  CurrentSpace,
  Repositories,
  valueOf,
} from '@lister/web/data-access-local-db';

/**
 * The search field of the app bar (D25): finds lists, items (with their list) and active runs of
 * the current space as you type, from the local database, grouped. Choosing a result opens its
 * page. `/` focuses the field from anywhere outside a text field, arrows and Enter choose, and
 * Escape clears it.
 *
 * `compact` (phones) shows only a search icon button; it opens a full-width search view — the
 * bar turns into the field with a back arrow — that the arrow, Escape or a chosen result closes,
 * returning the focus to the button; any other navigation closes it too.
 */
@Component({
  selector: 'lister-search-field',
  imports: [
    MatAutocomplete,
    MatAutocompleteTrigger,
    MatFormField,
    MatIcon,
    MatIconButton,
    MatInput,
    MatOptgroup,
    MatOption,
    MatPrefix,
  ],
  templateUrl: './search-field.html',
  styleUrl: './search-field.scss',
  host: {
    role: 'search',
    '[class.compact]': 'compact()',
    '(document:keydown)': 'focusOnSlash($event)',
  },
})
export class SearchField {
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly space = inject(CurrentSpace);
  /** Phone layout: an icon button that opens the field as a full-width search view. */
  readonly compact = input(false);
  /** The compact search view is showing. */
  protected readonly searching = signal(false);
  private readonly text = signal('');
  /**
   * The space to search, only while something is typed. A `computed`, so further typing (which
   * keeps the value) does not restart the live query.
   */
  private readonly searchedSpace = computed(() =>
    this.text().trim() ? this.space.id() : undefined,
  );
  private readonly data = inject(Repositories).searchDataOfSpace(
    this.searchedSpace,
  );
  private readonly trigger = viewChild.required(MatAutocompleteTrigger);
  private readonly field =
    viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly opener = viewChild('opener', {
    read: ElementRef<HTMLElement>,
  });

  protected readonly results = computed(() => {
    const data = valueOf(this.data());
    return data ? search(data, this.text()) : undefined;
  });
  /** Typed text that nothing matches (not while the database is still answering). */
  protected readonly nothing = computed(() => {
    const found = this.results();
    return (
      !!found &&
      found.lists.length + found.items.length + found.runs.length === 0
    );
  });

  constructor() {
    // Clearing from here (Escape, a chosen result) goes through the trigger, which would else
    // keep what was chosen as its value.
    afterRenderEffect(() => {
      if (this.text() === '' && this.field().nativeElement.value !== '') {
        this.trigger().writeValue('');
      }
    });
    // Leaving the page (the browser's or the system's Back, the navigation bar) closes the
    // compact search view too; the focus stays where that navigation put it.
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationStart),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.close(false));
  }

  protected typed(event: Event): void {
    this.text.set((event.target as HTMLInputElement).value);
  }

  /** Escape: clears the field, and in the compact layout closes the search view. */
  protected clear(): void {
    this.text.set('');
    this.close();
  }

  protected show(): void {
    this.searching.set(true);
    afterNextRender(() => this.field().nativeElement.focus(), {
      injector: this.injector,
    });
  }

  /** Closes the compact search view, and returns the focus to its button unless told not to. */
  protected close(restoreFocus = true): void {
    if (!this.searching()) return;
    this.text.set('');
    this.searching.set(false);
    if (!restoreFocus) return;
    afterNextRender(() => this.opener()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }

  protected open(event: MatAutocompleteSelectedEvent): void {
    const link: string[] = event.option.value;
    this.text.set('');
    // Material puts the focus back on the input right after this event, so move it afterwards:
    // to the search button of the compact layout, else away (leaving the keyboard of a phone
    // behind: the chosen page is what the user wants to see).
    if (this.searching()) {
      this.close();
    } else {
      afterNextRender(() => this.field().nativeElement.blur(), {
        injector: this.injector,
      });
    }
    void this.router.navigate(link);
  }

  protected focusOnSlash(event: KeyboardEvent): void {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    ) {
      return;
    }
    event.preventDefault();
    if (this.compact()) this.show();
    else this.field().nativeElement.focus();
  }
}
