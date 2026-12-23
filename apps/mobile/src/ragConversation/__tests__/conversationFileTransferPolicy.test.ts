import { shouldBlockTextOnlySendForFileDraft } from '../conversationFileTransferPolicy';

test('blocks text-only send while a file selection is pending or staged', () => {
  expect(
    shouldBlockTextOnlySendForFileDraft({ pending: false, staged: false }),
  ).toBe(false);
  expect(
    shouldBlockTextOnlySendForFileDraft({ pending: true, staged: false }),
  ).toBe(true);
  expect(
    shouldBlockTextOnlySendForFileDraft({ pending: false, staged: true }),
  ).toBe(true);
});
