# Model and reasoning settings audit — 0.12.24

Date: 2026-11-29. Scope: frontend settings capture and the existing Codex Native Messaging / Desktop handoff paths.

## Diagnosis

A model's generated statement about its identity is not an execution-configuration record. For the reported incident, the selected model and reasoning effort were read from the real Overleaf Settings dialog and compared with the matching Codex persisted turn context. The inspected conversation's turn contexts matched the selected model and effort; no lower setting was found. Personal per-turn evidence remains in ignored local artifacts and is not included in release archives.

The installed native host matches the source. Both independent app-server submission and Desktop handoff prefer explicitly supplied settings over defaults. The current Desktop handoff preserves the explicit collaboration mode. Existing connection recovery retries happen before message submission and do not substitute a smaller model or lower effort. These findings establish the local submitted/persisted configuration, not independent attestation of remote model weights or an explanation of every response-time difference.

References: [Codex App Server](https://developers.openai.com/codex/app-server/) documents per-turn model and effort configuration. [Reasoning models](https://developers.openai.com/api/docs/guides/reasoning#reasoning-effort) explains that reasoning remains adaptive across task complexity; a selected effort does not prescribe a minimum wall-clock duration.

## Repairs

Two independently reproducible frontend gaps were found, without evidence that they caused the reported turn: an immediate send could overtake a pending or failed autosave, and another open page could keep old settings indefinitely. Fresh submissions now wait for the form's pending save and the settings write, then read the persisted project configuration. Failed saves/reads do not fall back to old settings. A changed provider or enabled state is surfaced for refresh rather than silently rebinding the visible conversation. Opening settings also refreshes shared values without saving them merely because the dialog opened.

A settings revision guard also discards a storage read overtaken by a newer local edit or save, including a new debounced draft. The send waits for that draft to save and reads again instead of restoring the older snapshot.

Existing queued prompts and active generations retain their captured settings. Steering adds input to an already active turn and does not replace its model or reasoning effort. The frontend model identifier grammar now matches the native host, preserving supported slash-containing identifiers.

## Validation boundary

Targeted native tests cover an explicit Astra/Ultra selection overriding lower backend/owner defaults for a new thread, a resumed thread, and Desktop handoff. Both affected native test files passed, 65 cases total. No production native code changed.

The complete frontend check passed: TypeScript, 1,036 tests across 57 files, and the production build. Controlled regressions cover pending/failed saves, settings shared across tabs, delayed reads overtaken by edits, provider-change rejection, immutable queued settings, and supported model identifiers. An independent review found no remaining blocking issue in these paths.

The live project inspection was read-only: no settings changed, no document edits, no new model requests. Acceptance of the updated extension on the real site awaits a reload; the existing live execution records establish the incident diagnosis independently of synthetic regression tests.
