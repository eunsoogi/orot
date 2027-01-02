import { loadConversationHistory } from '../conversationHistorySources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

test('an unknown read error is never taken for a missing turn', async () => {
  const readSession = jest
    .fn()
    .mockRejectedValue(new Error('Synthetic database failure'));
  const question = 'Synthetic prior question';
  await expect(
    loadConversationHistory({
      session: { id: 'session', version: 2 },
      retainedHistory: [{ id: 'synthetic-turn', question }],
      messages: [{ role: 'user', content: question }],
      data: {
        conversationArtifactDiscovery: async () => ({
          readSession,
          activeSessionVersion: async () => 2,
        }),
      } as never,
      registry: new LocalEvidenceReferenceRegistry(),
      signal: new AbortController().signal,
      recoverImplicitHistory: true,
    }),
  ).rejects.toThrow('Synthetic database failure');
  expect(readSession).toHaveBeenCalledTimes(1);
});
