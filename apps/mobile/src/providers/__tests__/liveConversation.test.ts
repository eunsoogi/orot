import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  forLiveConversation,
  releaseLiveConversation,
} from '../liveConversation';

test('every release reaches context that a running turn kept again', async () => {
  let held = false;
  const provider = {
    generate: async () => {
      held = true;
    },
    releaseConversation: () => {
      held = false;
    },
    continuesConversation: (id?: string) => held && id === 'saved:1',
  } as unknown as LanguageModelProvider;
  const live = forLiveConversation(provider, { id: 'saved', version: 1 });
  const request = { messages: [] };

  await live.generate(request);
  expect(live.continuesConversation!()).toBe(true);
  releaseLiveConversation();
  expect(held).toBe(false);

  // The same turn asks once more after its conversation was closed.
  await live.generate(request);
  releaseLiveConversation();
  expect(held).toBe(false);
  expect(live.continuesConversation!()).toBe(false);
});
