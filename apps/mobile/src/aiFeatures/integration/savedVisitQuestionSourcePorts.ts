import type { RecordRepository } from '@orot/storage';
import type { LocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

export interface SavedVisitSourceData {
  current(signal: AbortSignal): boolean;
  run<T>(
    signal: AbortSignal,
    use: (data: AiFeatureLocalData) => Promise<T>,
  ): Promise<T>;
}
export type SavedVisitQuestionReadInput = {
  readonly appointmentId: string;
  readonly records: RecordRepository;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly currentReadOnly?: () => boolean;
} & (
  | {
      readonly sourceReader: LocalHealthEvidenceRepository;
      readonly readHealthContext?: HealthContextReader;
      readonly data?: AiFeatureLocalData;
      readonly sourceData?: never;
    }
  | {
      readonly sourceData: SavedVisitSourceData;
      readonly sourceReader?: never;
      readonly readHealthContext?: never;
      readonly data?: never;
    }
);

export function savedVisitSourcePorts(input: SavedVisitQuestionReadInput) {
  const deferred = input.sourceData;
  if (!deferred) return input;
  const sourceReader: Pick<LocalHealthEvidenceRepository, 'querySource'> = {
    querySource(id, options) {
      return deferred.run(
        options?.signal ?? new AbortController().signal,
        data => data.repository.querySource(id, options),
      );
    },
  };
  const readHealthContext: HealthContextReader = (
    window,
    topics,
    signal,
    trace,
  ) =>
    deferred.run(signal ?? new AbortController().signal, data => {
      if (!data.readHealthContext)
        throw new Error('Saved Visit period viewer unavailable');
      return data.readHealthContext(window, topics, signal, trace);
    });
  return { sourceReader, readHealthContext };
}
