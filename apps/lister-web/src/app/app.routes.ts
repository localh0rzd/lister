import type { Route } from '@angular/router';
import { adminGuard, signedInGuard } from '@lister/web/data-access-auth';
import { startPageGuard } from './start-page.guard';

export const appRoutes: Route[] = [
  // Sign-in, first-run setup, registration and the forced password change: open to people who aren't signed in.
  {
    path: 'sign-in',
    loadChildren: () =>
      import('@lister/web/feature-auth').then((m) => m.signInRoutes),
  },
  {
    path: 'setup',
    loadChildren: () =>
      import('@lister/web/feature-auth').then((m) => m.setupRoutes),
  },
  {
    path: 'register',
    loadChildren: () =>
      import('@lister/web/feature-auth').then((m) => m.registerRoutes),
  },
  {
    path: 'change-password',
    loadChildren: () =>
      import('@lister/web/feature-auth').then((m) => m.changePasswordRoutes),
  },
  // Everything else needs a session. An expired one keeps the app usable offline (the guard
  // falls back to the last known user) and the sync badge asks for sign-in.
  {
    path: '',
    canActivate: [signedInGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        canActivate: [startPageGuard],
        children: [],
      },
      {
        path: 'lists',
        loadChildren: () =>
          import('@lister/web/feature-lists').then((m) => m.listsRoutes),
      },
      {
        path: 'runs',
        loadChildren: () =>
          import('@lister/web/feature-runs').then((m) => m.runsRoutes),
      },
      // The old addresses of the profile and user administration (D19).
      { path: 'space/profile', redirectTo: 'settings/profile' },
      { path: 'space/users', redirectTo: 'settings/users' },
      {
        path: 'space',
        loadChildren: () =>
          import('@lister/web/feature-space').then((m) => m.spaceRoutes),
      },
      {
        path: 'settings',
        children: [
          {
            path: 'profile',
            loadChildren: () =>
              import('@lister/web/feature-auth').then((m) => m.profileRoutes),
          },
          {
            path: 'users',
            canActivateChild: [adminGuard],
            loadChildren: () =>
              import('@lister/web/feature-admin').then((m) => m.adminRoutes),
          },
          {
            path: '',
            loadChildren: () =>
              import('@lister/web/feature-settings').then(
                (m) => m.settingsRoutes,
              ),
          },
        ],
      },
      { path: '**', redirectTo: 'lists' },
    ],
  },
];
