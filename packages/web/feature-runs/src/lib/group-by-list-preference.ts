import { Service, signal } from '@angular/core';

const KEY = 'lister.runs.groupByList';

/** Whether a run's items are grouped under the lists they came from (D33), remembered on this device. */
@Service()
export class GroupByListPreference {
  readonly on = signal(read());

  set(on: boolean): void {
    this.on.set(on);
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      // Storage blocked: it holds for this visit only.
    }
  }
}

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}
