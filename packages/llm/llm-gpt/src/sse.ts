/**
 * Decode an OpenAI Responses SSE byte stream into semantic event frames.
 * `eventsource-parser` owns framing, UTF-8, CRLF, BOM, comments, and
 * multi-data-field handling; this module preserves the event name for the
 * Responses translator and reports comments as transport activity.
 *
 * @module @deepseek-ai/dsh-llm-gpt/sse
 */

import { EventSourceParserStream } from 'eventsource-parser/stream'

/** One server-sent event after framing and UTF-8 decoding. */
export interface SseEvent {
  /** Responses event names such as `response.completed`. */
  event?: string
  /** Concatenated `data:` field payload. */
  data: string
}

/** Decode a byte stream into Responses SSE events. */
export async function* parseSseEvents(
  stream: ReadableStream<BufferSource>,
  onComment?: (comment: string) => void,
): AsyncGenerator<SseEvent> {
  const events = stream
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream({ onComment }))
  for await (const event of events) {
    yield {
      ...event.event === undefined || event.event.length === 0 ? {} : { event: event.event },
      data: event.data,
    }
  }
}
