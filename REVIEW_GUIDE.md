# Try Executive Assistant 0.7.0

This Windows desktop prototype combines project planning, task registers, Gantt views, validation, progress, teams, and item evidence. Its project tools work without an AI account. Optional ChatGPT assistance calls the same project tools used by the interface.

## Download and launch

1. Open the [0.7.0 release page](https://github.com/jp-jpi/ea-local/releases/tag/v0.7.0).
2. Under **Assets**, download **Executive-Assistant-0.7.0-Windows-x64.exe** and run it from a writable local folder. This portable launcher opens the app without an installation wizard. Its first start may take a moment while runtime files are extracted to a temporary folder.
3. Start with the local walkthrough below. **ChatGPT sign-in, Google Drive, Node.js, Excel, a terminal, and API keys are not required for this walkthrough.**

**ZIP alternative:** download **Executive-Assistant-0.7.0-Windows-x64.zip**, right-click it in File Explorer and choose **Extract All**. Open the extracted **Executive Assistant** folder and run **Executive Assistant.exe**. Keep its DLLs/resources beside it. START_HERE.txt and this guide are included. GitHub's automatically generated **Source code** archives contain source rather than a ready-to-run app.

The download is for **Windows x64**. This release does not provide a macOS or Linux application. The prototype is unsigned; Windows or institutional device policies may warn or prevent execution. If a managed computer blocks it, use an approved test computer or ask the device administrator. The source and test results remain available for review.

The ZIP app runs from its extracted folder and does not install itself system-wide. It stores project selection and view preferences in the current user's `%APPDATA%\EA Local` folder. Project files are saved in the project folder chosen during setup.

## Ten-minute local walkthrough

### 1. Inspect the built-in sample

The first launch shows a synthetic **Prototype launch** sample. Its dates and people are demonstration data. Use the **Timeline**, **Task register**, and **Files & notes** tabs. Samples are read-only.

For a wider workspace, uncheck **AI → Show AI features**. This hides the optional chat and connection controls while leaving all project features available.

### 2. Create an editable project and team

1. Select **Projects → New project**.
2. Leave **Project storage** on **Local folder** and name the project **Professor review**.
3. Under **Project teams**, name a team **Review team**. Use **+ Add member** to add **Alex** and **Sam**. These are local named records; they do not send invitations or grant file access.
4. Set **Starting register** to **Copy the synthetic launch sample**.
5. Select **Choose folder & create**, then choose a writable parent folder, such as Documents. The app creates a new **Professor review** folder there.

The milestone, tasks, dates, dependencies and progress are now editable. The copied items start assigned to the whole team.

### 3. Try individual and subset assignments

In **Task register**, select **Edit** beside **Design the prototype**. Under **Assigned to**, select **Review team**, change **Assignment** to **Selected members**, and check **Sam**. Select **Done**. The register now names Sam.

Repeat with both Alex and Sam checked to assign a subset, or choose **Whole team**. Whole-team assignments include members added later. To try later membership editing, open **Teams** beside **Projects**, add a third member, and select **Save teams**.

Milestones, tasks and subtasks support the same assignment options. Selected members requires at least one person. A member or team with assigned work must be reassigned before removal.

### 4. Test completion and date validation

In the copied sample, **Build the prototype** depends on **Design the prototype**, which starts at 60% progress. Check **Complete** on Build first. The change should be rejected with the unfinished prerequisite named. Mark Design complete, then mark Build complete; those changes should now save.

Edit a task and try a finish date of **12/23/2026**, which is after the sample milestone's **12/22/2026** reporting date. **Done** should reject the change and highlight the problem. Correct the date or select **Cancel**. The saved register remains unchanged by a rejected edit.

Use **Projects → Sample projects (read-only) → Prototype launch with validation examples** to see clickable findings. Selecting a finding navigates to its corresponding row or field. Return to Professor review through Projects to continue editing.

### 5. Add hierarchy items

Under **Task register → Add Item**, choose an existing milestone or **+ Add new milestone**. A new milestone needs a title, assignment and reporting date. **+ Add task** adds work below it; each task offers **+ Add subtask**. Tasks and subtasks are optional in this form.

Use dates on or before the milestone reporting date. For a separate example, a milestone reporting date of **01/31/2027** permits a task from **01/04/2027** to **01/05/2027**. These dates are examples, not deadlines tied to the date of evaluation.

The register's **Add task** and **Add subtask** buttons are shortcuts with their parent already selected. Accepted edits and additions save automatically; there is no separate Save project step.

### 6. Attach evidence and notes

Open **Files & notes** and select an item, or use that row's Files & notes shortcut. The heading identifies the associated milestone, task or subtask and its hierarchy.

Use **Link existing files…** to select a disposable document or spreadsheet. **All files** supports other types; **Add a file type** can register an extension such as `.cas`. Add a short note and select **Add note**. Linking a file records its location; it does not analyze the file's contents.

### 7. Inspect durable files and restart

Expand **Files and recovery → Show project folder**. The folder contains:

| File | Evidence available to inspect |
| --- | --- |
| `Task Register.csv` | Scheduling data, dependencies, progress, and readable assignment labels. Opens in Excel or a text editor. |
| `Project.ea.json` | Project settings, teams, structured item assignments, notes, file links and custom file types. |
| `Gantt.html` | A standalone browser view of the saved timeline and validation results. |
| `Validation.json` | Findings, generation time and the register's SHA-256 source hash. |
| `Backups` | Prior file versions after accepted changes. |

Close and reopen the app. It should restore Professor review and its saved changes. To read external CSV edits back into the app, use **Files and recovery → Refresh from disk**. Team/member assignments are edited through the app; the CSV Owner label is a readable export of the structured assignment.

## Optional Google Drive trial

Install and sign into **Google Drive for desktop** separately. In **Projects → Google Drive projects**, choose a dedicated folder inside its synced filesystem. **New Drive project** creates a project there. **Copy current project to Drive…** copies a whole local project and opens the Drive copy; its original stays in place.

Keep **Include files linked from outside the project folder** selected for a portable copy of the evidence. Missing linked files must be repaired or explicitly excluded. The app shows **Saved to Drive folder** after a local write. Google's client performs cloud transfer; check its sync status before opening on another computer. Use one editing session at a time.

## Optional ChatGPT trial

Check **AI → Show AI features**, select **Continue with ChatGPT**, and complete sign-in and permission review in the browser. Select a returned model and try: **“Validate this project, show its Gantt, and explain any issues.”**

An eligible account, provider availability and network access are required for AI. The connection is an optional prototype integration, not a prerequisite for evaluating project features. Account eligibility and limits may differ; this release has not been live-tested with every account. No API-key fallback is included. AI messages and selected project tool data are sent to OpenAI. Restarting requires reconnecting; it does not erase saved project files.

## Review the work and tests

- [Running development log](DEVELOPMENT_LOG.md): material changes, implementation decisions, tests, native checks, delivery and remaining limitations.
- [Git commit history](https://github.com/jp-jpi/ea-local/commits/main/): incremental source history. Earlier prototype milestones in the log are explicitly retrospective.
- [Tests](test/): 116 automated tests as of the 0.7.0 implementation. Mocked provider responses are distinguished from live account testing.
- [README](README.md): full workflows, storage formats, architecture and build instructions.

For source review, clone or download the repository. With **Node.js 22 or newer**, run `node --test` from the repository root. The tests use synthetic data and temporary folders; they do not require ChatGPT sign-in. Building the Windows app additionally requires pnpm and the pinned Electron dependencies, as described in README.

The current prototype supports up to 500 hierarchy items and 2 MB managed project files. Validation checks structure, dates, dependencies, completion eligibility and assignments. It does not establish resource capacity, critical path, a project baseline or independent proof that reported work is complete.

For feedback, describe the version, the steps taken, expected behavior and observed result. [Open a GitHub issue](https://github.com/jp-jpi/ea-local/issues) if an account is available, or send those details to the project author. Use synthetic examples when sharing an issue.
