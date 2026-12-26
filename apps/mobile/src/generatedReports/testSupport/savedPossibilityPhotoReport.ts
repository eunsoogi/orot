import type { SqlDatabase } from '@orot/storage';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { finishRagConversation } from '../../aiFeatures/integration/finishRagConversation';
import { rememberRoutedPossibilityPhotos } from '../../aiFeatures/integration/routedPossibilityPhotoAttestation';
import { storeOverviewPossibilityOriginal } from '../../conversationTools/overviewPossibilityOriginal';
import {
  acceptPossibilityCreation,
  armPossibilityAttempt,
} from '../../conversationTools/possibilityOriginalReceipt';
import { readPossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import { createConversationTurnRetention } from '../../ragConversation/conversationTurnRetention';
import {
  date,
  type setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { readConversationReportEvidence } from '../conversationReportEvidence';
import { readLatestOwnedPossibility } from '../readLatestOwnedPossibility';

export type PossibilityPhotoOrigin = 'records' | 'overview';
export const possibilityPhotoReply = 'photo-reply:' + 'a'.repeat(32);
const answer = 'First\nSecond\nThird\nFourth\nFifth';
let offset = 0;
const ranges = answer.split('\n').map(line => {
  const bounds = [offset, offset + line.length] as const;
  offset += line.length + 1;
  return bounds;
});
const question = 'Synthetic possibility window';
export const possibilityPhotoSources = readPossibilityPhotoSources({
  version: 1,
  photos: [
    {
      replyId: possibilityPhotoReply,
      position: 2,
      submittedAt: date,
      label: '대화 사진 첨부일 ' + date.slice(0, 10),
      revision: 'sent-jpeg-v1',
    },
  ],
})!;

/** One saved possibility report with a photo of the conversation. */
export async function savePossibilityPhotoReport(
  f: Awaited<ReturnType<typeof setup>>,
  origin: PossibilityPhotoOrigin,
  model = { providerId: 'synthetic', modelId: 'synthetic' },
) {
  const { signal } = new AbortController();
  await f.storage.writeDirectPhotoReply(
    'selected',
    0,
    {
      id: possibilityPhotoReply,
      createdAt: date,
      submittedAt: date,
      photoCount: 2,
      text: 'Synthetic stored reply',
    },
    () => true,
  );
  const receipt = {
    version: 1 as const,
    revision: fingerprint([1, answer, ranges]),
    ranges,
  };
  if (origin === 'records') {
    const context = {
      intent: 'possibilities' as const,
      entryKey: 'synthetic-possibility-entry',
      typedPossibilityReport: true as const,
    };
    armPossibilityAttempt(context, question);
    const outcome = acceptPossibilityCreation(
      {
        status: 'answer' as const,
        answer,
        citations: [f.item],
      },
      context,
      question,
      answer,
      ranges,
    );
    rememberRoutedPossibilityPhotos(outcome, possibilityPhotoSources);
    const write = createConversationTurnRetention({
      storage: f.storage,
      sessionId: 'selected',
      turnId: 'selected-report',
      createdAt: date,
    });
    await write.startRequest(question, signal);
    const bridge = createConversationRetentionBridge({
      question,
      entryContext: context,
      registry: f.registry,
      ...model,
      signal,
      observer: {
        onRetentionCandidate: write.save,
      },
    });
    bridge.onValidatedEvidence([f.item]);
    await finishRagConversation({
      outcome,
      retention: bridge,
      signal,
      publicSearch: { status: 'unavailable', keySearchUnavailable: true },
      continuation: false,
    });
  } else {
    const sources = [f.personal, f.external];
    const citations = [f.personal.reference];
    await f.save('selected-report', {
      answer,
      entryIntent: 'possibilities',
      ...model,
      sources,
      citations,
      possibilityOverviewOriginal: storeOverviewPossibilityOriginal(
        receipt,
        sources,
        citations,
      ),
      possibilityPhotoSources,
    });
  }
}

/** Opens it as Records or At a Glance does. A report that is not `retained`
 * ends its display at the next write. */
export function openPossibilityPhotoReport(
  database: SqlDatabase,
  origin: PossibilityPhotoOrigin,
  signal: AbortSignal,
  owned: () => boolean,
  id = 'selected-report',
  retained = true,
) {
  const createdAt = date;
  const admission = {
    isCurrentDatabase: (db: SqlDatabase) => owned() && db === database,
    retireSelection: jest.fn(),
    ...(retained && {
      overviewContinuity: {
        owns: (db: SqlDatabase) => owned() && db === database,
      },
    }),
  };
  return origin === 'overview'
    ? readLatestOwnedPossibility(
        database,
        { id: 'selected', version: 0 },
        signal,
        admission,
        { artifactId: id, createdAt },
        undefined,
        'overview',
      )
    : readConversationReportEvidence(
        database,
        {
          key: 'conversation:' + id,
          id,
          createdAt,
          origin: 'conversation',
          kind: 'possibilities',
          unavailable: false,
        },
        signal,
        admission,
        owned,
      );
}
