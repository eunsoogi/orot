import { NativeModules } from 'react-native';
import type { LanguageModelRequest } from '@orot/model-runtime';
import type { TranscriptEvidenceSegment } from '@orot/domain';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';

/** Synthetic bridge for exercising the normal Apple route on the host. */
function installSyntheticAppleTranscriptPages(
  sourceId: string,
  segments: readonly unknown[],
  currentProtection: () => string | null,
) {
  const attempts = new Map<string, string>();
  NativeModules.OrotAppleTranscriptPages = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    async open(operation: string, source: string) {
      const protection = currentProtection();
      if (source !== sourceId || !protection) return null;
      attempts.set(operation, protection);
      return {
        operation,
        source,
        owner: 'synthetic-owner',
        revision: 'synthetic-revision',
        protection,
      };
    },
    isCurrent: ({
      operation,
      protection,
    }: {
      operation: string;
      protection: string;
    }) =>
      attempts.get(operation) === protection &&
      currentProtection() === protection,
    isProtectionCurrent: ({
      operation,
      protection,
    }: {
      operation: string;
      protection: string;
    }) =>
      attempts.get(operation) === protection &&
      currentProtection() === protection,
    async readPage(receipt: { operation: string }, index: number) {
      if (!attempts.has(receipt.operation)) return null;
      return {
        receipt,
        page: {
          segments: segments.slice(index * 8, index * 8 + 8),
          done: (index + 1) * 8 >= segments.length,
        },
      };
    },
    retire: (operation: string) => attempts.delete(operation),
  };
}

export function installSyntheticEncounterProtection(
  sourceId: string,
  rows: readonly TranscriptEvidenceSegment[],
  apple: boolean,
) {
  let generation: string | null = 'b918f3c1-a8c2-4cd0-ae33-3d1381452e31';
  if (apple)
    installSyntheticAppleTranscriptPages(sourceId, rows, () => generation);
  NativeModules.ConversationExecutionModule = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    encounterProtectedDataGeneration: jest.fn(async () => generation),
  };
  return (value: string | null) => {
    generation = value;
  };
}

/** Exercise the stock guided wire in host route tests. Native reconstructs
 * this projection independently from the same canonical rows. */
export function assertSyntheticGuidedApplePrompt(
  request: LanguageModelRequest,
  rows: readonly TranscriptEvidenceSegment[],
  index: number,
) {
  if (!request.responseFormat) return; // Some adapter-only cases pass a bare test request.
  const selected = rows.slice(index * 8, index * 8 + 8);
  const body = {
    request: 'Extract reviewable medication and follow-up plan candidates.',
    segments: selected.map(
      ({ id, transcriptId, revision, text, effectiveAt, audioRange }) => ({
        id,
        transcriptId,
        revision,
        text,
        effectiveAt,
        audioRange,
      }),
    ),
  };
  const references =
    'Allowed citation references (return citations as their evidenceId strings; do not invent IDs):\n';
  expect(serializeAppleRequest(request).prompt).toBe(
    `user: ${JSON.stringify(body)}\nuser: ${references}${JSON.stringify(selected.map(row => row.id))}`,
  );
}
