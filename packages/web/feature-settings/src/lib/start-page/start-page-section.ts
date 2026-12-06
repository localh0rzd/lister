import { Component, computed, inject } from '@angular/core';
import { MatFormField, MatHint, MatLabel } from '@angular/material/form-field';
import { MatOption, MatSelect } from '@angular/material/select';
import {
  CurrentSpace,
  Repositories,
  valueOf,
} from '@lister/web/data-access-local-db';
import { StartPage } from '@lister/web/util-start-page';

const RUN_PREFIX = 'run:';

/** "Start page" in Settings › Appearance (D31): Lists, Runs or one of the space's active runs. */
@Component({
  selector: 'lister-start-page-section',
  imports: [MatFormField, MatHint, MatLabel, MatSelect, MatOption],
  templateUrl: './start-page-section.html',
  styleUrl: './start-page-section.scss',
})
export class StartPageSection {
  private readonly startPage = inject(StartPage);
  private readonly space = inject(CurrentSpace);
  private readonly activeRuns = inject(Repositories).activeRunsOfSpace(
    this.space.id,
  );

  /** The space's active runs, kept ones first. */
  protected readonly runs = computed(() =>
    (valueOf(this.activeRuns()) ?? []).map(({ run }) => ({
      id: run.id,
      title: run.title,
    })),
  );

  /**
   * A chosen run that is gone (or in another space) shows as Runs: that is where the app opens.
   * Only decided once the runs have loaded, so a chosen run never shows as Runs for a moment.
   */
  protected readonly selected = computed(() => {
    const choice = this.startPage.choice();
    if (typeof choice === 'string') return choice;
    const value = `${RUN_PREFIX}${choice.run}`;
    if (this.activeRuns().status === 'loading') return value;
    return this.runs().some((run) => run.id === choice.run) ? value : 'runs';
  });

  protected choose(value: string): void {
    this.startPage.setChoice(
      value.startsWith(RUN_PREFIX)
        ? { run: value.slice(RUN_PREFIX.length) }
        : value === 'runs'
          ? 'runs'
          : 'lists',
    );
  }
}
