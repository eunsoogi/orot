import type { LocalRecordQueryService } from '@orot/agent-runtime';
import type { EvidenceChunk, PersistedEvidenceReader } from '@orot/rag';
import type { RecordRepository } from '@orot/storage';
import type { EvidenceRecordIdentity } from '../../healthEvidence/currentEvidenceChunks';

export type VisitQuestionQueryPort = Pick<
  LocalRecordQueryService<unknown, unknown, unknown, unknown, unknown>,
  'queryNextConfirmedCalendarAppointment'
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
