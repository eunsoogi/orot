import type { SqlDatabase } from '@orot/storage';
import { writeObservedVoiceCaptions } from '../../storage/conversationVoiceObservedCaptionStorage';

const callId = 'live-1-2';
const id = `voice-end:${callId}`;

/** One saved voice call of the synthetic session. */
export const syntheticCall = {
  save: (database: SqlDatabase, createdAt: string) =>
    database.transaction(async tx => {
      await tx.execute(
        'INSERT INTO conversation_voice_end_markers VALUES (?, ?, ?, ?)',
        ['session', id, createdAt, 12],
      );
      await writeObservedVoiceCaptions(
        tx,
        {
          sessionId: 'session',
          id,
          observedVoiceCaptions: {
            callId,
            status: 'observed_incomplete',
            lines: [{ order: 0, role: 'user', text: '통화에서 한 말' }],
          },
        },
        false,
      );
    }),
  remove: (database: SqlDatabase) =>
    database.execute(
      'DELETE FROM conversation_voice_end_markers WHERE id = ?',
      [id],
    ),
};
