# Executive Assistant (EA Local) 0.7.0

A portable Windows desktop application for ordinary local project files, task registers, validation, Gantt views, and optional ChatGPT assistance. End users do not need Node.js, a terminal, or an API key.

For development history, current status, unresolved checks, and the next action, use the [running development log](DEVELOPMENT_LOG.md). Update that log after material development work.

## Download and try the software

**For a professor or reviewer:** [Download Windows x64 0.7.0](https://github.com/jp-jpi/ea-local/releases/tag/v0.7.0) and follow the [ten-minute review guide](REVIEW_GUIDE.md). Run the **Executive-Assistant-0.7.0-Windows-x64.exe** release asset. A complete-runtime ZIP is also available: Extract All, open the extracted **Executive Assistant** folder, and run **Executive Assistant.exe** with its other runtime files kept beside it. GitHub's Source code ZIP contains source rather than a ready-to-run application.

The local walkthrough needs **no ChatGPT account, Google Drive, Node.js, Excel, terminal, or API key**. It covers creating a project/team, individual and subset assignment, progress/dependency validation, hierarchy entry, files/notes, inspecting the saved CSV/Gantt, and reopening the project. AI and Drive are optional extensions. The prototype is unsigned; managed Windows policies may prevent execution. Use an approved test computer if needed.

For evidence of implementation, open the [running development log](DEVELOPMENT_LOG.md), [source history](https://github.com/jp-jpi/ea-local/commits/main/) and [tests](test/). The 0.7.0 implementation has 116 passing automated tests, plus the native checks recorded in the log. The guide separates automated, native and live-account verification.

## Version control

**Installed and publicly released:** 0.7.0 adds project teams in the new-project wizard, later membership editing, and required whole-team or selected-member assignments. The [v0.7.0 evaluation release](https://github.com/jp-jpi/ea-local/releases/tag/v0.7.0) is public with the [portable executable](https://github.com/jp-jpi/ea-local/releases/download/v0.7.0/Executive-Assistant-0.7.0-Windows-x64.exe), [complete-runtime ZIP](https://github.com/jp-jpi/ea-local/releases/download/v0.7.0/Executive-Assistant-0.7.0-Windows-x64.zip) and [SHA256SUMS.txt](https://github.com/jp-jpi/ea-local/releases/download/v0.7.0/SHA256SUMS.txt). Repository, review guide, release metadata and all three download links were verified without authentication on December 18 2026; executable and ZIP sizes and SHA-256 digests match the tested local packages. The [review-guide source commit](https://github.com/jp-jpi/ea-local/commit/946fb509820a056b109745e585762da51e21b319) remains the release tag target. Later documentation commits record publication evidence.

The public repository is [jp-jpi/ea-local](https://github.com/jp-jpi/ea-local), with development on `main`. The source, tests, scripts, documentation, and synthetic example are versioned there. No GitHub account or repository invitation is needed to review the work or download the application. Authentication metadata, credentials, dependency folders, build caches, generated desktop runtimes, and real project data are excluded.

The initial source import was published through the connected GitHub tools. Local `main` tracks `origin/main`; the original offline import commits are preserved on `local-import-20261203`. Terminal GitHub credentials still need configuration before a direct `git push` can be used.

Ready-to-run Windows downloads are distributed as GitHub release assets, separately from source history. The review guide explains the packaged ZIP workflow. Paths under `release/` below are local build output and are absent from a fresh source checkout.

Update `DEVELOPMENT_LOG.md` with material development work and commit it with the related changes. Earlier milestones are documented retrospectively; the initial Git import preserves the current 0.3.0 snapshot rather than reconstructing earlier Git commits.

## Run

On the development machine, use the **Executive Assistant** Desktop or Start menu shortcut. The installed executable is **`C:\Users\Jacob\Apps\Executive Assistant\Executive Assistant.exe`**. The app's File menu also includes **Open application folder**. Project files stay in the folder chosen by the user.

For a new source checkout, build with `scripts/build-desktop.ps1 -FolderOnly`, then run `scripts/install-local.ps1`. It copies the complete runtime to the current user's `Apps\Executive Assistant` folder and creates the two shortcuts. Save and close the installed app before updating. Build output is versioned by folder: **`release/build-0.7.0/win-unpacked/Executive Assistant.exe`**. Keep all runtime files together when copying this folder. The evaluation release offers a single-file portable launcher and a ZIP containing this complete runtime folder. Building from source is optional.

Close the older **EA Local** window before launching the new shortcut: a second launch can focus an already running instance. The application keeps the existing `EA Local` account-registration location for compatibility. The last loaded local project reopens automatically; no user project is moved during installation.

The application is not code signed. It installs no auto-updater, background startup task, or machine-wide configuration. Closing the window stops its private loopback server. A second launch focuses the existing instance.

## Local project workflow

All of these controls work **without signing into ChatGPT**:

1. **Projects** lists saved projects by name, with their folder locations and current/last-opened status. Select a project in that list to switch directly, without a file chooser. **New project** creates and adds a project. **Add existing project…** locates an older Project.ea.json / Task Register.csv once and adds it to the list. Read-only samples are grouped separately; selecting a sample does not replace the remembered local project.
2. **Task register → Add Item** opens the hierarchy builder. Its first field selects an existing milestone or **+ Add new milestone**. A new milestone needs its title and reporting date; tasks and subtasks are optional. **+ Add task** appends a task section each time, and each task has **+ Add subtask** for repeated nested additions. Existing milestones are selected without changing their details. Task dates calculate from subtasks when present; a task without subtasks needs its own dates. New work starts at 0% progress.
3. **Add items** validates all new sections together and **automatically saves them in one operation** to Task Register.csv, Gantt.html and Validation.json. An invalid section leaves all additions in the form; no part of that group is written. Errors highlight the editable source field or its section and appear in a clickable list naming the item and problem. Errors on calculated task dates lead to the child date that supplies the value. Missing reporting dates on existing milestones identify the milestone selection and explain how to repair or replace the selection. Cancel discards the unaccepted additions. Selecting an existing milestone with no additions offers Done and does not rewrite it. Beside Edit in the register, **Add task** and **Add subtask** open focused forms showing only their respective fields and fixed parent context; Add item accepts that one entry. **Edit** retains the full single-item controls and Done accepts the edit. Additions, edits and removals through AI tools use the same automatic-save behavior. The main view shows **Saved automatically** and the saved time. There is no separate Save project step. Incomplete form entries stay in the editor; Cancel abandons that unaccepted entry.
4. **Dependencies** use number/title selections within task, milestone or project scopes. Invalid parents, dates, progress and dependency changes are rejected before acceptance. Existing unrelated imported findings remain visible; they do not veto valid corrections. Assignments use the Teams roster. Weekends are allowed, within the milestone reporting-date limit.
5. **Files and recovery** contains Show project folder, Open saved CSV, Open saved Gantt and **Refresh from disk**. Refresh reads changes made outside the app, such as edits saved in Excel. It is separate from saving changes made in the app. If an export or metadata update fails after the register is written, the app reports that partial result and offers **Retry file updates**.
6. The last loaded local project opens automatically on the next launch. Switch projects through the saved list under **Projects**. Existing project folders are never overwritten by New project. Files stay in the selected folder, and the full CSV path remains visible.

The project list is stored locally in `%APPDATA%\EA Local\project-library.json`. It contains project names, file locations, stable selection IDs, last-opened timestamps and the last selection; task data remains in each project's folder. Projects from earlier versions need **Add existing project…** once because those versions did not record project history. An unavailable last project produces an explanation and opens the list instead of silently switching to another project. Missing entries remain visible. If the list itself is unreadable, its bytes are preserved and the app reports that new selections can only be remembered for the current session until it is repaired.

**Progress in the register:** edit the percentage for a task without subtasks or an individual subtask. Enter a value from 0 through 100 (including decimals), then press Enter or leave the field to save automatically. Check **Complete** to save 100% and replace the number with Complete. Clear it to save 0% and reopen the percentage field. Milestones and tasks with subtasks calculate progress from child work; they show Complete when all leaf work reaches 100%. Rows use mid-gray for milestones, light gray for tasks, and white for subtasks.

**Completion prerequisites:** reaching 100% requires every predecessor to be complete, including dependencies inherited from a containing task or milestone and child work within prerequisite containers. The same rule applies to the checkbox, a typed 100%, grouped additions and model tools. Rejected changes restore the saved percentage and name the unfinished prerequisite beside the progress control. Partial progress remains allowed. Reopen completed dependents before lowering a predecessor’s progress. Existing imported violations remain unchanged on disk and appear as validation findings; a leaf item shows **Reopen · 100% reported** so it can be corrected.

Validation messages identify an item’s level and number in parentheses before its title: **(Milestone 4) newmileston xyx**, **(Task 3.1) TASKS SK**, or **(Subtask 1.1.2) sub 2**. The same format is used for completion/reopen messages, schedule/deadline references, finding links and calculated-field repair guidance.

**Dates:** type **MM/DD/YYYY** into an ordinary text field or use the adjacent calendar button. Partial text stays in place while typing and does not automatically advance to another date segment. Invalid or out-of-limit dates are rejected before saving. The interface, calendar selection, validation messages and Gantt date ranges/tooltips use the American layout. Project CSV/JSON dates retain **YYYY-MM-DD** for unambiguous storage and external-file compatibility.

**Files & notes** is its own project tab beside Timeline and Task register. Select the associated milestone, task or subtask. Its level, number and title appear in the selector and in a heading with the full Project → Milestone → Task → Subtask path. The heading stays visible while scrolling. Each register row retains its Files & notes shortcut and counts; the shortcut switches to the new tab with that exact item selected. The tab offers:

- **Link existing files…** using the Windows picker. Select multiple files if needed. Common documents, Word, Excel, PDF, text/data and images are supplied filters; **All files** supports any other file extension. **Add a file type** saves a named filter for this project, such as Casino simulations with .cas, .dat.
- **Open** a linked file with its Windows association or **Show in folder**. Files remain at their original locations. **Unlink** removes the reference and keeps the original. If a file moves or is renamed, unlink the stale reference and select its current location. Executable/script links can be retained but are opened through Show in folder rather than launched by the app.
- Add a note and select **Add note** to accept and save it immediately. Notes support multiple lines, added/edited timestamps, **Edit note**, and **Remove note**. An unsuccessful save retains the entered text. Switching items keeps each unsubmitted note draft with its original item; drafts remain in memory until accepted or the app closes. Changing projects clears the active selection and requires an explicit item choice. Up to 100 notes of 10,000 characters and 100 linked files are supported per item, within the existing 2 MB project metadata limit.

Notes and links are tied to stable item IDs, so renaming or renumbering an item keeps its records. They are saved in **Project.ea.json**, under itemRecords; custom filters are under fileTypes. The register CSV remains the scheduling source and keeps its existing columns. Files inside the project use relative paths and move with the project folder. External files use absolute paths and stay at their linked locations. Copy current project to Drive can include these files and rewrite their links only in the new copy. Metadata backups preserve previous notes and links. Removing an item removes its notes/link references, while original linked files remain in place.

The model's get_project result includes notes and linked-file names/extensions, with file paths removed. Linking performs no file-content reading or upload. The app has no linked-document content analysis tool in this release. Existing projects gain schema 4 metadata on their next accepted change; merely opening them preserves their files, and the original metadata is backed up before upgrading.

Previous register bytes are preserved in Backups on each changed save. Excel may need to close/reopen an already displayed CSV to show app changes. If Excel locks the file, the write fails visibly and the editor stays open for retry.

**Clickable validation findings:** select any error or warning to switch to the task register and open the corresponding item editor. Progress findings highlight the editable progress field in the register itself. The selected field is highlighted, with the finding message beside it: errors use red and warnings use amber. Done accepts and automatically saves the correction, then refreshes the findings. Legacy optional-owner warnings remain optional until team setup; team-enabled projects require valid assignments. Missing milestone reporting dates open the milestone itself; findings on calculated summary dates lead to the child work that supplies the date. Empty-project and empty-milestone findings open Add Item at the appropriate level and parent. Samples remain read-only and navigate to the highlighted register row/cell. Record-ID problems, which are not editable in the item form, highlight the register and provide Open saved CSV / Refresh from disk controls and repair guidance.

Milestones are goal containers with **one fixed reporting date**. Every task and subtask must start and finish **on or before** that date; the reporting date itself is allowed, including weekends. Date pickers cap both fields and the shared validator enforces the same rule for AI tools and saved records. Moving work to another milestone or bringing a reporting date forward is rejected if it would put work beyond the deadline. Tasks with subtasks calculate their date spans from leaf work; container progress remains weighted by inclusive calendar-day duration. A milestone can be saved without tasks once its reporting date is supplied. The Gantt displays the reporting date as a diamond and task summaries as spans.

A synthetic example already exists at `examples/File Workflow Demo`. It remains in the older format to preserve its original bytes and validation hash. Its CSV and HTML can be opened directly. Opening an old flat register in 0.4.1 places its existing rows under an **Imported work** milestone in memory. Former point milestones become same-day tasks; IDs, titles, owners, dates, progress, and predecessor links are retained. The app shows the upgrade notice and makes no disk changes until the next accepted item change. The automatic save backs up the old CSV and original project JSON, then writes schema version 4 metadata and the current CSV format. Version 0.5.0 adds notes, file links and custom filters to the metadata; older application versions cannot open schema 4 projects. For both old flat and 0.4.0 hierarchy registers, an initial reporting date is carried forward from the latest existing scheduled date of each milestone or its descendants. The upgrade notice asks the user to review it. An empty milestone without an existing date remains undated and needs a reporting date before its next item edit. Opening alone never writes these changes. `node scripts/create-example.mjs` creates the example only if absent and never overwrites one already present.

| File | Purpose |
| --- | --- |
| `Project.ea.json` | Project identity/settings, teams and item assignments, plus notes, file links and custom file types. Keep it with the register. |
| `Task Register.csv` | Authoritative task data, readable in Excel or a text editor. |
| `Gantt.html` | Self-contained browser view with planned bars, reported progress, findings, generated timestamp, and CSV hash. |
| `Validation.json` | Generated machine-readable validation result, timestamp, and CSV hash. |
| `Backups/Task Register-<timestamp>-<suffix>.csv` | Previous register bytes preserved before a changed save. |
| `Backups/Project-<timestamp>-<suffix>.json` | Previous notes, file links and project metadata preserved before a changed metadata save. Older upgrades use the Project-before-upgrade prefix. |

`Gantt.html` and `Validation.json` are derived views. They refresh automatically after accepted changes. If the register saves but an export cannot be refreshed, the application explicitly reports that partial result.

## Teams and item assignments

The new-project wizard includes **Project teams**. Name the initial team, use **+ Add member** for named members, and **+ Add team** for additional teams. Membership can be empty at setup; those items can belong to the whole team until people are added. Up to 20 teams and 100 members per team are supported. Team names must be distinct within a project and member names within each team.

The **Teams** button beside Projects reopens the roster later. **Save teams** validates and persists the accepted changes immediately. Names can change without breaking assignments because teams and members have stable IDs. Reassign affected items before removing a selected member or team; a rejected roster edit leaves the saved roster intact.

Every milestone, task and subtask in a team-enabled project has an assignment. **Add Item**, the register’s **Add task / Add subtask** forms, and **Edit** use the same controls:

- Choose the responsible **Team**.
- **Whole team** covers its current members and members added later.
- **Selected members** requires at least one checked member. Check one for an individual assignment, or several for a subset of the team.

The register shows **Assigned to**. CSV keeps the existing **Owner** column as a readable assignment label; the Gantt and validation views use the same label. The roster and authoritative structured item assignments are stored in **Project.ea.json**, under **teams** and **assignments**, keyed by stable item IDs. Notes and links remain associated with their original items. Copying a whole project to Drive retains the roster and assignments. Members are named project records; this feature does not send invitations or alter file-sharing permissions.

For an existing project without teams, choose **Teams** once. Current Owner names are offered as members, preserving their item associations when setup is saved. Items without an owner are assigned to the whole initial team. The interface routes item editing/addition and progress changes through this setup first. Opening a project alone does not upgrade or rewrite its files. Saving team setup makes metadata backups and writes **schema 5**; earlier app versions cannot open these team-enabled projects. Legacy projects remain readable, including their original notes/files.

Assignment errors prevent the item or grouped addition from being accepted and identify its assignment control. Unknown or removed members and empty Selected members lists are rejected. If a CSV row is added outside the app without its metadata assignment, validation reports a clickable assignment finding; Edit lets the user assign it. For team-enabled projects, edit assignments through the app: changing the CSV Owner label does not change the structured assignment. Existing older API callers can still read/write legacy schema 4 projects; the current desktop workflow and AI item tools require team setup before item edits.

AI get_project includes the roster and assignment IDs. **assign_item** accepts an existing item, team ID and member IDs; an empty list means whole team. Existing add/update tools resolve exact existing team/member names and reject unknown or ambiguous people. AI-created projects start with an empty Project team, and individual membership is added through Teams.

## Google Drive whole-project storage

In **Projects → Google Drive projects**, use **Choose Drive projects folder…** once to select a dedicated folder inside Google Drive for desktop. On this development machine it is already configured as **G:\My Drive\Executive Assistant Projects**. **Open Drive for desktop** starts the installed Google client if needed; sign in there. The app stores only the selected folder path in local **%APPDATA%\EA Local\drive-projects.json** and uses no Google API tokens.

- **New Drive project** opens the normal new-project form with Drive storage selected. Create in Drive folder creates the complete project directly under the configured root, without another folder chooser.
- **Copy current project to Drive…** shows the source, destination and new folder name. **Copy & use Drive project** creates a separate whole-project copy and opens it as the active project. The source remains in place. Project metadata, notes, the register, generated views, backups and files already within the project are included.
- **Include files linked from outside the project folder** is selected by default. These files are copied to **Linked files**, with relative links saved only in the new copy. Missing evidence stops the copy with an explanation; repair its link or explicitly clear the option to retain that original external reference. Clearing it means those external files will still require their original locations.
- **Refresh projects** discovers valid project folders directly inside the selected root. Discovered Drive projects appear in the ordinary Projects list and can be opened without choosing a project file. Existing remembered entries are deduplicated by path. The last opened Drive project is restored on the next launch. On another computer, select its corresponding synced projects folder once.

Drive project changes save automatically to their ordinary CSV/JSON/HTML files. The status is **Saved to Drive folder**, which confirms the local write. Google Drive for desktop handles upload/download; check its sync status before opening the project elsewhere and use **one editing session at a time**. This is folder synchronization, with no collaborative merge or in-app cloud-upload monitor. An unavailable root remains configured and produces a visible error; creation/copy does not silently fall back to local storage. For streaming, keep the Google client running and make the project folder available offline when needed. See [Google's streaming/mirroring guidance](https://support.google.com/drive/answer/13401938?hl=en).

Copying rejects existing destination folders, source changes, active write locks and filesystem links; copied bytes are checked with SHA-256. Only this operation's temporary staging folder can be cleaned after failure. Discovery checks the first 250 immediate subfolders; project copies support up to 10,000 entries and 30 folder levels. The normal 500-item and 2 MB managed-file limits still apply. Selecting a folder does not itself verify Google synchronization; the selected folder must be managed by Drive for desktop.

## Editing outside the app

Open the saved CSV in Excel or a text editor, preserve its headers, and use **Refresh from disk** to read external changes back into EA Local. Use Add item / Done to accept complete item changes; the app writes them immediately. Closing waits for writes already in progress.

Saving compares the project and CSV hashes with the files that were loaded. If either has changed outside the app, saving is blocked. The app does not silently merge external edits or replace them with an outdated copy. Resolve the difference before continuing. A `.ea-write.lock` file prevents overlapping cooperative saves; a stale lock after a crash requires inspection before removal.

The UTF-8 CSV has a byte-order mark, CRLF line endings, quoted fields, and these columns in this order:

```text
Number,Task ID,Parent ID,Task,Owner,Type,Reporting date,Start,Finish,Progress (%),Depends on
```

Dates use `YYYY-MM-DD`. Type is `milestone`, `task`, or `subtask`. Progress is a number from 0 through 100. **Number** is a calculated display value. **Task ID** is stable; **Parent ID** and semicolon-separated **Depends on** use those stable IDs. Milestones have no parent, tasks belong to milestones, and subtasks belong to tasks. Milestones store their one date in **Reporting date**, with blank **Start**/**Finish** cells. Tasks/subtasks use Start and Finish and leave Reporting date blank. Task summary dates and container progress are recalculated from leaf work; milestone reporting dates are preserved. Do not change stable IDs unless also repairing every parent/dependency link. IDs use letters, numbers, periods, underscores, or hyphens. Formula-like text is written with a protective leading apostrophe; the app reverses its own escaping on reload. Spreadsheet programs may reformat dates or strip that prefix, so inspect the CSV if an external round trip changes data.

This version supports up to 500 items, including containers, and managed files up to 2 MB. Upgrading a nonempty old register needs one extra row for Imported work. It opens EA project folders, not arbitrary spreadsheet formats. The register is **CSV**, which Excel can open; a standalone `.xlsx` importer/exporter is not included.

## AI workflow

The native menu bar includes **AI → Show AI features**. Uncheck it to hide the chat, connection/model controls, usage link and AI-specific result badge; the project workspace expands into the available width. Check it to restore the same chat and connection. This controls visibility. The checked state is saved locally in `%APPDATA%\EA Local\ui-settings.json` and survives page reloads and application restarts. Local project controls remain available in either layout.

**Continue with ChatGPT** opens the system browser. Complete sign-in and consent there; the connection result returns to the desktop window. Select a model returned for the connected account. Existing chat history, memories, and connected apps are not imported. Restarting clears in-memory credentials and chat and requires reconnecting.

Examples with a real project selected:

- “Validate this project, show its Gantt, and explain any issues.”
- “Read the register and change task 1.2 to 80% complete. Leave everything else as it is.”
- “Show the project folder.”

The model tools and buttons use the **same workspace and automatic persistence**. `list_projects` returns saved project names and opaque selection IDs; `open_project` selects one of those IDs without a file chooser. Local file paths are omitted from that model list. Requested add/update/remove operations validate and save immediately. The model is no longer offered a separate save_project tool. If the user wants a proposal or draft, it stays in chat until an actual record change is requested. Tools accept visible item numbers or stable IDs. Samples remain read-only. Removal is blocked while dependencies or child items refer to the selected item.

The model receives selected task data, validation, and unsaved state. The application does not include its filesystem paths in project tool results. Tools do not expose arbitrary paths, shell commands, Drive, or Calendar. Tool arguments are checked before execution. File selections come from native dialogs, not model-supplied filenames.

Stopping or failing an AI response does not undo an earlier tool action. The interface reads back the actual saved project after an interrupted request. Incomplete responses remain marked as incomplete.

## Validation scope

Checks include IDs, titles, level and parent relationships, legacy owner warnings or required team/member assignments, real leaf dates, date order, progress bounds, dependency references, self/ancestor/descendant links, cycles (including container completion), finish-to-start sequencing and completion eligibility. A successor may start on or after its predecessor finishes, including the same calendar date. A completed item requires completed predecessors, including inherited dependencies and prerequisite child work. Weekends are allowed. Milestones require a real reporting date, and task/subtask dates must be on or before the containing milestone reporting date. Existing project findings do not veto unrelated valid corrections; new and edited items must pass entry validation without introducing errors elsewhere.

Progress is weighted by inclusive calendar-day duration of leaf tasks/subtasks, so a task summary and its subtasks are not counted twice. It is reported progress, not independent evidence of completion.

The chart uses actual project dates, with daily columns for shorter projects and weekly/monthly columns for longer projects. Weekends are shaded in the daily view. The supported calendar has no holidays. Structural validation does not establish resource capacity, critical path, baseline performance, closure evidence, or compliance with the EA workbook template or earlier full Gantt acceptance contract.

## Connection and local state

Provider-specific code remains in `lib/openai.mjs`. The connection uses the documented local/open-source ChatGPT plan OAuth flow: PKCE, state and nonce, verified RS256 ID tokens, plan-scope checks, refresh rotation, model discovery, and inference. Requests use `store: false` and `stream: true`; completed JSON responses and SSE are both supported. There is no API-key fallback. This release implements OpenAI only.

The loopback HTTP server validates Host and same-origin/session-bound CSRF for POSTs. The renderer has no Node integration. Tokens, PKCE verifiers, chat, and unaccepted form entries stay in the app process. Accepted project changes are written to the selected project folder immediately. Non-token registration metadata is stored at `%APPDATA%\EA Local\registration\registration.json`. Project tasks are saved only to the project folder selected by the user.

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

The test suite uses synthetic data and injected model responses. It covers OAuth/security checks, stream completion, hierarchy/rollups, weekend dates, entry validation, dependency scopes/cycles, immediate CSV saves, legacy migration/backups, external-edit conflicts, automatic persistence for all mutation paths, fixed file targets, and shared AI/UI project operations.

Verified on December 17, 2026 for 0.7.0: **116/116 tests pass**. Eight new team/workspace/HTTP/tool tests cover persistence at every level, invalid selections and unchanged failed writes, membership edits/removal constraints, old-owner setup with backups/notes, externally added CSV rows and finding navigation, AI assignment IDs, schema 5 Drive copies/discovery, wizard validation, CSRF and stale revisions. Existing model persistence tests now use configured team members. Syntax and all 360 literal UI references pass, with 174 unique HTML IDs. Twenty-three runtime code/assets plus icon and package metadata match the 0.7.0 archive; the installed archive is byte-identical, ready marker reports 0.7.0 and both shortcuts target the stable executable. Native checks created Team wizard QA 20261217 through the Drive wizard with Alex QA, added Sam QA later through Teams, assigned Design the prototype to Sam QA, and verified metadata/CSV/register readback. After final rebuild/restart, the project restored, whole-team mode hid member checkboxes and Selected members showed compact, correctly labelled checkboxes in Add Item. The normal installed app restored its prior local project with Teams available and no project-file upgrade on opening. The prior 0.6.0 live Drive checksum check remains recorded; no new cloud checksum or live AI provider run is claimed for this release. Source/tree readback and local alignment are verified for commit a08b1f7.

Source locations: `desktop/main.cjs` for the native window/dialogs/menu, `desktop/preload.cjs` for the narrow view-preference bridge, `server.mjs` for HTTP/chat orchestration, `lib/teams.mjs` for team/assignment validation, `public/team-ui.js` for roster and assignment controls, `lib/project-library.mjs` for saved-project selection and restoration, `lib/drive-projects.mjs` for Drive folder settings/discovery, `lib/project-copy.mjs` for portable project copies, `public/drive-projects.js` for Drive controls, `lib/date-format.mjs` for American date presentation, `lib/workspace.mjs` for project files and record persistence, `lib/item-records.mjs` for file types, metadata checks and model path redaction, `public/item-records.js` for the Files & notes panel, `lib/hierarchy.mjs` for numbering/rollups/scopes, `lib/tools.mjs` for model tools, `lib/project.mjs` for validation/samples, `lib/finding-navigation.mjs` for finding destinations, `lib/gantt.mjs` for shared/export chart rendering, and `public/item-builder.js` for the nested Add Item form, and `public/` for the remaining interface.
