import type { SelectedFileTransfer } from './selectedFileConsentScope';

/** Named choices keep selected files and each image use distinct when
 * forwarding the integrated disclosure through either Settings writer. Every
 * reviewed data kind owns its own key here, never reusing another kind's key, and
 * no writer accepts a bare positional boolean. */
export type ReviewedModelInputs = {
  readonly directPhoto?: boolean;
  readonly analysisPhotos?: boolean;
  /** The disclosed transfer; its name keeps the two policies apart. */
  readonly selectedFile?: SelectedFileTransfer;
  readonly selectedFileGeneration?: string;
};
