import type { LocalRecordQueryService } from '@orot/agent-runtime';
import type { EvidenceChunk, PersistedEvidenceReader } from '@orot/rag';
import type { RecordRepository } from '@orot/storage';
import type { EvidenceRecordIdentity } from '../../healthEvidence/currentEvidenceChunks';
import type { VisitQuestionEvidenceItem } from './taskContract';

export type VisitQuestionQueryPort = Pick<
  LocalRecordQueryService<unknown, unknown, unknown, unknown, unknown>,
  'queryNextConfirmedCalendarAppointment' | 'searchMemory'
>;

export type VisitQuestionEvidenceRepository = Pick<RecordRepository, 'get'> &
  PersistedEvidenceReader;

export type VisitQuestionChunkBuilder = (
  repository: PersistedEvidenceReader,
  selection?: {
    readonly query?: string;
    readonly documentsOnly?: boolean;
    readonly identities?: readonly EvidenceRecordIdentity[];
    readonly signal?: AbortSignal;
  },
) => Promise<EvidenceChunk[]>;

export type RevalidateVisitEvidence = (
  citations: readonly VisitQuestionEvidenceItem[],
  options?: {
    readonly allowEmpty: boolean;
    /** The save transaction checks the visit and its records itself. */
    readonly atSave?: boolean;
  },
) => Promise<boolean>;
