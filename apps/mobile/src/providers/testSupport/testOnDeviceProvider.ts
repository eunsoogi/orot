import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';

/**
 * A test-only adapter that declares on-device processing and every text capability
 * the platform model has. It is not on any app-data allowlist, so tests use it to
 * show that a processing declaration alone never opens a local write or read path.
 */
export function testOnDeviceProvider() {
  return new InMemoryFakeLanguageModelProvider({
    id: 'test-on-device-model',
    displayName: 'Test on-device model',
    capabilities: {
      processing: 'on-device',
      streaming: true,
      structuredOutput: true,
      toolCalling: true,
    },
    response: { text: '', toolCalls: [], finishReason: 'complete' },
  });
}
