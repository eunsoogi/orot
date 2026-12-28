import * as deletionAwareEvidence from '../deletionAwareEvidence';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  freshRoutedPossibilityVersion,
  routedRecoveredCitationOverviewVersion,
} from '../../../ragConversation/routedPossibilityVersions';
import { routedStagedAliasCorrectionVersion } from '../../../ragConversation/routedPossibilityExperimentOwners';
import { isOverviewConsultedSelection } from '../overviewConsultedPossibilityOwner';
import { supportsLocalStagedAnalysisProvider } from '../../../providers/localStagedAnalysisProvider';
import type { requireSelectedAi } from '../provider';
import {
  makeParityProvider,
  makeParityTurnOptions,
  okAuth,
} from '../testSupport/possibilityModelLocationParityFixture';

type Selected = ReturnType<typeof requireSelectedAi>;

beforeEach(() => {
  jest
    .spyOn(deletionAwareEvidence, 'revalidateWithLocalDeletionGuard')
    .mockImplementation((refs, sig, revalidate) => revalidate(refs, sig));
});
afterEach(() => jest.restoreAllMocks());

test('same 8K window and capabilities give identical version, steps, and result', async () => {
  const local = makeParityProvider('on-device');
  const cloud = makeParityProvider('cloud');
  const cloudConsent = jest.fn(okAuth);
  const localOpts = makeParityTurnOptions(local.provider, false);
  const cloudOpts = makeParityTurnOptions(cloud.provider, true, cloudConsent);

  expect(freshRoutedPossibilityVersion('82', localOpts, true)).toBe(
    routedRecoveredCitationOverviewVersion,
  );
  expect(freshRoutedPossibilityVersion('82', cloudOpts, true)).toBe(
    routedRecoveredCitationOverviewVersion,
  );

  const sig = () => ({ signal: new AbortController().signal });
  const localOutcome = await runRagConversationTurn(localOpts, sig());
  const cloudOutcome = await runRagConversationTurn(cloudOpts, sig());

  expect(localOutcome).toEqual(expect.objectContaining({ status: 'answer' }));
  expect(cloudOutcome).toEqual(localOutcome);
  expect(cloud.requests).toEqual(local.requests);
  expect(cloudConsent).toHaveBeenCalledTimes(cloud.requests.length);
});

test('models without retireToolCallback skip V108 and staged capability gate', () => {
  const local = makeParityProvider('on-device', { withRetire: false });
  const cloud = makeParityProvider('cloud', { withRetire: false });

  expect(
    freshRoutedPossibilityVersion(
      '82',
      makeParityTurnOptions(local.provider, false),
    ),
  ).toBe(routedStagedAliasCorrectionVersion);
  expect(
    freshRoutedPossibilityVersion(
      '82',
      makeParityTurnOptions(cloud.provider, true),
    ),
  ).toBe(routedStagedAliasCorrectionVersion);
  expect(
    supportsLocalStagedAnalysisProvider(cloud.provider, cloud.provider.id),
  ).toBe(false);
});

test('same refusal and missing consent behave consistently', async () => {
  const sig = () => ({ signal: new AbortController().signal });
  const localRefusal = makeParityProvider('on-device', { outcome: 'refusal' });
  const cloudRefusal = makeParityProvider('cloud', { outcome: 'refusal' });

  const localOut = await runRagConversationTurn(
    makeParityTurnOptions(localRefusal.provider, false),
    sig(),
  );
  const cloudOut = await runRagConversationTurn(
    makeParityTurnOptions(cloudRefusal.provider, true),
    sig(),
  );
  expect(localOut).toEqual({ status: 'failure', kind: 'provider_refused' });
  expect(cloudOut).toEqual(localOut);

  const cloud = makeParityProvider('cloud');
  const denied = jest.fn(async () => 'renewal_required' as const);
  expect(
    await runRagConversationTurn(
      makeParityTurnOptions(cloud.provider, true, denied),
      sig(),
    ),
  ).toEqual({ status: 'failure', kind: 'consent_required' });
  expect(cloud.requests).toHaveLength(0);
  expect(denied).toHaveBeenCalledTimes(1);
});

test('isOverviewConsultedSelection accepts any 8K capable selection', () => {
  const cloud = makeParityProvider('cloud');
  const selected = {
    provider: cloud.provider,
    modelId: 'synthetic-8k-model',
    remoteProcessing: true,
    recipient: 'synthetic-cloud-recipient',
    selection: { providerId: cloud.provider.id, modelId: 'synthetic-8k-model' },
    option: {
      provider: cloud.provider,
      modelId: 'synthetic-8k-model',
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
      contextWindowTokens: 8192,
      nativeContextAdmission: true,
    },
  } as unknown as Selected;
  expect(isOverviewConsultedSelection(selected)).toBe(true);
});
