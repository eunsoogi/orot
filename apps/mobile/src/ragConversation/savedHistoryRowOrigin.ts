import type { SavedHistoryDisplayRow } from './conversationSavedHistoryDisplay';

/** What both rows of one saved turn share. */
export const savedHistoryRowOrigin = (row: SavedHistoryDisplayRow) => ({
  restoredHistory: true as const,
  savedHistoryDisplayOnly: true as const,
  voiceTimelineOrder: { createdAt: row.createdAt, id: row.id },
  ...(row.kind === 'answer' && row.attachedFile
    ? { attachedFile: row.attachedFile }
    : {}),
});
