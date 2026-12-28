import { decodeConversationArtifact } from '../conversationArtifactCodec';

const artifact = {
  id: 'turn',
  sessionId: 'session',
  createdAt: '2035-01-01T00:00:00.000Z',
  providerId: 'synthetic',
  modelId: 'synthetic',
  status: 'complete',
  question: 'Synthetic question?',
  answer: 'Synthetic answer.',
  sources: [],
  citations: [],
};
const file = { name: 'note.txt', mediaType: 'text/plain', cited: true };
const decode = (attachedFile: unknown) =>
  decodeConversationArtifact(JSON.stringify({ ...artifact, attachedFile }));

test('a saved turn keeps the name, kind and use of its file', () => {
  expect(decode(file)).toEqual({ ...artifact, attachedFile: file });
  expect(decode({ mediaType: 'application/pdf', cited: false })).toEqual({
    ...artifact,
    attachedFile: { mediaType: 'application/pdf', cited: false },
  });
});

test.each([
  null,
  'note.txt',
  { ...file, mediaType: 'image/png' },
  { ...file, cited: 'yes' },
  { ...file, contentHash: 'sha256:' + 'a'.repeat(64) },
  { ...file, sections: [{ text: 'Synthetic text' }] },
])('damaged file metadata is dropped and the answer stays: %#', value => {
  expect(decode(value)).toEqual(artifact);
});
