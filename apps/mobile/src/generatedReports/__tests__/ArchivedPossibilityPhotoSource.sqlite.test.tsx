import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { finishRagConversation } from '../../aiFeatures/integration/finishRagConversation';
import { rememberRoutedPossibilityPhotos } from '../../aiFeatures/integration/routedPossibilityPhotoAttestation';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  acceptPossibilityCreation,
  armPossibilityAttempt,
} from '../../conversationTools/possibilityOriginalReceipt';
import { storeOverviewPossibilityOriginal } from '../../conversationTools/overviewPossibilityOriginal';
import { ConversationPhotosUsed } from '../../diseaseHypotheses/ConversationPhotosUsed';
import { readPossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import * as files from '../../ragConversation/conversationStoredPhotoNativeModule';
import { createConversationTurnRetention } from '../../ragConversation/conversationTurnRetention';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { readConversationReportEvidence } from '../conversationReportEvidence';
import { readLatestOwnedPossibility } from '../readLatestOwnedPossibility';

jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../storage/secureConversationArchiveDatabase', () => ({
  openLocalConversationArchiveDatabase: jest.fn(),
}));
const jpeg = syntheticDirectJPEG.replace('DAAoH', 'DAAsH');
const reply = 'photo-reply:' + 'a'.repeat(32);
const button = 'disease-conversation-photo-open-0';
const image = 'ai-feature-source-conversation-photo';
const answer = 'First\nSecond\nThird\nFourth\nFifth';
let offset = 0;
const ranges = answer.split('\n').map(line => {
  const bounds = [offset, offset + line.length] as const;
  offset += line.length + 1;
  return bounds;
});
const question = 'Synthetic possibility window';
test.each(['records', 'overview'] as const)(
  'reopens a committed %s possibility photo through its actual owner and shared source view',
  async origin => {
    const f = await setup();
    const database = guardedNativeDatabase(f.db);
    let owned = true;
    let unlocked = true;
    const current = () => owned;
    const signal = new AbortController();
    const photoSources = readPossibilityPhotoSources({
      version: 1,
      photos: [
        {
          replyId: reply,
          position: 2,
          submittedAt: date,
          label: '대화 사진 첨부일 ' + date.slice(0, 10),
          revision: 'sent-jpeg-v1',
        },
      ],
    })!;
    jest
      .mocked(openLocalConversationArchiveDatabase)
      .mockResolvedValue(database);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(db => owned && db === database);
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => true,
      confirmAvailable: async () => unlocked,
      readAvailability: async () => unlocked,
      subscribeToLoss: () => () => {},
    });
    const read = jest.fn(async () => [syntheticDirectJPEG, jpeg]);
    const native = jest
      .spyOn(files, 'optionalConversationStoredPhotoModule')
      .mockReturnValue({ read, save: jest.fn(), reconcile: jest.fn() });
    try {
      await f.storage.writeDirectPhotoReply(
        'selected',
        0,
        {
          id: reply,
          createdAt: date,
          submittedAt: date,
          photoCount: 2,
          text: 'Synthetic stored reply',
        },
        current,
      );
      const receipt = {
        version: 1 as const,
        revision: fingerprint([1, answer, ranges]),
        ranges,
      };
      await f.save('legacy', { entryIntent: 'possibilities' });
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
        rememberRoutedPossibilityPhotos(outcome, photoSources);
        const write = createConversationTurnRetention({
          storage: f.storage,
          sessionId: 'selected',
          turnId: 'selected-report',
          createdAt: date,
        });
        await write.startRequest(question, signal.signal);
        const bridge = createConversationRetentionBridge({
          question,
          entryContext: context,
          registry: f.registry,
          providerId: 'synthetic',
          modelId: 'synthetic',
          signal: signal.signal,
          observer: {
            onRetentionCandidate: write.save,
          },
        });
        bridge.onValidatedEvidence([f.item]);
        await finishRagConversation({
          outcome,
          retention: bridge,
          signal: signal.signal,
          publicSearch: { status: 'unavailable', keySearchUnavailable: true },
          continuation: false,
        });
      } else {
        const sources = [f.personal, f.external];
        const citations = [f.personal.reference];
        await f.save('selected-report', {
          answer,
          entryIntent: 'possibilities',
          sources,
          citations,
          possibilityOverviewOriginal: storeOverviewPossibilityOriginal(
            receipt,
            sources,
            citations,
          ),
          possibilityPhotoSources: photoSources,
        });
      }
      const admission = {
        isCurrentDatabase: (db: typeof database) => owned && db === database,
        retireSelection: jest.fn(),
        overviewContinuity: {
          owns: (db: typeof database) => owned && db === database,
        },
      };
      const select = (id: string, createdAt = date) =>
        origin === 'overview'
          ? readLatestOwnedPossibility(
              database,
              { id: 'selected', version: 0 },
              signal.signal,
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
              signal.signal,
              admission,
              current,
            );
      expect(
        (await select('legacy'))?.archivedPossibilityPhotos,
      ).toBeUndefined();
      const original = await select('selected-report');
      const display = original?.archivedPossibilityPhotos;
      if (!display) throw new Error('Missing protected source display');
      unlocked = false;
      expect((await display.open(0, signal.signal)).status).toBe('unavailable');
      expect(read).not.toHaveBeenCalled();
      unlocked = true;

      const view = await render(<ConversationPhotosUsed archived={display} />);
      try {
        await fireEvent.press(await screen.findByTestId(button));
        const rendered = await screen.findByTestId(image);
        expect(rendered.props.source).toEqual({
          uri: 'data:image/jpeg;base64,' + jpeg,
        });
        expect(rendered.props.accessibilityLabel).toBe(
          photoSources.photos[0]!.label,
        );
        expect(StyleSheet.flatten(rendered.props.style)).toMatchObject({
          width: '100%',
        });
        expect(read).toHaveBeenCalledTimes(1);
        unlocked = false;
        await view.rerender(<ConversationPhotosUsed archived={display} />);
        expect(screen.getByTestId(image)).toBeVisible();
        expect(read).toHaveBeenCalledTimes(1);
        unlocked = true;
        await act(async () => {
          await database.execute(
            'UPDATE conversation_artifact_sessions SET hidden=1 WHERE id=?',
            ['selected'],
          );
          notifyConversationVisibilityChanged('selected', 'hidden');
        });
        expect(screen.queryByTestId(image)).toBeNull();
        expect((await display.open(0, signal.signal)).status).toBe('missing');
        owned = false;
        expect((await display.open(0, signal.signal)).status).toBe('missing');
      } finally {
        await view.unmount();
      }
    } finally {
      signal.abort();
      native.mockRestore();
      f.close();
    }
  },
);
