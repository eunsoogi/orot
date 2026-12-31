import { recentConversationTable } from '../recentConversationCatalogIndex';
import { recentManualTable } from '../recentManualCatalogIndex';
import { recentSummaryTable } from '../recentSummaryCatalogIndex';
import { recentVisitTable } from '../recentVisitCatalogIndex';

/** `CREATE` statements that the startup check cannot match by itself. Each one
 * was read by hand. `installs` names what startup must hold for it; an entry
 * without `installs` never runs on the app's prepared storage. */
export type ReviewedStatements = {
  readonly count: number;
  readonly reason: string;
  readonly installs?: readonly string[];
};

const mobile = 'apps/mobile/src/';
export const reviewedStatements: Readonly<Record<string, ReviewedStatements>> =
  {
    [mobile + 'healthEvidence/evidenceIdentifierSearch.ts']: {
      count: 2,
      reason: 'Compares stored schema text. It creates nothing.',
    },
    [mobile + 'healthEvidence/healthContext/dailyReportObservationCohort.ts']: {
      count: 1,
      reason: 'Compares stored schema text. It creates nothing.',
    },
    [mobile + 'healthEvidence/healthContext/generation.ts']: {
      count: 1,
      reason: 'The whole definition comes from another file.',
      installs: ['health_context_observation_time'],
    },
    [mobile + 'healthEvidence/healthContext/healthContextCoveringIndexes.ts']: {
      count: 1,
      reason: 'The whole definition comes from a constant object.',
      installs: ['health_context_heart_covering'],
    },
    [mobile + 'healthEvidence/healthContext/stepEndIndexSql.ts']: {
      count: 1,
      reason:
        'Created once after the first display. addedIndexSchemaCookie.ts keeps listed reports open.',
    },
    [mobile + 'storage/ordinaryConversationMemoryEnrollment.ts']: {
      count: 3,
      reason: 'One definition is filled in for each memory choice.',
      installs: [
        'ordinary_conversation_memory_enrollment',
        'authored_routine_memory_enrollment',
        'authored_note_memory_enrollment',
        'visit_questions_link_memory_enrollment',
      ],
    },
    [mobile + 'storage/recentCatalogIndex.ts']: {
      count: 1,
      reason: 'One index is filled in for each Records list.',
      installs: [
        recentConversationTable,
        recentManualTable,
        recentSummaryTable,
        recentVisitTable,
      ].map(table => `${table}_order`),
    },
    [mobile + 'storage/secureDatabase.ts']: {
      count: 1,
      reason:
        'Only an E2E helper runs it, to write an old database before startup.',
    },
    [mobile + 'storage/withoutSourceEpoch.ts']: {
      count: 2,
      reason: 'Each caller gives the name and the columns of its table.',
      installs: ['conversation_cold_resumes', 'conversation_action_recovery'],
    },
    'packages/storage/src/sourceLinkedCheckpoints.ts': {
      count: 1,
      reason: 'The definitions come from a constant list.',
      installs: [
        'langgraph_checkpoint_sources_source_record_idx',
        'healthkit_sync_checkpoints_encounter_source_idx',
      ],
    },
    'packages/storage/src/tableRebuild.ts': {
      count: 1,
      reason: 'Migrations rename this table to an existing name.',
    },
  };
