# Assistant notice dismissal acceptance

2026-11-27, macOS, browser extension 0.12.22. Native helper unchanged.

The source-navigation banner now has a small close button. The same presentation applies to operation results and remote synchronization notices. Dismissal preserves the underlying error/connection state, quotes, draft and reading anchor. Unchanged polling and locale updates do not reopen a dismissed notice; a new explicit action or a changed semantic state can show a new result.

## Automated checks

- TypeScript, 56 frontend test files / 1,018 cases and the production build passed.
- Eight new panel cases cover deleted/ambiguous/unavailable source, unavailable answer quotes, repeated failures and fresh retries, synchronization admission, reading-anchor preservation, and successful copy/panel moves after dismissing an old error. The panel suite now has 104 cases.
- No backend or permissions changes. Native tests were not rerun for this browser-only change.

## Chrome synthetic page

The local integration page uses the real content script with a simulated host and synthetic manuscript. No model call or personal document was submitted.

- `?quote-return=1&notice-test=1&theme=dark`: reproduced the exact “The quoted passage is no longer present in this file.” message. Its close button is visible beside the text; dismissing leaves the historical quote and typed draft intact. English-to-Chinese and dark-to-light changes keep it hidden. A new Go to source attempt shows the new failure; Enter dismisses it and returns focus to the composer.
- `?codex-history=1&codex-sync-pending=1&theme=dark`: dismissed the waiting-for-other-page notice while Send remained disabled. Releasing the synthetic other page allowed normal polling to re-enable Send and preserved the draft.
- `?codex-reject=1&theme=dark`: a rejected synthetic send leaves the draft and a dismissible error. Dismissal hides it; an explicit retry shows its new failure with a close button again.
- The first notice fixture used an incorrect selection end offset and was rejected by protocol validation. Its end offset now derives from the synthetic text length; the browser checks above were run after rebuilding and reloading that fixture.

## Other notice surfaces

Cache warnings already support single-occurrence dismissal. History loading failures have Retry and a leaveable history view; queued failures have edit/remove controls. Preview overlays dismiss through their normal focus lifecycle, Settings has its existing close control, and the extension-update tooltip supports Escape/leave. These mechanisms were inspected without expanding this change into unrelated UI redesign.

## Live installation boundary

The existing Overleaf page still showed the old source-navigation notice without a close button when inspected. Verification of the updated real-page UI awaits reloading the unpacked extension. The page was not refreshed, edited or used to send a question during this check.

The interaction follows Modern Web Guidance's content-first-noise-reduction rule: “Don't move content while the user reads.” Dismissal runs through the panel's viewport-preservation logic; the close control stays outside scrollable error text.
