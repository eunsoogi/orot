import { AppleFoundationModelsProvider } from '../src';
import { FakeNativeBridge } from './providerTestSupport';
import { nativeFailure } from '../src/helpers';

test('keeps native safety refusal distinct from unsupported input and app failures', () => {
  expect(nativeFailure({ code: 'SAFETY_REFUSAL', message: 'Model declined' })).toEqual({
    code: 'safety_refusal',
    message: 'Model declined',
    retryable: false,
  });
  expect(nativeFailure({ code: 'UNSUPPORTED_INPUT' }).code).toBe('unsupported_input');
  expect(nativeFailure({ code: 'GENERATION_FAILED' }).code).toBe('internal_error');
});

test('preserves a typed, nonretryable context limit from a native stream without private text', async () => {
  const native = new FakeNativeBridge();
  native.packets = [
    { type: 'error', code: 'CONTEXT_LIMIT_EXCEEDED', message: 'Private native details' },
  ];
  const apple = new AppleFoundationModelsProvider(native);
  const received = [];
  for await (const result of apple.stream({ messages: [{ role: 'user', content: 'synthetic' }] })) {
    received.push(result);
  }
  expect(received).toEqual([
    {
      ok: false,
      error: {
        code: 'context_limit',
        message: 'The selected Apple model context was exceeded.',
        retryable: false,
      },
    },
  ]);
  expect(native.generateCount).toBe(0);
});
