import type { SelectedFileTransfer } from '../agent/execution/selectedFileConsentScope';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import type { SelectedApiDocument } from '../providers/apiKey/apiKeyProviderTypes';

type Lease = {
  current(): boolean;
  subscribe(listener: () => void): () => void;
};

/** The exact model a person sent this file to. The turn uses this instance and
 * never resolves another one, so the consented adapter is the one that runs. */
export type ConversationFileRoute = Lease & {
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
};

/** Live permission for this file to leave the device, for one transfer kind. */
export type ConversationFileGrant = Lease & {
  readonly transfer: SelectedFileTransfer;
};

export type ConversationFileSections = readonly Readonly<{
  text: string;
  pageNumber?: number;
}>[];

/** One file attached to one question. It stays in memory for that question. */
export type SelectedConversationFile = {
  readonly sourceId: string;
  readonly contentHash: string;
  readonly mediaType: 'application/pdf' | 'text/plain';
  /** Text extracted on the device. It is the evidence only when there is no
   * `original`; otherwise it is shown when the source opens and is never sent.
   * Empty when an original has no text that can be shown. */
  readonly sections: ConversationFileSections;
  /** Present exactly when the route's adapter declares the document capability. */
  readonly original?: SelectedApiDocument;
  readonly route: ConversationFileRoute;
  /** Absent only when nothing leaves the device. */
  readonly grant?: ConversationFileGrant;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly protectedCurrent: () => Promise<boolean>;
  /** Checks the lock state anew for each press on the source. Never the check of
   * the turn, which one lock ends for good. */
  readonly citationProtection?: (current: () => boolean) => Promise<boolean>;
  readonly confirm?: never;
  readonly holdRevision?: never;
};
