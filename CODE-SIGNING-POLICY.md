# Code Signing Policy — PopCorn Browser

This document states what gets signed, by whom, and from where.
It is published here because the project applies for free code
signing for open-source projects (SignPath Foundation).

## What is signed

Only these artifacts, and only when they are built by the public
GitHub Actions workflow (`.github/workflows/ci.yml`) from a **tagged
release** (`v*`) of this public repository:

- `PopCorn Browser Setup <version>.exe` — the Windows NSIS installer
  (per-user, guided wizard), built on the `windows-latest` runner
  from the tagged source with electron-builder.
- `PopCorn Browser <version>.exe` — the portable Windows executable
  (same CI run, same tagged source).
- `popcorn_<version>_amd64.deb` and `PopCorn-<version>.AppImage` —
  the Linux packages (built on the `ubuntu-latest` runner; Debian
  packages and AppImages are not Authenticode signed, this policy
  covers the Windows artifacts).

## What is NEVER signed

- No locally-built binary is ever submitted for signing — not from a
  developer machine, not from this VM, not from any other machine.
- No binary built from an untagged commit, a pull request, or any
  other branch than the tagged release commit.
- No third-party binary, no downloaded executable, no repackaged
  file that was not built from this repository's own source in CI.
- No artifact that was modified after the CI build (rebuilt,
  patched, or re-packed by hand).

## Who signs

- Signing is performed by **SignPath Foundation** (free code signing
  for open-source projects), through its GitHub Actions integration.
  The certificate is issued to SignPath Foundation; the private key
  stays on their HSM — no project member ever holds it.
- The project team only submits CI-built release artifacts for
  signing, and only the maintainers (repository owners) can trigger
  a release.

## Attribution

Free code signing provided by SignPath.io, certificate by SignPath Foundation.

## Verification

Every release lists, in its GitHub Release notes, the exact commit
SHA and tag the artifacts were built from, so anyone can rebuild
the same source and compare. The CI workflow file is public in this
repository.
