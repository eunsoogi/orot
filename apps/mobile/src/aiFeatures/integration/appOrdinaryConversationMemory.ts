import { scheduleStatementMemory } from '../../memory/scheduleStatementMemory';
import type { OrdinaryConversationMemoryPort } from '../../ragConversation/ordinaryConversationMemoryTask';
import { saveOrdinaryConversationMemoryNote } from '../../storage/ordinaryConversationMemoryNote';

/** The genuine app uses its native shared protected database, not fixture data. */
export const appOrdinaryConversationMemory: OrdinaryConversationMemoryPort = {
  capture(scope) {
    // Admission must synchronously snapshot the device owner before its first
    // async DB lookup; a dynamic import here would open a grant-change gap.
    const owner =
      require('../../storage/ordinaryConversationMemoryDeviceOwner') as typeof import('../../storage/ordinaryConversationMemoryDeviceOwner');
    if (scope === 'authored-note')
      return owner.authoredNoteMemoryDeviceOwner.captureAdmission();
    return scope === 'authored-routine'
      ? owner.authoredRoutineMemoryDeviceOwner.captureAdmission()
      : owner.captureOrdinaryConversationMemoryAdmission();
  },
  async save(capture, source, current) {
    const saved = await saveOrdinaryConversationMemoryNote(
      capture,
      source,
      true,
      current,
    );
    // The note is written after the answer, whose own indexing run is over.
    if (saved) scheduleStatementMemory(capture.database);
    return saved;
  },
};
