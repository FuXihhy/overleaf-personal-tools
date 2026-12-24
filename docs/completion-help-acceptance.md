# Compact completion help acceptance — 0.12.23

Date: 2026-11-27. Platform: macOS Chrome, local synthetic project with real CodeMirror and the extension bundle. No manuscript edits or model requests were made.

## Cause and scope

The command parser retains complete macro bodies as command descriptions. The editor bridge previously passed those descriptions directly to CodeMirror as help strings; the native help panel preserves line breaks and has no height cap. Earlier source-label styling only targeted completion rows. The full definition of a document command could therefore occupy most of the editor.

Help now uses a lazily created extension-owned DOM node. Its signature and description have separate display budgets, while original definitions and insertion templates remain intact. CSS targets only this node and its owning help panel; CodeMirror continues to handle placement, selection, accessibility associations and keyboard actions. An inner width cap remains effective when CodeMirror writes its own inline maximum width.

## Checks completed

- TypeScript, 57 test files / 1,025 tests, and the production build passed via `npm run check`.
- New regressions cover long multiline and unbroken definitions, long optional argument defaults, full definition retention, actual complete snippet insertion, Tab navigation, Undo, inert markup text, malformed optional metadata, and localized preview support status.
- Chrome local fixture: long synthetic `maketitle` help measured 340 × 147.7 CSS pixels at a 1470 × 745 viewport, with the body interface font at 13px. Its displayed description was 200 characters.
- Moving to synthetic `massiveword` produced 340 × 106.1 pixels and no horizontal overflow. Moving onward to `matrixel` showed its short signature and description; Tab inserted the parameter template and Undo restored the typed prefix.
- Code mode at an 800 × 450 viewport: the help was within the viewport, 340 × 147.7 pixels, with a 157.5px height ceiling and no horizontal overflow. The temporary viewport override was reset afterward. English and Chinese preview support status were observed.
- Visual mode custom and package formula rendering remained visible in the synthetic project. Full renderer and bridge tests passed; this change does not alter rendering definitions.

## Evidence boundary

The user's screenshot established the real-site obstruction. During inspection, the existing live Overleaf tab had no open completion popup, so the repair was exercised using artificial definitions in the local fixture. Acceptance of 0.12.23 in the installed extension on the real site remains pending extension reload. No claim of real-site acceptance is made yet.
