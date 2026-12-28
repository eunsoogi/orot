import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../../../test-support/mocks/conversationExecution';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { resolveSettingsConsentTarget } from '../../agent/execution/settingsConsentOwner';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/useInferenceConsent';
import {
  beginConsentReset,
  finishConsentReset,
} from '../../agent/execution/consentRevision';
import {
  fixture,
  harness,
  recordingId,
} from '../testSupport/longReviewHarness';
import { installSelectedPlanPageBridge } from '../testSupport/selectedPlanPageBridge';
import { EncounterReviewController } from '../controller';
import { createEncounterReviewService } from '../service';

jest.mock('../../agent/execution/useInferenceConsent', () => ({
  isSettingsOnlyExecutionConsent: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentOwner', () => ({
  resolveSettingsConsentTarget: jest.fn(),
}));

type Ready = Extract<
  Awaited<ReturnType<typeof resolveSelectedAiProvider>>,
  { status: 'ready' }
>;
type Owner = NonNullable<
  Awaited<ReturnType<typeof resolveSettingsConsentTarget>>
>;
type Context = {
  credentialCurrent: boolean;
  resolveHook: () => void;
  transformReady: (ready: Ready) => Ready;
  owner: Owner;
};

/** Snapshot row counts across all tables to prove no consent or record write. */
async function tableRowCounts() {
  const db = fixture.database();
  const { rows } = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  );
  const out: Record<string, unknown> = {};
  for (const { name } of rows as { name: string }[])
    out[name] = (await db.execute(`SELECT count(*) AS n FROM "${name}"`)).rows;
  return out;
}

const readyChecks: ReadonlyArray<readonly [string, (r: Ready) => Ready]> = [
  ['provider id', r => ({ ...r, provider: { ...r.provider, id: 'x' } })],
  ['model id', r => ({ ...r, modelId: 'x' })],
  [
    'selection provider',
    r => ({ ...r, selection: { ...r.selection, providerId: 'x' } }),
  ],
  [
    'selection model',
    r => ({ ...r, selection: { ...r.selection, modelId: 'x' } }),
  ],
  [
    'option provider',
    r => ({
      ...r,
      option: { ...r.option, provider: { ...r.option.provider, id: 'x' } },
    }),
  ],
  ['option model', r => ({ ...r, option: { ...r.option, modelId: 'x' } })],
  ['non-remote flag', r => ({ ...r, remoteProcessing: false })],
  [
    'on-device boundary',
    r => ({ ...r, option: { ...r.option, privacyBoundary: 'on-device' } }),
  ],
];

const cases: ReadonlyArray<readonly [string, string, (c: Context) => unknown]> =
  [
    ['all admission checks hold', 'pending', () => undefined],
    [
      'non-settings execution consent',
      'unavailable',
      () => jest.mocked(isSettingsOnlyExecutionConsent).mockReturnValue(false),
    ],
    [
      'retired credential before resolve',
      'consent-denied',
      c => {
        c.credentialCurrent = false;
      },
    ],
    [
      'credential retired during resolve',
      'consent-denied',
      c => {
        c.resolveHook = () => {
          c.credentialCurrent = false;
        };
      },
    ],
    ['consent reset in progress', 'consent-denied', () => beginConsentReset()],
    [
      'consent reset completed during resolve',
      'consent-denied',
      c => {
        c.resolveHook = () => {
          beginConsentReset();
          finishConsentReset();
        };
      },
    ],
    [
      'consent owner credential epoch mismatch',
      'consent-denied',
      c => {
        c.owner = {
          ...c.owner,
          identity: { ...c.owner.identity, credentialEpoch: 'other-epoch' },
        };
      },
    ],
  ];

/** Run one admission scenario with valid permissions by default, so each case
 * isolates a single check and proves zero outbound sends and zero DB writes. */
