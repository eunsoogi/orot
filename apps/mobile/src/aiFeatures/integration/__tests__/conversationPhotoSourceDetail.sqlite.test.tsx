import { act, render, screen } from '@testing-library/react-native';
import { readConversationEvidenceSource } from '../../../agent/visitQuestions/conversationSources';
import {
  firstJPEG,
  openPhotoAnalysis,
  period,
  photoId,
  secondJPEG,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { notifyConversationVisibilityChanged } from '../../../storage/conversationVisibilityEvents';
import { createNativeProtectedDataWitness } from '../../../storage/nativeProtectedData';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';

jest.mock('../../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));

const source = {
  kind: 'conversation_photo',
  id: photoId('3') + '#2',
  revision: 'sent-jpeg-v1',
  occurredAt: period.fromInclusive,
  label: '대화 사진 첨부일 2026-12-07',
  observation: '합성 보관 설명',
} as const;

const reference = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-source',
  sourceRevision: 'sr1',
  evidenceId: 'e1',
  evidenceRevision: 'er1',
  locator: { kind: 'synthetic-test-source' },
  effectiveTime: period.fromInclusive,
  reviewState: 'unknown',
} as const;

const imageId = 'ai-feature-source-conversation-photo';
test.each([true, false])(
  'only an unlocked owned source detail reads the selected stored photo (%s)',
  async unlocked => {
    const fixture = await openPhotoAnalysis();
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => true,
      readAvailability: async () => unlocked,
      confirmAvailable: async () => unlocked,
      subscribeToLoss: () => () => {},
    });
    try {
      await fixture.add('3', [firstJPEG, secondJPEG], 2);
      const initial = await readConversationEvidenceSource(
        source,
        new AbortController().signal,
      );
      expect(initial.status).toBe('available');
      expect(fixture.read).not.toHaveBeenCalled();

      const rendered = await render(
        <EvidenceSourceDetailScreen
          sheet
          reference={reference}
          readSource={(_reference, signal) =>
            readConversationEvidenceSource(source, signal)
          }
          onBack={jest.fn()}
        />,
      );
      try {
        expect(await screen.findByText(source.observation)).toBeVisible();
        if (!unlocked) {
          expect(screen.queryByTestId(imageId)).toBeNull();
          expect(fixture.read).not.toHaveBeenCalled();
          return;
        }
        const image = await screen.findByTestId(imageId);
        expect(image.props.source).toEqual({
          uri: 'data:image/jpeg;base64,' + secondJPEG,
        });
        expect(image.props.accessibilityLabel).toBe(source.label);
        expect(fixture.read).toHaveBeenCalledWith(photoId('3'), 'owned');

        await act(async () => {
          await fixture.archive.execute(
            'UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = ?',
            ['owned'],
          );
          notifyConversationVisibilityChanged('owned', 'hidden');
        });
        expect(screen.queryByTestId(imageId)).toBeNull();
        expect(
          (
            await readConversationEvidenceSource(
              source,
              new AbortController().signal,
            )
          ).status,
        ).toBe('missing');
        expect(fixture.read).toHaveBeenCalledTimes(1);
      } finally {
        await rendered.unmount();
      }
    } finally {
      fixture.close();
    }
  },
);
