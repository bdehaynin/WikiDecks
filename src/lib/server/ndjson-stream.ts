/**
 * lib/server/ndjson-stream.ts
 * ---------------------------------------------------------------------------
 * A newline-delimited JSON response whose work outlives the connection.
 *
 * Used where a client should see results one by one (a pack's cards in reveal
 * order) while the server still finishes the whole job. The work is not tied
 * to the stream: if the client disconnects part-way, events are simply
 * dropped and `run` continues to the end. That matters for purchases, where
 * a player must not be able to look at the first cards and close the
 * connection to avoid being charged.
 */

import { after } from 'next/server';

export type StreamEvent = Record<string, unknown> & { type: string };
export type StreamEmit = (event: StreamEvent) => void;

export const NDJSON_CONTENT_TYPE = 'application/x-ndjson';

/** True when the caller asked for events rather than one JSON document. */
export function wantsEventStream(request: Request): boolean {
  return (request.headers.get('accept') ?? '').includes(NDJSON_CONTENT_TYPE);
}

/**
 * Start `run` and stream what it emits, one JSON object per line. A throw from
 * `run` becomes the event `describeError` returns (it should have type
 * `error`); the stream then ends.
 */
export function ndjsonResponse(
  run: (emit: StreamEmit) => Promise<void>,
  describeError: (error: unknown) => StreamEvent,
): Response {
  const encoder = new TextEncoder();
  const state: {
    controller: ReadableStreamDefaultController<Uint8Array> | null;
    open: boolean;
  } = { controller: null, open: true };
  const emit: StreamEmit = (event) => {
    if (!state.open || !state.controller) return;
    try {
      state.controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    } catch {
      // The stream was closed under us; keep working, stop writing.
      state.open = false;
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      state.controller = controller;
    },
    cancel() {
      // The client went away. The work below still runs to completion.
      state.open = false;
    },
  });

  const work = (async () => {
    try {
      await run(emit);
    } catch (error) {
      emit(describeError(error));
    } finally {
      if (state.open) {
        state.open = false;
        try {
          state.controller?.close();
        } catch {
          // Already closed.
        }
      }
    }
  })();
  try {
    // Keep the function alive until the work has finished, even after the response ends.
    after(work);
  } catch {
    // Outside a request scope (unit tests): the promise simply runs.
  }

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': `${NDJSON_CONTENT_TYPE}; charset=utf-8`,
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
