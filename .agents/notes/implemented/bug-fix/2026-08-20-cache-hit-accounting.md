# Agent Note: Cache hit accounting follows provider attempts

Status: implemented

English | [中文](2026-08-20-cache-hit-accounting.zh.md)

## Problem

The conversation strip reports cache hit as a token-weighted session total. Provider usage arrives in an early `assistant/chunk` sample and may be repeated by `assistant/message`; a retry keeps the same logical `(turn, step)` while issuing a new provider request. Treating every same-step sample as a replacement loses billable usage from failed attempts. The display also needs an explicit prompt-only denominator so output tokens cannot affect the percentage.

## Decision

`tokenUsage` replaces a usage chunk only with the final assistant usage from the same provider attempt. The durable `llm/retry-started` marker clears the replacement slot, so a subsequent usage sample with the same `(turn, step)` starts a new counted attempt. The UI cache percentage divides `cacheReadTokens` by uncached input plus cache reads and writes; output tokens are excluded. The value remains a whole-session, token-weighted percentage rather than an average of step percentages.

The client fixture mirrors the retry boundary so fixture projections and the live projection have identical accounting.

## Alternatives considered

**Keep replacing by `(turn, step)` across retries.** Rejected because a failed provider attempt can emit usage before the retry and that usage is billable and durable.

**Average each request's cache percentage.** Rejected because equal weighting makes a tiny request count as much as a large request and no longer describes the session's prompt-token share.

**Include output tokens in the denominator.** Rejected because output is not prompt-cache traffic and would change the meaning of the cache metric with reasoning and answer length.

## Consequences

Successful streaming usage and its assembled assistant usage remain one sample. Provider attempts separated by a retry marker each contribute their prompt and output buckets. Sessions with a large uncached first request can still display a low percentage even when later requests hit cache; that is an accurate cumulative result. A per-request diagnostic remains necessary when investigating prefix stability.
