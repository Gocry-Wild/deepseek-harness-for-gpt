# Agent Note: Optional platform packages do not block third-party notices

Status: implemented

English | [中文](2026-08-19-optional-platform-notice-resolution.zh.md)

## Problem

The third-party notice generator scans every platform payload declared by the Claude Agent SDK, but pnpm may leave an optional package's virtual-store directory empty when that platform is not installed on the current host. A prefix match then raised `ENOENT` instead of allowing the generator to skip that unavailable payload.

## Decision

`virtualManifest()` checks that the prefix-matched manifest exists before reading it and falls through to the content scan when it does not. The notice generator therefore verifies every installed payload and tolerates absent platform payloads while still failing when no payload is installed or an installed manifest disagrees with the SDK declaration.

The regression suite includes an empty prefix directory followed by a valid content-scan match. The committed `THIRD_PARTY_NOTICES.md` remains generated from workspace manifests and is unchanged by this compatibility fix.

## Alternatives considered

**Install every platform package on every host:** This increases install cost and still leaves a fragile dependency on registry availability; it does not match pnpm's optional-platform behavior.

**Remove platform payloads from the notice document:** This would hide packages that the SDK declares and would weaken disclosure for published artifacts.

**Read the lockfile instead of installed manifests:** The lockfile identifies versions but does not provide the installed package metadata and declared license fields that this gate verifies.

## Consequences

Cross-platform clean checkouts can run the notice gate with only the optional payloads available on that host. The gate still requires at least one installed payload and retains strict version, package identity, and license checks for every payload it finds.
