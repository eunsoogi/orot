import { readAutomaticSpeechAfterRestart } from '../automaticSpeechReadbackOperation';

const mockSourceId = '11111111-1111-4111-8111-111111111111';
const mockSource = { id: mockSourceId, title: 'Synthetic fixture' };
const mockSegments = [{ id: 'seg-1', text: '합성 전사' }];

jest.mock('../automaticTranscriptionProbeSupport', () => ({
  cleanupAutomaticProbeSource: jest.fn(),
  readAutomaticProbeSource: jest.fn(async () => ({
    source: mockSource,
    segments: mockSegments,
  })),
}));

jest.mock('../../src/transcription/transcriptEvidenceService', () => ({
  createTranscriptEvidenceService: () => ({
    load: async () => ({
      source: mockSource,
      segments: mockSegments,
      staleArtifacts: [],
      ownerCurrent: () => true,
    }),
    transcribe: async () => mockSegments,
  }),
}));

// XCTest serializes the bridged readback payload with JSONSerialization, which rejects Obj-C blocks.
test('readAutomaticSpeechAfterRestart omits non-serializable callbacks from loaded', async () => {
  const result = await readAutomaticSpeechAfterRestart(mockSourceId);
  expect(result.loaded).toEqual({
    source: mockSource,
    segments: mockSegments,
    staleArtifacts: [],
  });
  expect('ownerCurrent' in result.loaded).toBe(false);
});
