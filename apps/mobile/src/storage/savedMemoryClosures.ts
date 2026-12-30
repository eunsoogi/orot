import {
  holdsConversationNotes,
  notesWithoutConversation,
} from './conversationNoteSources';
import type { SourceChange } from './savedMemoryChanges';
import { namedByMemory } from './savedMemorySources';

/** Changes that close a source without a write to its own row. Each one is
 * written down here in the same transaction. Otherwise only a later read of the
 * memory list would find it, and what was saved over the memory would stay open
 * until then. */
export function savedMemoryClosures(
  present: ReadonlySet<unknown>,
): readonly SourceChange[] {
  // The person deleted the conversation that a note was kept from.
  const note = {
    reads: holdsConversationNotes(present) ? undefined : 'no conversation',
    cited: holdsConversationNotes(present)
      ? `s.record_kind IN ('manual_history', '') AND s.record_id IN (${notesWithoutConversation(present)})`
      : '0',
  };
  return [
    {
      name: 'hidden_note',
      table: 'conversation_artifact_sessions',
      event: 'UPDATE OF hidden',
      when: 'NEW.hidden <> 0',
      ...note,
    },
    // Every removal of a conversation also writes this row.
    {
      name: 'removed_note',
      table: 'conversation_artifact_removed_sessions',
      event: 'INSERT',
      ...note,
    },
    // The message that asked for the note was deleted from its conversation.
    {
      name: 'unsourced_note',
      table: 'ordinary_conversation_memory_notes',
      event: 'DELETE',
      when: `EXISTS (SELECT 1 FROM conversation_artifact_sessions kept WHERE kept.id = OLD.session_id AND kept.hidden = 0)`,
      ...note,
    },
    ...(present.has('conversation_change_sources')
      ? [
          {
            name: 'unsourced_change',
            table: 'conversation_change_sources',
            event: 'DELETE' as const,
            when: `EXISTS (SELECT 1 FROM conversation_artifact_sessions kept WHERE kept.id = OLD.session_id AND kept.hidden = 0)`,
            ...note,
          },
        ]
      : []),
    // A correction adds a new revision and keeps the row of the earlier one.
    {
      name: 'corrected_transcript',
      table: 'transcript_segments',
      event: 'INSERT',
      when: "json_extract(NEW.payload_json, '$.supersedesId') IS NOT NULL",
      cited:
        "s.record_kind IN ('transcript_segment', '') AND s.record_id = json_extract(NEW.payload_json, '$.supersedesId')",
    },
    // The memory store refuses a removed ID whatever its kind.
    {
      name: 'removed_id',
      table: 'agent_memory_removed_sources',
      event: 'INSERT',
      cited: `s.record_id = NEW.source_id AND s.record_kind <> 'reviewed_memory' AND ${namedByMemory('NEW.source_id')}`,
    },
  ];
}
