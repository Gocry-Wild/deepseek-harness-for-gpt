# Agent Note: Bound summary-less Responses reasoning items

Status: implemented

English | [中文](2026-08-19-bound-empty-responses-reasoning.zh.md)

## Problem

A Responses-compatible relay can emit an unbounded sequence of `response.output_item.added` and `response.output_item.done` events for reasoning items that contain no summary text. Projecting each item as an empty reasoning block makes every event look like model progress, keeps the stream idle watchdog rearmed, grows the session log, and leaves the turn running without text, a tool call, or a terminal event.

Reasoning items may still carry an id or `encrypted_content` that a stateless continuation needs. Dropping every summary-less item prevents the visible flood but loses provider-native replay information or changes its order relative to visible response blocks.

Empty text, tool-argument, and reasoning-summary delta events create the same watchdog bypass when the translator emits empty chunks. Some relays also send hidden reasoning incrementally but reserve every visible item for the complete output on `response.completed`; treating any prior hidden item as incremental output then discards the terminal answer.

## Decision

The GPT Responses translator opens reasoning items internally but emits a reasoning block only after summary text arrives. A completed summary-less item remains outside the visible block sequence. Its id and encrypted content are stored in response-level `hiddenReasoning` metadata together with the number of visible blocks that precede it; per-block replay metadata therefore stays aligned with emitted content. The serializer reinserts encrypted items at that position, and uses an item reference for an id-only item only when response storage is explicitly enabled.

One response accepts at most 32 unresolved reasoning items, at most 32 completed reasoning items without summary text, and at most 32 empty text, tool-argument, or reasoning-summary delta events. Any overflow is a `MALFORMED_RESPONSE` adapter failure. Empty deltas neither open a block nor produce a chunk. These bounds are fixed malformed-wire safety invariants rather than deployment tuning options. A terminal response with only hidden reasoning remains an empty response because it contains no model-visible answer or executable tool call.

When a stream contains only hidden reasoning before `response.completed`, the translator carries replayable hidden items into complete-payload lowering and de-duplicates item ids already present in the terminal output. The terminal answer, usage, citations, finish reason, and hidden replay positions then share the complete-payload path.

## Alternatives considered

**Emit every reasoning item immediately.** This preserves direct block alignment but lets empty relay traffic bypass the idle timeout and exposes transport artifacts as blank Think rows.

**Drop all summary-less reasoning metadata.** This keeps the transcript clean but prevents stateless encrypted-reasoning replay and can remove an item that the provider expects before the following tool call.

**Add only a total stream deadline.** A wall-clock limit eventually stops the turn but does not prevent session-log growth before expiry, and it conflates malformed output-item floods with legitimate long-running reasoning streams.

## Verification

Translator tests cover invisible encrypted reasoning with aligned replay metadata, exactly one visible start for streamed summary text, failure on the first item beyond each fixed bound, complete JSON payload overflow, empty delta suppression, and a hidden reasoning prefix followed by terminal complete output. Serialization tests preserve multiple hidden items at both zero and nonzero visible-block positions. The captured failure pattern contains 2,514 empty starts and 2,513 empty ends over one model step; the regression fixture reaches the same structural failure without a live relay.

## Consequences

Empty reasoning and delta transport events no longer render or keep a malformed stream alive indefinitely. Valid text, tool arguments, and reasoning summaries continue to stream incrementally, and provider-native encrypted reasoning remains replayable without adding empty content blocks. Relays that use many summary-less reasoning items or empty deltas as a private streaming dialect fail explicitly after 32 events and must expose Responses-compatible item and delta semantics.
