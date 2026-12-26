import { createComposerDocuments } from '../composerDocuments';

/** One synthetic recording in the composer, with the ticket of its running Send. */
export function sendHeldRecording(key: string, current: () => boolean) {
  const documents = createComposerDocuments();
  const document = {
    kind: 'recording' as const,
    row: {
      kind: 'audio_recording' as const,
      id: key,
      key,
      title: 'Synthetic recording',
      createdAt: '2026-02-01T00:00:00.000Z',
    },
    pin: {
      name: 'Synthetic recording',
      hold: async () => undefined,
      retire: () => {},
      current: () => true,
    },
  };
  documents.add(document);
  const controller = documents.begin(document);
  if (!controller) throw new Error('The synthetic Send did not start.');
  documents.admit(document, controller);
  const { signal } = controller;
  return {
    documents,
    ticket: {
      sourceId: key,
      signal,
      isCurrent: () =>
        !signal.aborted && documents.holds(document) && current(),
    },
    answered: () => documents.settle(document, controller, true),
  };
}
