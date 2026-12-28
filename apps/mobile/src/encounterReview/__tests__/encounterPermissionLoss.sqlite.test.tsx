import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../testSupport/mockReviewPermission';
import '../../../test-support/mocks/conversationExecution';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { beginConsentReset } from '../../agent/execution/consentRevision';
import { fixture } from '../testSupport/longReviewHarness';
import {
  buttons,
  expectStatus,
  lengths,
  openReviewPanel,
} from '../testSupport/reviewPanelStart';

type Panel = Awaited<ReturnType<typeof openReviewPanel>>;
async function expectDenied(panel: Panel, sends: number) {
  expectStatus('consent-denied');
  expect(panel.sends()).toBe(sends);
  expect(buttons()).toEqual([['encounter-start', false]]);
  expect(await fixture.rows()).toEqual([]);
  await panel.close();
}

describe.each(lengths)('%i segments', count => {
  test.each([
    ['plan', { credential: 'missing' }],
    ['plan', { credential: 'unreadable' }],
    ['api-0', { credential: 'missing' }],
    ['api-0', { credential: 'unreadable' }],
    ['pcc', { grant: 'missing' }],
    ['plan', { grant: 'missing' }],
    ['api-0', { grant: 'missing' }],
    ['pcc', { grant: 'other-credential' }],
    ['plan', { grant: 'other-credential' }],
    ['api-0', { grant: 'other-credential' }],
    ['pcc', { authority: 'revoked' }],
    ['plan', { authority: 'suspended' }],
    ['api-0', { authority: 'revoked' }],
  ] as const)('%s with %j sends nothing', async (lane, options) => {
    const panel = await openReviewPanel(lane, count, options);
    await panel.press('start');
    await expectDenied(panel, 0);
  });

  test.each(['plan', 'api-0'] as const)(
    'a %s credential that changes before the request sends nothing',
    async lane => {
      const panel = await openReviewPanel(lane, count);
      const ready = await resolveSelectedAiProvider();
      jest
        .mocked(resolveSelectedAiProvider)
        .mockImplementationOnce(async () => {
          panel.changeCredential();
          return ready;
        });
      await panel.press('start');
      await expectDenied(panel, 0);
    },
  );

  test.each(['pcc', 'plan', 'api-0'] as const)(
    'a permission reset before the %s request sends nothing',
    async lane => {
      const panel = await openReviewPanel(lane, count);
      const ready = await resolveSelectedAiProvider();
      jest
        .mocked(resolveSelectedAiProvider)
        .mockImplementationOnce(async () => {
          beginConsentReset();
          return ready;
        });
      await panel.press('start');
      await expectDenied(panel, 0);
    },
  );

  test.each(['pcc', 'plan', 'api-0'] as const)(
    'a permission withdrawn during the %s request drops its answer',
    async lane => {
      const panel = await openReviewPanel(lane, count);
      panel.answerWith(async (_, normal) => {
        const answer = await normal();
        await panel.authority.revoke();
        return answer;
      });
      await panel.press('start');
      await expectDenied(panel, 1);
    },
  );
});

test('a missing credential is named before a page owner that is not ready', async () => {
  const panel = await openReviewPanel('plan', 9, {
    credential: 'missing',
    issuer: 'not-ready',
  });
  await panel.press('start');
  await expectDenied(panel, 0);
});
