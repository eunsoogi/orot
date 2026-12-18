import type { EvidenceReference } from '@orot/agent-runtime';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { captureDisplayTransitions } from '../../../../test-support/displayTransitions';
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
test.each([
  [true, 'live'],
  [false, 'live'],
  [true, 'saved'],
  [false, 'saved'],
] as const)(
  'the owned source reads the selected photo only when unlocked=%s, context=%s',
  async (unlocked, context) => {
    const fixture = await openPhotoAnalysis();
    let available = unlocked;
    const losses = new Set<() => void>();
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => true,
      readAvailability: async () => available,
      confirmAvailable: async () => available,
      subscribeToLoss(loss) {
        losses.add(loss);
        return () => {
          losses.delete(loss);
        };
      },
    });
    try {
      await fixture.add('3', [firstJPEG, secondJPEG], 2);
      const savedDisplay =
        context === 'saved'
          ? { database: fixture.archive, current: () => true }
          : undefined;
      const initial = await readConversationEvidenceSource(
        source,
        new AbortController().signal,
        savedDisplay,
      );
      expect(initial.status).toBe('available');
      expect(fixture.read).not.toHaveBeenCalled();
      const rendered = await render(
        <EvidenceSourceDetailScreen
          sheet
          reference={reference}
          readSource={(_reference, signal) =>
            readConversationEvidenceSource(source, signal, savedDisplay)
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
          available = false;
          for (const loss of [...losses]) loss();
        });
        expect(screen.getByTestId(imageId)).toBeVisible();
        expect(fixture.read).toHaveBeenCalledTimes(1);
        expect(losses.size).toBe(0);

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
              savedDisplay,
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

test.each(['lock', 'inactive', 'background'] as const)(
  'interrupting first paint at %s rejects the stale JPEG and resumes just the unfinished read',
  async edge => {
    const fixture = await openPhotoAnalysis();
    const losses = new Set<() => void>();
    const resumes = new Set<() => void>();
    const app = captureDisplayTransitions();
    let unlocked = true;
    const lock = () => {
      unlocked = false;
      for (const loss of [...losses]) loss();
    };
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => AppState.currentState === 'active',
      readAvailability: async () => unlocked,
      confirmAvailable: async () => unlocked,
      subscribeToLoss(loss, available) {
        if (available) resumes.add(available);
        losses.add(loss);
        return () => {
          losses.delete(loss);
          if (available) resumes.delete(available);
        };
      },
    });
    let finishProof!: () => void;
    const proof = new Promise<void>(resolve => {
      finishProof = resolve;
    });
    try {
      await fixture.add('3', [firstJPEG, secondJPEG], 2);
      let innerRead!: () => void;
      const innerSettled = new Promise<void>(resolve => {
        innerRead = resolve;
      });
      const readSource = async (
        _reference: EvidenceReference,
        signal: AbortSignal,
      ) => {
        const result = await readConversationEvidenceSource(source, signal);
        if (
          result.status !== 'available' ||
          result.document.sourceKind !== 'conversation_evidence' ||
          !result.document.photo
        )
          return result;
        const photo = result.document.photo;
        return {
          ...result,
          document: {
            ...result.document,
            photo: {
              ...photo,
              async read(active: AbortSignal) {
                const bytes = await photo.read(active);
                expect(bytes).toBe(secondJPEG);
                innerRead();
                await proof;
                return bytes;
              },
            },
          },
        };
      };
      const view = await render(
        <EvidenceSourceDetailScreen
          sheet
          reference={reference}
          readSource={readSource}
          onBack={jest.fn()}
        />,
      );
      try {
        expect(await screen.findByText(source.observation)).toBeVisible();
        await innerSettled;
        expect(fixture.read).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId(imageId)).toBeNull();
        await act(async () => {
          if (edge === 'lock') lock();
          else app.move(edge);
          finishProof();
        });
        expect(screen.queryByTestId(imageId)).toBeNull();
        expect(screen.getByText(source.observation)).toBeVisible();
        unlocked = true;
        expect(fixture.read).toHaveBeenCalledTimes(1);
        await act(async () => {
          if (edge === 'lock') for (const resume of [...resumes]) resume();
          else app.move('active');
        });
        const picture = await screen.findByTestId(imageId);
        expect(picture.props.source.uri).toBe(
          'data:image/jpeg;base64,' + secondJPEG,
        );
        expect(fixture.read).toHaveBeenCalledTimes(2);
        expect(losses.size).toBe(0);
        expect(resumes.size).toBe(0);
        await act(async () => app.move('inactive'));
        expect(screen.getByTestId(imageId)).toBe(picture);
        await act(async () => app.move('background'));
        expect(screen.getByTestId(imageId)).toBe(picture);
        await act(async () => app.move('active'));
        expect(screen.getByTestId(imageId)).toBe(picture);
        expect(fixture.read).toHaveBeenCalledTimes(2);
      } finally {
        finishProof();
        await view.unmount();
      }
    } finally {
      app.restore();
      fixture.close();
    }
  },
);
