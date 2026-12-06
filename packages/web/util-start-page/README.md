# web-util-start-page

The device's start page preference (D31): `StartPage.choice()` is Lists, Runs or one run, kept in
`localStorage` (`lister.start-page`) like the theme, so signing out keeps it. The guard on `/` in
`lister-web` reads it; Settings › Appearance › Start page sets it.

## Running unit tests

Run `nx test web-util-start-page` to execute the unit tests.
