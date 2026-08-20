# Agent Note: Preserve and render GPT reasoning summary parts

Status: implemented

English | [中文](2026-08-19-gpt-reasoning-summary-presentation.zh.md)

## Problem

OpenAI Responses can emit several summary parts for one reasoning item. The GPT adapter concatenated complete-response parts without a separator and ignored `summary_index` while streaming, producing text such as `**Inspecting****Planning**`. The Think row then rendered that Markdown source as plain text inside a fixed one-line horizontal scroller. Users saw asterisks and several semantic summaries compressed into one line.

The collapsed sidebar mark had a related geometry defect: its new GPT path still used the old wide logo view box and unequal SVG dimensions, so the 24px mark looked vertically compressed inside the square rail control.

## Decision

The GPT Responses translator preserves reasoning summary boundaries. Complete payload parts are joined with a blank line. Streaming `response.reasoning_summary_text` events use `summary_index` to insert the same paragraph boundary, and a `.done` event contributes only text not already received through deltas. Replay retains the resulting Markdown source in the existing reasoning block; no new session event or durable format is introduced.

`ReasoningRow` renders both its collapsed and expanded content through the shared untrusted `MarkdownText` pipeline. The collapsed surface is a three-line vertical viewport: live output follows its lower edge, while settlement returns to the top. Expanding replaces that viewport with the complete Markdown in normal page flow and does not auto-scroll the reading surface. Strong markers therefore become semantic `<strong>` content instead of visible `**`, and separate GPT summary parts remain separate paragraphs.

`GptLogo` uses equal width and height with a square `0 0 24 24` coordinate system. The collapsed rail swaps this square product mark for the panel affordance without stretching either glyph.

This supersedes the historical [one-line horizontal follower](../../archived/feature/2026-08-02-web-thinking-tail-scroll.md), whose implementation-specific rationale no longer owns current behavior.

## Alternatives considered

**Strip Markdown punctuation before rendering.** A regex can hide simple asterisks but destroys emphasis semantics, mishandles incomplete streaming syntax, and duplicates the established safe Markdown parser.

**Keep one line and insert spaces between summary parts.** This removes the most obvious concatenation artifact but still compresses distinct GPT summaries into an unreadable ticker and gives headings, code, or lists no semantic rendering.

**Auto-scroll the expanded body.** The expanded body is a reading surface. Moving it as new deltas arrive would compete with a user reading earlier content, so only the bounded collapsed viewport follows output.

## Verification

Adapter tests cover complete and streamed multi-part summaries, including delta plus done de-duplication. Client tests cover Markdown rendering, paragraph separation, vertical tail following, settlement reset, and expanded disclosure behavior. Icon and sidebar snapshots pin square logo dimensions and the rail class.

## Consequences

The visible Think summary now follows Responses semantics instead of byte concatenation. Rendering costs are bounded in the collapsed state, the full source remains available on expansion, and no raw Markdown control markers are intentionally exposed. A provider that omits `summary_index` remains compatible but cannot supply boundaries the wire did not identify.
