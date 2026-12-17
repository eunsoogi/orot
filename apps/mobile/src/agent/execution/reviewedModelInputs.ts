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
};
