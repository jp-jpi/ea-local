# EA Local development instructions

These instructions apply to the local application in this directory, subject to the parent project instructions and platform controls.

## Running development log

- Read `DEVELOPMENT_LOG.md`, especially Current status and Next verification steps, before substantive development or resuming this application work.
- Maintain that same file as the running local application development record. After material changes, decisions, tests, builds, user confirmations, blockers, or a handoff, append a dated history entry and refresh the current status and next action before reporting the work.
- Record the resulting behavior, relevant files/version, checks actually performed and their outcomes, unresolved issues, and the next action. Distinguish implementation from automated tests, native interface checks, and live provider checks. Do not mark an outstanding check complete without evidence.
- Preserve historical entries; add dated corrections rather than silently rewriting history. Label retrospective entries and preserve uncertainty about event dates.
- Keep README instructions consistent with the resulting application state and link to the log. Do not create parallel development logs or backlogs for the same work.
- Never log authentication secrets. Do not modify synthetic example project data merely to update this log.
- This is a manually maintained local application log. It does not replace or imply an update to EA governance records in Google Drive, and it does not authorize additional cloud changes.

## GitHub

- The public remote is `https://github.com/jp-jpi/ea-local.git`; development uses `main` tracking `origin/main`. Public visibility was explicitly authorized for academic review and verified on December 18 2026. The original offline imports are preserved on `local-import-20261203`.
- Keep the development log with the related source changes in Git. Preserve the retrospective labels on the initial history.
- Review staged paths and content before publishing. Keep authentication metadata, secrets, dependencies, build caches, generated runtimes, and real user project data out of the repository. The committed example is synthetic.
- Preserve CSV bytes and their validation hashes according to `.gitattributes`. Store large release binaries separately from source history.
- Preserve existing remote history. Do not force-push or change repository visibility without explicit authorization.
- Verify the remote commit and contents after publishing; a local commit alone is not a completed GitHub upload. Terminal GitHub credentials are not configured; the initial upload used the connected GitHub tools. Record release uploads separately from source publication.
