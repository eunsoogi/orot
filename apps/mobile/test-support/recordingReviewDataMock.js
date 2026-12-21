/* global jest */

// Host app tests do not have the iOS SQLCipher bridge. A recording review
// step still builds the shared tools; in Jest they read an empty local store.
// Tests of those tools pass their own synthetic data.
jest.mock('../src/conversationTools/recordingReviewData', () => {
  const empty = async () => [];
  const data = {
    rag: { index: async () => {}, search: empty },
    memoryStorage: { listRecords: empty },
    loadMemoryRecords: empty,
  };
  return { openRecordingReviewData: async () => data };
});
