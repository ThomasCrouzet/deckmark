# Backup verification and restore drill

These scenarios define the evidence that a backup can be restored.

## Failure risks

- An export can succeed while its file is truncated, changed, or incomplete.
- A restore into an empty profile can change document or asset bytes.
- A restored workspace can refer to a document that is not there.
- A restored presentation can fail to open.
- A check can accept a file that the restore refuses, or change the file.
- A check of an old file can count as a check of the latest backup.
- New integrity data can make a backup from an older version unreadable.
- A report can disclose a passphrase, a title, a path, or document text.

## Workflows

`e2e/backup-drill.spec.ts` uses a persistent browser profile. It creates a fixed
library with notes, a presentation, a project, an image, a workspace, a template,
a snippet, a comment, a named version and a regular version. It exports an encrypted backup, closes
the browser and deletes the profile directory. It runs `deckmark backup verify` on
the file. It then restores the file into a second, empty profile and compares each
row and each content hash. It loads the workspace and opens the note and the
presentation. A backup keeps named versions and excludes regular ones. The
scenario asserts this rule in the report and in the restored profile.

Other scenarios in the file check the Settings status, the saved report, a damaged
file, a wrong passphrase, and the two library backups from release 4.1.0.

`cli/backup.test.ts` runs the real command on 22 damaged files. It calculates the
integrity data with its own code, so it also checks the documented algorithm. Each
case compares the bytes and the file times before and after the command.

```sh
npx playwright test backup-drill.spec.ts --project=chromium --workers=1
E2E_NIGHTLY=1 npx playwright test backup-drill.spec.ts --project=firefox --project=webkit --workers=1
npx vitest run cli/backup.test.ts --maxWorkers=1
```

## Evidence

The drill attaches the encrypted backup, `cli-verify.json`, `content-hashes.json`
and a screenshot of the restored presentation. The Settings scenario attaches
`verification-report.json`. The Playwright report records the command, source
revision, environment and result.
