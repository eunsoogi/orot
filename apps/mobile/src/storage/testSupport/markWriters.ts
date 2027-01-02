import {
  conversation,
  memory,
  period,
  records,
  results,
  rows,
} from './sourceKinds';

type Writer = Readonly<{
  /** The product files that write the mark, also inside a trigger. Without one
   * only an earlier build wrote it. */
  files: readonly string[];
  /** The sources whose ID it writes. */
  kinds: readonly string[];
  /** Where that ID comes from. */
  ids: string;
}>;
const [answer, summary, research] = results as [string, string, string];
const [, statement] = conversation as [string, string];
const messages = [statement, answer];
/** What a Conversation holds. A daily or health summary belongs to none. */
export const ofConversation = [...conversation, answer, research];
const notesToo = [...ofConversation, 'manual_history'];

/** Every code that writes a mark table, with the kinds of the IDs that it can
 * write. The table of marks takes from here which cells can exist, and
 * markWriters.test.ts fails when a file that is not listed writes one. */
export const markWriters: Readonly<Record<string, readonly Writer[]>> = {
  source_deletion_tombstones: [
    {
      files: ['sourceDeletionMigrations.ts'],
      kinds: [...records, ...conversation, ...results],
      ids: 'a deleted source record, its transcripts and all that was made from it',
    },
  ],
  agent_memory_removed_sources: [
    {
      files: ['agentMemoryDeletionMarkers.ts'],
      kinds: [...records, ...conversation, ...results, memory],
      ids: 'the IDs that a deletion in the app names',
    },
    {
      files: [
        ...['researchArtifactGuards.ts', 'rewrittenResultRemoval.ts'],
        'visitQuestionGeneratedSources.ts',
      ],
      kinds: results,
      ids: 'a closed AI result that a question or result cites',
    },
    {
      files: [
        ...['authoredMemoryRetirementSchema.ts', 'savedMemoryChanges.ts'],
        'userStatementMemoryGuards.ts',
      ],
      kinds: [memory],
      ids: 'a memory that was deleted, replaced or closed',
    },
    {
      files: [],
      kinds: [period],
      ids: 'a version of a health period whose records changed (#213)',
    },
  ],
  typed_deletion_markers: [
    {
      files: ['sourceDeletionFenceWrites.ts', 'typedDeletionMarkers.ts'],
      kinds: [...records, ...conversation, ...results],
      ids: 'the kind of an ID in the two tables above',
    },
    {
      files: [
        ...['agentMemoryDeletionMarkers.ts', 'retiredMemoryRecovery.ts'],
        'reviewedMemoryDeletion.ts',
      ],
      kinds: [memory],
      ids: 'a memory that the person deleted or that lost its source',
    },
  ],
  conversation_deleted_artifacts: [
    {
      files: [
        'conversationParentMutationTriggers.ts',
        'singleAnswerDeletion.ts',
      ],
      kinds: [...conversation, answer],
      ids: 'a deleted message, also one with a photo, and answers built on it',
    },
  ],
  conversation_artifact_removed_sessions: [
    {
      files: [
        ...['conversationArtifactSchema.ts', 'conversationArtifactStorage.ts'],
        'conversationSessionDeletion.ts',
        'removeOwnedConversationSession.ts',
        'conversationSessionDeletionRows.ts',
      ],
      kinds: notesToo,
      ids: 'a deleted Conversation, with everything that it holds',
    },
  ],
  legacy_symptom_deleted: [
    {
      files: ['legacySymptomDeletion.ts'],
      kinds: ['symptom_entry'],
      ids: 'a deleted symptom',
    },
  ],
  transcript_artifact_staleness: [
    {
      files: ['transcriptEvidence.ts'],
      kinds: rows,
      ids: 'a record made from a transcript, by the tables of the records',
    },
  ],
  conversation_invalid_parents: [
    {
      files: [
        'conversationParentMutationTriggers.ts',
        'conversationPromptCheckpointSchema.ts',
        'voiceCallDeletion.ts',
      ],
      kinds: messages,
      ids: 'a deleted or rewritten answer, or a part of a deleted voice call',
    },
  ],
  conversation_artifact_withdrawn_sources: [
    {
      files: ['conversationSourceWithdrawals.ts'],
      kinds: messages,
      ids: 'an answer that lost a source',
    },
  ],
  conversation_request_removed_sources: [
    {
      files: [
        ...[
          'conversationRequestSources.ts',
          'conversationSessionDeletion.ts',
          'conversationSessionVisibility.ts',
        ],
        'removedAttachmentArtifact.ts',
      ],
      kinds: messages,
      ids: 'the file of a request, which stands for the answer to it',
    },
  ],
  conversation_invalid_summaries: [
    {
      files: [
        ...[
          'conversationArtifactSchema.ts',
          'conversationSourceWithdrawals.ts',
        ],
        ...['dailyReportInvalidation.ts', 'standaloneSummaryBodyReceipts.ts'],
        'summaryParentMutationGuards.ts',
      ],
      kinds: [summary],
      ids: 'a summary',
    },
  ],
  research_artifact_invalid: [
    {
      files: ['researchArtifactGuards.ts'],
      kinds: [research],
      ids: 'a rewritten research result',
    },
  ],
  saved_report_source_edits: [
    {
      files: ['olderReportClosures.ts', 'savedReportSourceEdits.ts'],
      kinds: results,
      ids: 'a saved result whose source changed',
    },
  ],
  saved_memory_changes: [
    {
      files: ['savedMemoryChanges.ts', 'savedMemorySourceState.ts'],
      kinds: [memory],
      ids: 'a memory that lost a source',
    },
  ],
  saved_period_record_marks: [
    {
      files: ['periodRecordMarks.ts'],
      kinds: [...results, memory, period],
      ids: 'a result or memory over a health period whose record changed',
    },
  ],
  // The columns below belong to a Conversation as a whole.
  conversation_artifact_sessions: [
    {
      files: [
        ...[
          'continuousConversationStorage.ts',
          'conversationArtifactStorage.ts',
        ],
        ...['conversationSessionVisibility.ts'],
        'removeOwnedConversationSession.ts',
        'conversationSessionDeletionRows.ts',
      ],
      kinds: notesToo,
      ids: 'a new or finally deleted Conversation',
    },
  ],
  conversation_artifact_generation: [
    {
      files: ['conversationArtifactAppend.ts', 'conversationArtifactSchema.ts'],
      kinds: notesToo,
      ids: 'the first generation; nothing raises it',
    },
  ],
};
export const markTables = Object.keys(markWriters);

/** The kinds that the listed code can name in this table, in table order. */
export const writtenKinds = (table: string) => [
  ...new Set(markWriters[table]!.flatMap(({ kinds }) => kinds)),
];
