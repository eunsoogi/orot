import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../testSupport/mockReviewPermission';
import '../../../test-support/mocks/conversationExecution';
import { rowsOf } from '../../../test-support/rowsOf';
import { screen } from '@testing-library/react-native';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { fixture } from '../testSupport/longReviewHarness';
import {
  buttons,
  expectStatus,
  lanes,
  lengths,
  openReviewPanel,
  requestFails,
  unreadable,
} from '../testSupport/reviewPanelStart';
import { reviewCopy } from '../strings';

const text =
  'AI 요청을 완료하지 못해 후보를 찾지 못했어요. 건강 기록은 저장되지 않았어요. 잠시 후 다시 시도해 주세요.';
const startAndRestore = [
  ['encounter-start', false],
  ['encounter-restore', false],
];

const failures = lengths.flatMap(count => [
  [count, 'a failed request', requestFails] as const,
  [count, 'an unreadable answer', unreadable] as const,
  [
    count,
    'an adapter that throws',
    () => Promise.reject(new Error('Synthetic adapter failure.')),
  ] as const,
]);

describe.each(lanes)('a failed AI request with %s', lane => {
  test.each([
    ...rowsOf(lanes, lane, failures),
    // Only a long local review holds a native receipt and a revision lease.
    ...(lane === 'local'
      ? ([[9, 'a failed request', requestFails]] as const)
      : []),
  ])(
    '%i segments: %s has its own text and one press starts again',
    async (count, _, reply) => {
      const panel = await openReviewPanel(lane, count);
      const saveSelection = jest.spyOn(providerSelectionStore, 'save');
      try {
        panel.answerWith(reply);
        await panel.press('start');
        expect(reviewCopy['request-failed']).toBe(text);
        expectStatus('request-failed');
        expect(screen.getByTestId('encounter-status')).toHaveProp(
          'accessibilityLiveRegion',
          'polite',
        );
        expect(buttons()).toEqual(startAndRestore);
        await panel.leaveAndReturn();
        expectStatus('request-failed');
        expect(buttons()).toEqual(startAndRestore);
        // Nothing is sent again, chosen again or saved without a press.
        expect(panel.sends()).toBe(1);
        expect(saveSelection).not.toHaveBeenCalled();
        expect(await fixture.rows()).toEqual([]);

        panel.answerWith((_call, normal) => normal());
        await panel.press('start');
        expect(panel.sends()).toBe(1 + Math.ceil(count / 8));
        expect(buttons().map(([id]) => id)).toEqual([
          'encounter-save',
          'encounter-deny',
        ]);
      } finally {
        await panel.close();
      }
    },
  );

  test('a failed second page shows no candidate of the first page', async () => {
    const panel = await openReviewPanel(lane, 17);
    try {
      panel.answerWith((call, normal) =>
        call === 1 ? requestFails() : normal(),
      );
      await panel.press('start');
      expectStatus('request-failed');
      expect(panel.sends()).toBe(2);
      expect(screen.queryByTestId('encounter-text-candidate-0')).toBeNull();
      expect(await fixture.rows()).toEqual([]);
    } finally {
      await panel.close();
    }
  });

  test.each(lengths)(
    'a replaced selection keeps the general text and the same buttons (%i segments)',
    async count => {
      const panel = await openReviewPanel(lane, count);
      try {
        const ready = await resolveSelectedAiProvider();
        if (ready.status !== 'ready') throw new Error('Model missing.');
        let current = true;
        const isCurrent = () => current;
        jest
          .mocked(providerSelectionStore.liveWitness)
          .mockReturnValue(isCurrent);
        jest
          .mocked(resolveSelectedAiProvider)
          .mockImplementationOnce(async () => {
            current = false;
            return {
              ...ready,
              onDeviceSelectionWitness: {
                isCurrent,
                subscribe: () => () => {},
              },
            };
          });
        await panel.press('start');
        expectStatus('unavailable');
        expect(buttons()).toEqual(startAndRestore);
        expect(panel.sends()).toBe(0);
      } finally {
        await panel.close();
      }
    },
  );
});

test.each(['missing', 'not-ready', 'refuses'] as const)(
  'a page owner that is %s is a request that did not complete',
  async issuer => {
    const panel = await openReviewPanel('plan', 9, { issuer });
    try {
      await panel.press('start');
      expectStatus('request-failed');
      expect(buttons()).toEqual(startAndRestore);
      expect(panel.sends()).toBe(0);
      expect(await fixture.rows()).toEqual([]);
    } finally {
      await panel.close();
    }
  },
);
