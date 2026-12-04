import type { RecordRepository } from '@orot/storage';
import type { TranscriptRecordingView } from './transcriptEvidenceService';

export async function bindTranscriptReadOwner(
  view: TranscriptRecordingView,
  repository: RecordRepository,
  customLoader: unknown,
) {
  if (customLoader) return view;
  const { isCurrentLocalRecordRepository } =
    await import('../storage/secureDatabase');
  const ownerCurrent = () => isCurrentLocalRecordRepository(repository);
  return ownerCurrent() ? { ...view, ownerCurrent } : null;
}
