# EA Local

A portable Windows desktop application for ordinary local project files, task registers, validation, Gantt views, and optional ChatGPT assistance. End users do not need Node.js, a terminal, or an API key.

For development history, current status, unresolved checks, and the next action, use the [running development log](DEVELOPMENT_LOG.md). Update that log after material development work.

## Version control

The private repository is [jp-jpi/ea-local](https://github.com/jp-jpi/ea-local), with development on `main`. The source, tests, scripts, documentation, and synthetic example are versioned there. Authentication metadata, credentials, dependency folders, build caches, generated desktop runtimes, and real project data are excluded.

The initial source import was published through the connected GitHub tools. Local `main` tracks `origin/main`; the original offline import commits are preserved on `local-import-20261203`. Terminal GitHub credentials still need configuration before a direct `git push` can be used.

Release binaries belong in GitHub Releases. The desktop ZIP upload failed during browser transfer, and no release has been published. Links into `release/` below refer to local build output, which is absent from a fresh source checkout. Use the development/build instructions below to build from source until a release download is available.

Update `DEVELOPMENT_LOG.md` with material development work and commit it with the related changes. Earlier milestones are documented retrospectively; the initial Git import preserves the current 0.3.0 snapshot rather than reconstructing earlier Git commits.

## Run

Double-click **`release/win-unpacked/EA Local.exe`**. Keep the complete `win-unpacked` folder together; the executable needs the DLLs and `resources` folder beside it. To move the application, extract **`release/EA-Local-0.3.0-Windows-x64.zip`** to the desired location and run `EA Local.exe` inside the extracted folder. No installer is required. Project files stay in the folder chosen by the user.

The single-file portable `.exe` packaging step is currently blocked: the sandbox prevents `makensis.exe` from starting, and the approval request could not be processed. The folder build and ZIP contain version 0.3.0. The older 0.2.1 single-file executable does not include this workflow.

The application is not code signed. It installs no auto-updater, background startup task, or machine-wide configuration. Closing the window stops its private loopback server. A second launch focuses the existing instance.

## Local project workflow

All of these controls work **without signing into ChatGPT**:

1. **New project**: enter a project name and optional description; choose an empty register or a copy of the synthetic launch sample. The Windows folder chooser selects a parent folder. A new project subfolder is created inside it. Existing folders are never overwritten.
2. **Task register → Add task**: enter the title, owner, dates, type, reported progress, and predecessor IDs. A stable Task ID is assigned if left blank. **Edit** updates an existing task without changing its ID. **Apply to draft** changes the in-memory draft.
3. **Run local check**: inspect findings and the Timeline. Validation also updates after draft edits. Unknown owners are warnings; missing dates, invalid progress, missing predecessors, cycles, and schedule errors must be resolved before saving.
4. **Save project**: write the CSV and refresh the Gantt and validation files. The status changes from **Unsaved changes** to **Register saved on disk**. A previous CSV is preserved in `Backups` when the register changes.
5. **Show folder in File Explorer**: open the actual project folder. **Open saved register** opens the CSV in its Windows default application, such as Excel. **Open saved Gantt** opens the standalone HTML in the default browser. These buttons open the saved versions, so save the draft first.
6. **Open project**: select `Project.ea.json` or `Task Register.csv` from an existing project folder to resume work. Both files must be present in the same folder. Projects are reopened explicitly after restarting the app.

The app displays the full folder path. These are normal files that can be copied, backed up, and opened through File Explorer; they are not a hidden project database.

A synthetic example already exists at `examples/File Workflow Demo`. Its `Task Register.csv` and `Gantt.html` can be opened directly. Use Open project and select its `Project.ea.json` to load it into the app. `node scripts/create-example.mjs` creates it only if absent and never overwrites an existing example project.

| File | Purpose |
| --- | --- |
| `Project.ea.json` | Project identity, name, description, calendar, and the fixed CSV filename. Keep it with the register. |
| `Task Register.csv` | Authoritative task data, readable in Excel or a text editor. |
| `Gantt.html` | Self-contained browser view with planned bars, reported progress, findings, generated timestamp, and CSV hash. |
| `Validation.json` | Generated machine-readable validation result, timestamp, and CSV hash. |
| `Backups/Task Register-<timestamp>-<suffix>.csv` | Previous register bytes preserved before a changed save. |

`Gantt.html` and `Validation.json` are derived views. Save the project in EA Local after changes to refresh them. If the register saves but an export cannot be refreshed, the application explicitly reports that partial result.

## Editing outside the app

Open the saved CSV in Excel or a text editor, preserve its headers, and use **Reload files** to read external changes back into EA Local. Reloading a dirty project requires a discard decision. Save before leaving the app if the draft should be kept; closing the app offers Save, Discard, or Cancel.

Saving compares the project and CSV hashes with the files that were loaded. If either has changed outside the app, saving is blocked. The app does not silently merge external edits or replace them with an old draft. Resolve the difference before continuing. A `.ea-write.lock` file prevents overlapping cooperative saves; a stale lock after a crash requires inspection before removal.

The UTF-8 CSV has a byte-order mark, CRLF line endings, quoted fields, and these columns in this order:

```text
Task ID,Task,Owner,Type,Start,Finish,Progress (%),Depends on
```

Dates use `YYYY-MM-DD`. Type is `task` or `milestone`. Progress is a number from 0 through 100. Predecessor IDs are separated by semicolons. Milestones use one date for both Start and Finish. IDs are stable, unique, and use letters, numbers, periods, underscores, or hyphens. Formula-like text is written with a protective leading apostrophe; the app reverses its own escaping on reload. Spreadsheet programs may reformat dates or strip that prefix, so inspect the CSV if an external round trip changes data.

This version supports up to 500 tasks and managed files up to 2 MB. It opens EA project folders, not arbitrary spreadsheet formats. A standalone `.xlsx` importer/exporter is not included.

## AI workflow

**Continue with ChatGPT** opens the system browser. Complete sign-in and consent there; the connection result returns to the desktop window. Select a model returned for the connected account. Existing chat history, memories, and connected apps are not imported. Restarting clears in-memory credentials and chat and requires reconnecting.

Examples with a real project selected:

- “Validate this project, show its Gantt, and explain any issues.”
- “Read the register and change T-02 to 80% complete. Leave everything else as it is.”
- “Save the project.”
- “Show the project folder.”

The model tools and buttons use the **same workspace and draft**. Tools can read/validate, create/open through native user-controlled choosers, add/update/remove draft tasks, save, and show the project folder. Saving is a separate action; the model instructions require the user to request it. Samples remain read-only. Removal is blocked while other tasks depend on the selected task.

The model receives selected task data, validation, and unsaved state. The application does not include its filesystem paths in project tool results. Tools do not expose arbitrary paths, shell commands, Drive, or Calendar. Tool arguments are checked before execution. File selections come from native dialogs, not model-supplied filenames.

Stopping or failing an AI response does not undo an earlier tool action. The interface reads back the actual draft state after an interrupted request. Incomplete responses remain marked as incomplete.

## Validation scope

Checks include IDs, titles, owner warnings, real dates, date order, milestone dates, progress bounds, dependency references, self-links, cycles, and zero-lag finish-to-start sequencing. Progress is weighted by planned Monday–Friday working days and excludes milestones. It is reported progress, not independent evidence of completion.

The chart uses actual project dates, with daily columns for shorter projects and weekly/monthly columns for longer projects. Weekends are shaded in the daily view. The supported calendar has no holidays. Structural validation does not establish resource capacity, critical path, baseline performance, closure evidence, or compliance with the EA workbook template or earlier full Gantt acceptance contract.

## Connection and local state

Provider-specific code remains in `lib/openai.mjs`. The connection uses the documented local/open-source ChatGPT plan OAuth flow: PKCE, state and nonce, verified RS256 ID tokens, plan-scope checks, refresh rotation, model discovery, and inference. Requests use `store: false` and `stream: true`; completed JSON responses and SSE are both supported. There is no API-key fallback. This release implements OpenAI only.

The loopback HTTP server validates Host and same-origin/session-bound CSRF for POSTs. The renderer has no Node integration. Tokens, PKCE verifiers, chat, and drafts stay in the app process until saved or closed. Non-token registration metadata is stored at `%APPDATA%\EA Local\registration\registration.json`. Project tasks are saved only to the project folder selected by the user.

AI messages and tool results are transmitted to OpenAI. Signing out attempts refresh-token revocation and clears local credentials and chat. Shutdown clears local tokens but does not revoke existing grants. Manage usage/access through ChatGPT settings.

The plan integration documentation was inspected during the earlier connection implementation on November 25, 2026:

- [Local/open-source plan usage](https://developers.openai.com/siwc/token-sharing-open-source)
- [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
- [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [Accounts, renewal, and revocation](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)

## Development and verification

Node.js 22 or newer is required for source development. Dependencies are pinned in the lockfile. `scripts/install-desktop.ps1` installs them and the official Electron runtime. `scripts/build-desktop.ps1` packages the installed runtime as the portable Windows executable, using the local build caches.

```powershell
node --test
node node_modules/electron/cli.js .
```

For optional browser development, `node server.mjs` serves `http://127.0.0.1:1455`; the web-only server offers sample inspection and chat without native file dialogs. Use the desktop executable for the file workflow.

The test suite uses synthetic data and injected model responses. It covers OAuth/security checks, stream completion, local CSV round trips, backup preservation, external-edit conflicts, draft/save separation, validation blocking, fixed file targets, and shared AI/UI project operations.

Verified during implementation: 36 tests passed before adding the two HTTP file-workflow integration cases. The final 16 focused filesystem and validation tests pass. The expanded full suite could not be rerun successfully because the current execution sandbox blocks loopback test connections and the approval request failed. The new desktop workflow has not yet had a completed native UI check. Earlier live ChatGPT sign-in, model discovery, and the read-only sample tool round trip were confirmed in version 0.2.1; that does not establish live verification of the new write tools.

Source locations: `desktop/main.cjs` for the native window/dialogs, `server.mjs` for HTTP/chat orchestration, `lib/workspace.mjs` for project files, `lib/tools.mjs` for model tools, `lib/project.mjs` for validation/samples, `lib/gantt.mjs` for shared/export chart rendering, and `public/` for the interface.
