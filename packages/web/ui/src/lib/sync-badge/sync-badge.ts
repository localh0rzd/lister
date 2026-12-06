import { Component, computed, effect, input, signal } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';

/** Online, changes usually sync within milliseconds: only changes waiting longer are shown. */
export const PENDING_GRACE_MS = 1000;
/**
 * A page starts offline until its socket connects, usually within milliseconds: "Offline" shows
 * only once the first connection has taken longer than this, so loading a page doesn't flash it.
 */
export const STARTUP_GRACE_MS = 1000;

/**
 * A small sync indicator for the app bar and rail: nothing while everything is synced,
 * otherwise "Offline" and/or "N changes not synced". Online, pending changes show only once
 * they have waited for `PENDING_GRACE_MS`, so a quick sync doesn't make the badge flash; and
 * "Offline" shows only after the first connection or `STARTUP_GRACE_MS`, so a page load doesn't.
 */
@Component({
  selector: 'lister-sync-badge',
  imports: [MatIcon, RouterLink],
  host: {
    role: 'status',
    'aria-live': 'polite',
    // The connection as it is, even while the startup grace hides "Offline" (e2e tests wait on it).
    '[attr.data-connection]':
      "signInRequired() ? 'sign-in' : online() ? 'online' : 'offline'",
  },
  templateUrl: './sync-badge.html',
  styleUrl: './sync-badge.scss',
})
export class SyncBadge {
  readonly online = input.required<boolean>();
  readonly pendingCount = input.required<number>();
  /** There is no session: shows "Sign in" (a link to the sign-in page) instead of "Offline". */
  readonly signInRequired = input(false);
  /** Where signing in leads back to (the page the user is on). */
  readonly signInReturnUrl = input<string>();
  /** Narrow places (the rail) show only the offline state and the count. */
  readonly compact = input(false);

  /** Pending changes have been waiting longer than the grace period (or we're offline). */
  private readonly overdue = signal(false);
  /** The first connection has come up (or can't: signed out), or has taken longer than `STARTUP_GRACE_MS`. */
  private readonly settled = signal(false);
  /** Offline as shown: not while the page is still making its first connection. */
  protected readonly connected = computed(
    () => this.online() || !this.settled(),
  );

  constructor() {
    effect((onCleanup) => {
      if (this.settled()) return;
      // Signed out, there is no connection to wait for.
      if (this.online() || this.signInRequired()) {
        this.settled.set(true);
        return;
      }
      const timer = setTimeout(() => this.settled.set(true), STARTUP_GRACE_MS);
      onCleanup(() => clearTimeout(timer));
    });
    effect((onCleanup) => {
      const waiting = this.pendingCount() > 0;
      if (!waiting) {
        this.overdue.set(false);
        return;
      }
      if (!this.connected() || this.overdue()) {
        this.overdue.set(true);
        return;
      }
      const timer = setTimeout(() => this.overdue.set(true), PENDING_GRACE_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  private readonly shownPending = computed(() =>
    this.overdue() ? this.pendingCount() : 0,
  );

  /** The whole sentence: "Offline", "Offline · 2 changes not synced", "1 change not synced". */
  protected readonly description = computed(() => {
    const pending = this.connected()
      ? this.shownPending()
      : this.pendingCount();
    const changes = pending === 1 ? '1 change' : `${pending} changes`;
    if (this.signInRequired())
      return pending > 0
        ? `Sign in · ${changes} not synced`
        : 'Sign in to sync';
    if (!this.connected())
      return pending > 0 ? `Offline · ${changes} not synced` : 'Offline';
    return pending > 0 ? `${changes} not synced` : '';
  });

  /** What fits: the whole sentence, or in compact mode just "Offline" or the count. */
  protected readonly label = computed(() => {
    if (!this.compact()) return this.description();
    if (this.signInRequired()) return 'Sign in';
    const pending = this.connected()
      ? this.shownPending()
      : this.pendingCount();
    return pending > 0 ? String(pending) : 'Offline';
  });
}
