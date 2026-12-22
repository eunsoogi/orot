import { prepareDiseaseSharedTools } from './diseaseSharedTools';

/** Bind the shared tool offer to the Disease Possibility analysis. */
export function prepareAnalysisFeatureToolScope(
  input: Omit<Parameters<typeof prepareDiseaseSharedTools>[0], 'feature'>,
) {
  return prepareDiseaseSharedTools({
    ...input,
    feature: 'disease-possibility',
  });
}
