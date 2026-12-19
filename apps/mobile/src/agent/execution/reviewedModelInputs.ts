/** Named choices keep meal text, selected files and each image use distinct when
 * forwarding the integrated disclosure through either Settings writer. Every
 * reviewed data kind owns its own key here, never reusing another kind's key, and
 * no writer accepts a bare positional boolean. */
export type ReviewedModelInputs = {
  readonly directPhoto?: boolean;
  readonly mealRecords?: boolean;
  readonly mealGeneration?: string;
  readonly analysisPhotos?: boolean;
  readonly selectedFile?: boolean;
  readonly selectedFileGeneration?: string;
};

/** Retaining meal access and reviewing a prior file grant must name the same owner. */
export function reviewedGrantGeneration({
  mealGeneration,
  selectedFileGeneration,
}: Pick<ReviewedModelInputs, 'mealGeneration' | 'selectedFileGeneration'>) {
  if (
    mealGeneration &&
    selectedFileGeneration &&
    mealGeneration !== selectedFileGeneration
  )
    throw new Error('Saved permissions have different owners');
  return mealGeneration ?? selectedFileGeneration;
}
