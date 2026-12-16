jest.mock('../../recording/RecordingSelectionContext', () => ({
  useRecordingSelection: () => ({
    selection: {
      summary: {
        source: {
          id: (
            require('./longReviewHarness') as typeof import('./longReviewHarness')
          ).recordingId,
        },
        durationMs: 3000,
      },
      autoPlay: false,
    },
  }),
}));
export {};
