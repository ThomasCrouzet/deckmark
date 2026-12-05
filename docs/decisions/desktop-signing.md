# Desktop signing decision

- Date: 2026-10-31
- Status: superseded on 2026-11-29 by macOS Developer ID signing and notarization
- Owner: Thomas Crouzet

The revisit trigger 1 of this decision is met: an Apple Developer ID certificate is
available. The Desktop workflow now signs and notarizes the macOS disk image and
publishes a Homebrew cask. The Windows installer stays unsigned. The sections below
record the earlier decision and the reason for it.

## Current state

The installers were unsigned when this decision was recorded. macOS could show
a Gatekeeper warning. Windows can show a SmartScreen warning. The release
workflow publishes SHA-256 checksums and creates a GitHub build provenance
attestation. The application uses Tauri, and the build runs in the project
GitHub Actions workflow.

The stable source release and the installers were separate at that time: the
installers went to a `desktop-v*` prerelease. The web PWA remains the primary
distribution path. The two channels are now one release per version, with a
keyless Sigstore signature of the checksum file.

## Decision

Version 2.1.0 does not add code signing. The project keeps the then unsigned
installers and the published checksum and provenance records. This decision
avoids a recurring certificate cost before the project has a measured download
base and a support process for installation warnings.

## Consequences

- Users must verify the checksum and accept the operating-system warning.
- The project cannot claim a warning-free desktop installation.
- macOS notarization and Windows Authenticode remain open work.
- The release note must repeat the unsigned installer limit.

## Revisit trigger

Revisit this decision when one of these conditions is true:

1. A signing certificate is available for Apple Developer ID or Windows
   Authenticode.
2. Desktop downloads exceed 1,000 in a 90 day period.
3. A security report shows that users cannot verify an installer.
4. The project publishes a desktop build outside GitHub Releases.
5. A distribution channel requires a signed installer.

Record the certificate owner, cost, rotation plan, and notarization steps before
the change. Ship the signed build through the stable release first.
