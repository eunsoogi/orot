jest.mock('../../recording/useAutomaticRecordingTranscription', () => ({
  useAutomaticRecordingTranscription: () => ({
    cancel: jest.fn(),
    state: null,
  }),
}));
export {};
