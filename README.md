# Executive Assistant (EA Local) 0.4.0

A portable Windows desktop application for ordinary local project files, task registers, validation, Gantt views, and optional ChatGPT assistance. End users do not need Node.js, a terminal, or an API key.

For development history, current status, unresolved checks, and the next action, use the [running development log](DEVELOPMENT_LOG.md). Update that log after material development work.

## Version control

The private repository is [jp-jpi/ea-local](https://github.com/jp-jpi/ea-local), with development on `main`. The source, tests, scripts, documentation, and synthetic example are versioned there. Authentication metadata, credentials, dependency folders, build caches, generated desktop runtimes, and real project data are excluded.

The initial source import was published through the connected GitHub tools. Local `main` tracks `origin/main`; the original offline import commits are preserved on `local-import-20261203`. Terminal GitHub credentials still need configuration before a direct `git push` can be used.

Release binaries belong in GitHub Releases. The desktop ZIP upload failed during browser transfer, and no release has been published. Links into `release/` below refer to local build output, which is absent from a fresh source checkout. Use the development/build instructions below to build from source until a release download is available.

Update `DEVELOPMENT_LOG.md` with material development work and commit it with the related changes. Earlier milestones are documented retrospectively; the initial Git import preserves the current 0.3.0 snapshot rather than reconstructing earlier Git commits.

## Run

On the development machine, use the **Executive Assistant** Desktop or Start menu shortcut. The installed executable is **`C:\Users\Jacob\Apps\Executive Assistant\Executive Assistant.exe`**. The app's File menu also includes **Open application folder**. Project files stay in the folder chosen by the user.

For a new source checkout, build with `scripts/build-desktop.ps1 -FolderOnly`, then run `scripts/install-local.ps1`. It copies the complete runtime to the current user's `Apps\Executive Assistant` folder and creates the two shortcuts. Save and close the installed app before updating. Build output is versioned by folder: **`release/build-0.4.0/win-unpacked/Executive Assistant.exe`**. Keep all runtime files together when copying this folder. A single-file 0.4.0 portable build has not been produced; older 0.2.1 executables and 0.3.0 ZIPs do not include these changes.

Close the older **EA Local** window before launching the new shortcut: a second launch can focus an already running instance. The application keeps the existing `EA Local` account-registration location for compatibility. Projects are reopened explicitly; no user project is moved during installation.

The application is not code signed. It installs no auto-updater, background startup task, or machine-wide configuration. Closing the window stops its private loopback server. A second launch focuses the existing instance.

## Local project workflow

All of these controls work **without signing into ChatGPT**:

1. **New project**: enter a project name and optional description; choose an empty register or a copy of the synthetic launch sample. The Windows folder chooser selects a parent folder. A new project subfolder is created inside it. Existing folders are never overwritten.
2. **Task register → Add milestone**: create a major goal. Within its row, **+ Task** adds the work needed to achieve it. Within a task, **+ Subtask** adds smaller work. Numbers such as **1**, **1.1**, and **1.1.1** are assigned automatically; a stable internal ID preserves links when the visible numbers change. Parent selection is a dropdown.
3. **Save item**: validate the title, level, parent, leaf dates, progress, and dependencies before accepting the entry. Invalid fields show feedback and remain in the editor. A valid entry writes **directly to `Task Register.csv`** and refreshes the Gantt and validation exports. There is no additional draft/save step for the task form. If chat has already made draft changes, Save item saves those changes too; the form states this explicitly.
4. **Dependencies**: select a scope (the containing task, milestone, or entire project), then select predecessors by number and title. Multiple selections appear as removable chips. Self, parent, and descendant links are excluded. Circular or conflicting links are rejected with field feedback. **Run local check** shows project findings. Existing imported issues remain visible and do not prevent **Save project**; invalid new or edited entries are rejected before admission. Saturday and Sunday are valid dates.
5. **Show folder in File Explorer** opens the actual project folder. **Open saved CSV** opens the CSV in its Windows default application, such as Excel. **Open saved Gantt** opens the standalone HTML in the default browser. The complete CSV path and saved time are displayed. Excel does not necessarily reload a CSV already open in a window: close and reopen it to see an app save. If Excel holds a write lock, close the file and retry Save item; the form stays open after a failed save.
6. **Open project**: select `Project.ea.json` or `Task Register.csv` from an existing project folder to resume work. Both files must be present in the same folder. Projects are reopened explicitly after restarting the app.

**Save project** saves pending chat drafts, upgrades an older register when requested, and refreshes the exports. Previous register bytes are preserved in `Backups` when a save changes the CSV. These are normal files that can be copied, backed up, and opened through File Explorer.

Milestones are goal containers. Tasks with subtasks also become containers. Their dates span their leaf work and their progress is weighted by inclusive calendar-day duration; summary fields are calculated. Leaf tasks and subtasks have editable dates and progress. An empty milestone can be saved and shows a reminder to add tasks. The Gantt displays summary spans and numbered, indented work.

A synthetic example already exists at `examples/File Workflow Demo`. It remains in the older format to preserve its original bytes and validation hash. Its CSV and HTML can be opened directly. Opening an old flat register in 0.4.0 places its existing rows under an **Imported work** milestone in memory. Former point milestones become same-day tasks; IDs, titles, owners, dates, progress, and predecessor links are retained. The app shows the upgrade notice and makes no disk changes until Save project or Save item. Saving backs up the old CSV and original project JSON, then writes schema version 2. `node scripts/create-example.mjs` creates the example only if absent and never overwrites one already present.

| File | Purpose |
| --- | --- |
| `Project.ea.json` | Project identity, name, description, calendar, and the fixed CSV filename. Keep it with the register. |
| `Task Register.csv` | Authoritative task data, readable in Excel or a text editor. |
| `Gantt.html` | Self-contained browser view with planned bars, reported progress, findings, generated timestamp, and CSV hash. |
| `Validation.json` | Generated machine-readable validation result, timestamp, and CSV hash. |
| `Backups/Task Register-<timestamp>-<suffix>.csv` | Previous register bytes preserved before a changed save. |
| `Backups/Project-before-upgrade-<suffix>.json` | Original metadata preserved before an older project is upgraded. |

`Gantt.html` and `Validation.json` are derived views. Save the project in EA Local after changes to refresh them. If the register saves but an export cannot be refreshed, the application explicitly reports that partial result.

## Editing outside the app

Open the saved CSV in Excel or a text editor, preserve its headers, and use **Reload files** to read external changes back into EA Local. Reloading a dirty project requires a discard decision. Save before leaving the app if the draft should be kept; closing the app offers Save, Discard, or Cancel.

Saving compares the project and CSV hashes with the files that were loaded. If either has changed outside the app, saving is blocked. The app does not silently merge external edits or replace them with an old draft. Resolve the difference before continuing. A `.ea-write.lock` file prevents overlapping cooperative saves; a stale lock after a crash requires inspection before removal.

The UTF-8 CSV has a byte-order mark, CRLF line endings, quoted fields, and these columns in this order:

```text
Number,Task ID,Parent ID,Task,Owner,Type,Start,Finish,Progress (%),Depends on
```

Dates use `YYYY-MM-DD`. Type is `milestone`, `task`, or `subtask`. Progress is a number from 0 through 100. **Number** is a calculated display value. **Task ID** is stable; **Parent ID** and semicolon-separated **Depends on** use those stable IDs. Milestones have no parent, tasks belong to milestones, and subtasks belong to tasks. Summary dates/progress are recalculated from leaf work on reload/save. Do not change stable IDs unless also repairing every parent/dependency link. IDs use letters, numbers, periods, underscores, or hyphens. Formula-like text is written with a protective leading apostrophe; the app reverses its own escaping on reload. Spreadsheet programs may reformat dates or strip that prefix, so inspect the CSV if an external round trip changes data.

This version supports up to 500 items, including containers, and managed files up to 2 MB. Upgrading a nonempty old register needs one extra row for Imported work. It opens EA project folders, not arbitrary spreadsheet formats. The register is **CSV**, which Excel can open; a standalone `.xlsx` importer/exporter is not included.

## AI workflow

**Continue with ChatGPT** opens the system browser. Complete sign-in and consent there; the connection result returns to the desktop window. Select a model returned for the connected account. Existing chat history, memories, and connected apps are not imported. Restarting clears in-memory credentials and chat and requires reconnecting.

Examples with a real project selected:

- “Validate this project, show its Gantt, and explain any issues.”
- “Read the register and change task 1.2 to 80% complete. Leave everything else as it is.”
- “Save the project.”
- “Show the project folder.”

The model tools and buttons use the **same workspace**. Tools can read/validate, create/open through native user-controlled choosers, add/update/remove draft items, save, and show the project folder. Model changes are validated on entry but stay drafts until the user requests saving or uses Save project/Save item. This differs from the task form, which saves immediately. Tools accept visible numbers or stable IDs and include the parent relationship. Samples remain read-only. Removal is blocked while other items depend on the selected item or it has children.

The model receives selected task data, validation, and unsaved state. The application does not include its filesystem paths in project tool results. Tools do not expose arbitrary paths, shell commands, Drive, or Calendar. Tool arguments are checked before execution. File selections come from native dialogs, not model-supplied filenames.

Stopping or failing an AI response does not undo an earlier tool action. The interface reads back the actual draft state after an interrupted request. Incomplete responses remain marked as incomplete.

## Validation scope

Checks include IDs, titles, level and parent relationships, owner warnings, real leaf dates, date order, progress bounds, dependency references, self/ancestor/descendant links, cycles (including container completion), and finish-to-start sequencing. A successor starts after its predecessor finishes; the next calendar day may be a weekend. There is no Mon–Fri boundary restriction or same-day milestone restriction. Existing project findings do not veto Save project; new and edited items must pass entry validation without introducing errors elsewhere.

Progress is weighted by inclusive calendar-day duration of leaf tasks/subtasks, so a task summary and its subtasks are not counted twice. It is reported progress, not independent evidence of completion.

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

Node.js 22 or newer is required for source development. Dependencies are pinned in the lockfile. `scripts/install-desktop.ps1` installs them and the official Electron runtime. `scripts/build-desktop.ps1 -FolderOnly` packages the installed runtime without downloading another Electron copy; omit `-FolderOnly` to attempt single-file portable packaging. `scripts/install-local.ps1` installs the completed folder build for the current user and creates shortcuts.

```powershell
node --test
node node_modules/electron/cli.js .
```

For optional browser development, `node server.mjs` serves `http://127.0.0.1:1455`; the web-only server offers sample inspection and chat without native file dialogs. Use the desktop executable for the file workflow.

The test suite uses synthetic data and injected model responses. It covers OAuth/security checks, stream completion, hierarchy/rollups, weekend dates, entry validation, dependency scopes/cycles, immediate CSV saves, legacy migration/backups, external-edit conflicts, draft/save separation, fixed file targets, and shared AI/UI project operations.

Verified on December 13, 2026: **all 44 tests pass**, including both HTTP file/model workflow cases. Syntax and interface-reference checks pass. The 0.4.0 folder build succeeds; its eleven application runtime/source files match current source. The installed runtime matches that build and both shortcuts target the installed executable. Native launch, version display, sample hierarchy/Gantt, and opening the project chooser were observed. The computer-use helper could not operate the chooser reliably, so the full native task-entry/save/reopen check remains open. Earlier live ChatGPT sign-in, model discovery, and the read-only sample tool round trip were confirmed in 0.2.1; live write tools have not been verified against the real provider.

Source locations: `desktop/main.cjs` for the native window/dialogs, `server.mjs` for HTTP/chat orchestration, `lib/workspace.mjs` for project files, `lib/hierarchy.mjs` for numbering/rollups/scopes, `lib/tools.mjs` for model tools, `lib/project.mjs` for validation/samples, `lib/gantt.mjs` for shared/export chart rendering, and `public/` for the interface.
