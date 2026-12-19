import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import { screen, waitFor } from '@testing-library/react-native';
import {
  genuineCompact,
  mountRegisteredDietRail,
  tallReading,
} from '../testSupport/dietRegisteredPageRailFixture';

function actionScenarios(side: 'left' | 'right') {
  const frame = tallReading(side);
  const sameRail = { ...frame, hasHinge: false };
  const retargeted = {
    ...sameRail,
    attachedRailReceipt: '97104f8b-e45d-4910-9548-f88db633f921',
  };
  const missingWindow = { ...sameRail, windowObservationID: undefined };
  const malformedWindow = { ...sameRail, windowObservationID: 'invalid' };
  const differentWindow = {
    ...sameRail,
    windowObservationID: '0e237f2b-85fe-4e2a-9abf-ce9c0f30f07c',
  };
  return {
    frame,
    sameRail,
    cases: [
      ['duplicate equivalent footprint', [sameRail], true],
      ['missing window identity', [missingWindow], false],
      ['malformed window identity', [malformedWindow], false],
      ['missing then equivalent window', [missingWindow, sameRail], false],
      ['malformed then equivalent window', [malformedWindow, sameRail], false],
      ['different canonical window', [differentWindow], false],
      ['changed rail receipt', [retargeted], false],
      [
        'docked keyboard',
        [
          {
            ...sameRail,
            dockedKeyboardFrame: { x: 0, y: 310, width: 669, height: 641 },
          },
        ],
        false,
      ],
      [
        'new physical obstacle',
        [
          {
            ...sameRail,
            reservedRegions: [
              {
                id: 'physical-obstacle',
                kind: 'occlusion',
                isActive: true,
                frame: { ...frame.navigationFrame, height: 48 },
                margins: { top: 0, right: 0, bottom: 0, left: 0 },
              },
            ],
          },
        ],
        false,
      ],
      ['genuine compact window', [genuineCompact(frame)], false],
      [
        'shorter side rail',
        [
          {
            ...sameRail,
            navigationFrame: { ...frame.navigationFrame, height: 48 },
          },
        ],
        false,
      ],
      ['changed then equivalent rail receipt', [retargeted, sameRail], false],
    ] as const,
  };
}

describe.each(['left', 'right'] as const)('retained %s rail', side => {
  const { frame, sameRail, cases } = actionScenarios(side);
  test.each(cases)(
    '%s checks late actions before paint',
    async (_, sequence, allowed) => {
      const owner = await mountRegisteredDietRail('home', frame);
      try {
        await owner.publish(frame);
        await owner.settle();
        await waitFor(() => expect(owner.capture().rail).toEqual(owner.ids));
        await owner.publish(sameRail);
        expect(owner.capture().rail).toEqual(owner.ids);
        await owner.enqueueNativeExport(sequence);
        if (allowed)
          expect(await screen.findByTestId('diet-export-cancel')).toBeVisible();
        else expect(screen.queryByTestId('diet-export-cancel')).toBeNull();
        await owner.verifyPreserved();
      } finally {
        await owner.close();
      }
    },
  );
});
