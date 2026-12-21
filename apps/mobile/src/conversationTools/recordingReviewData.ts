import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';

/** The app's shared local data for a recording review step, opened only
 * when the step runs, so the step's module does not load storage. */
export async function openRecordingReviewData(): Promise<AiFeatureLocalData> {
  const { openAiFeatureLocalData } =
    await import('../aiFeatures/integration/localData');
  return openAiFeatureLocalData();
}
