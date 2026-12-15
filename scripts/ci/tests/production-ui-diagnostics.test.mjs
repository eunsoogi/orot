import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizedTrace } from '../production-ui-diagnostics.mjs';

test('trace keeps typed lifecycle fields and never emits untrusted message contents', () => {
  const event = {
    event: 'sdk_generation_completed',
    requestId: 'request-1',
    bridgeCallId: 'call-1',
    identityOrigin: 'bridge',
    sdkCallId: 'unavailable',
    bytes: 42,
    prompt: 'private',
  };
  const lines = [
    JSON.stringify({ eventMessage: '[OROT_NATIVE_TOOL] ' + JSON.stringify(event) }),
    JSON.stringify({ eventMessage: 'unrelated private content' }),
  ].join('\n');
  assert.deepEqual(sanitizedTrace(lines), [
    {
      event: 'sdk_generation_completed',
      requestId: 'request-1',
      bridgeCallId: 'call-1',
      identityOrigin: 'bridge',
      sdkCallId: 'unavailable',
      bytes: 42,
    },
  ]);
  assert.deepEqual(sanitizedTrace('{broken'), []);
});

test('a stopped generation and its continuation stay distinct from a completed answer', () => {
  const fields = {
    requestId: 'request-2',
    bridgeCallId: 'call-2',
    identityOrigin: 'bridge',
    sdkCallId: 'unavailable',
  };
  const events = ['sdk_generation_stopped_after_result', 'sdk_session_continued'];
  const lines = [...events, 'unknown']
    .map((event) =>
      JSON.stringify({
        eventMessage:
          '[OROT_NATIVE_TOOL] ' + JSON.stringify({ event, ...fields, result: 'private' }),
      }),
    )
    .join('\n');
  assert.deepEqual(
    sanitizedTrace(lines),
    events.map((event) => ({ event, ...fields })),
  );
});