async function runAdmissionCase(
  lane: 'pcc' | 'plan' | 'api-0',
  expectedStatus: string,
  arrange: (c: Context) => unknown,
  installBridge: (
    prepare: Awaited<ReturnType<typeof harness>>['prepare'],
  ) => () => void = installSelectedPlanPageBridge,
) {
  const unsub = () => () => {};
  const review = await harness(9, lane);
  const ctx: Context = {
    credentialCurrent: true,
    resolveHook: () => {},
    transformReady: ready => ready,
    owner: {
      slot: 'conversation',
      domain: 'model',
      identity: {
        ...review.choice,
        recipient: 'synthetic-recipient',
        authorityGeneration: 'synthetic-generation',
        credentialEpoch: 'synthetic-credential',
      },
      isCurrent: () => true,
      subscribeInvalidation: unsub,
    },
  };
  jest.mocked(isSettingsOnlyExecutionConsent).mockReturnValue(true);
  jest.mocked(settingsConsentCredential).mockResolvedValue({
    epoch: 'synthetic-credential',
    isCurrent: () => ctx.credentialCurrent,
    subscribe: unsub,
  });
  jest
    .mocked(resolveSettingsConsentTarget)
    .mockImplementation(async () => ctx.owner);
  const resolved = await resolveSelectedAiProvider();
  if (resolved.status !== 'ready') throw new Error('Synthetic model missing.');
  jest.mocked(resolveSelectedAiProvider).mockImplementation(async () => {
    ctx.resolveHook();
    return ctx.transformReady(resolved);
  });
  const authorize = jest.fn(
    async (_: OutboundProcessingRequest) => 'authorized' as const,
  );
  const restoreBridge = installBridge(review.prepare);
  const controller = new EncounterReviewController(
    recordingId,
    createEncounterReviewService(),
    jest.fn(),
  );
  arrange(ctx);
  try {
    const countsBefore = await tableRowCounts();
    await controller.start({
      authorize,
      isAuthorizationCurrent: () => true,
      subscribeAuthorizationInvalidation: unsub,
    });
    expect(controller.state.status).toBe(expectedStatus);
    if (expectedStatus === 'pending') {
      expect(review.calls()).toBe(2);
      expect(authorize).toHaveBeenCalledTimes(2);
    } else {
      expect([
        review.calls(),
        review.prepare.mock.calls.length,
        review.ordinaryGenerate.mock.calls.length,
        authorize.mock.calls.length,
      ]).toEqual([0, 0, 0, 0]);
      expect(await tableRowCounts()).toEqual(countsBefore);
    }
    expect(await fixture.rows()).toEqual([]);
  } finally {
    restoreBridge();
    controller.dispose();
    review.controller.dispose();
  }
}

afterEach(() => finishConsentReset());

describe.each(['pcc', 'plan', 'api-0'] as const)(
  'remote long encounter admission (%s)',
  lane => {
    test.each(cases)('%s', async (_name, expectedStatus, arrange) =>
      runAdmissionCase(lane, expectedStatus, arrange),
    );
    test.each(readyChecks)('rejects %s', async (_name, change) =>
      runAdmissionCase(lane, 'unavailable', c => {
        c.transformReady = change;
      }),
    );
  },
);

// Keep all permissions valid so only the native page owner check blocks sending.
test.each(['absent', 'not-ready', 'throws'] as const)(
  'ChatGPT plan rejects missing or unready native page owner (%s) with valid permissions',
  async mode =>
    runAdmissionCase(
      'plan',
      'request-failed',
      () => undefined,
      prepare =>
        mode === 'absent'
          ? installNativeModule('OrotSelectedEncounterPageOwner', undefined)
          : mode === 'throws'
            ? installNativeModule('OrotSelectedEncounterPageOwner', {
                supportsSelectedEncounterPageOwnerV1: true,
                hasSelectedEncounterPageIssuer: async () => {
                  throw new Error('synthetic');
                },
              })
            : installSelectedPlanPageBridge(prepare, false),
    ),
);
