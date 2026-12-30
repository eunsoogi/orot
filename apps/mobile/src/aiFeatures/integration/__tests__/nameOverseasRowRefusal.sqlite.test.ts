import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { conversationModelConsent } from '../../../agent/execution/testSupport/conversationModelConsent';
import { baseConversationPermissions } from '../../../agent/execution/conversationSettingsPermissions';
import { storedOverseasSelection } from '../../../privacy/testSupport/storedOverseasSelection';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { nameOverseasRowRefusal } from '../nameOverseasRowRefusal';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../../agent/execution/overseasTransferSelection'),
);

let selection: ReturnType<typeof storedOverseasSelection>;
beforeEach(() => {
  selection = storedOverseasSelection();
});
afterEach(() => selection.close());

const model = { providerId: 'synthetic-remote', modelId: 'synthetic-model' };
const port = (covers: 'saved-results' | 'nothing' = 'saved-results') =>
  conversationModelConsent(model, 'Synthetic recipient', covers);
function request(covered = true): OutboundProcessingRequest {
  const { sourceKinds, ...scope } = baseConversationPermissions[0]!;
  return {
    operationRunId: 'run',
    ...model,
    recipient: 'Synthetic recipient',
    remoteProcessing: true,
    consentScope: covered ? scope : { ...scope, purpose: 'synthetic_other' },
    allowedScope: { sourceKinds: sourceKinds as never },
    payload: { messages: [] },
    signal: new AbortController().signal,
  };
}
const refused = { status: 'failure', kind: 'consent_required' } as const;
const named = { status: 'failure', kind: 'overseas_transfer_unselected' };

test('the last refused request of the turn decides the cause', async () => {
  const consent = port();
  const send = nameOverseasRowRefusal(consent).send(
    async (...covered: boolean[]): Promise<RagConversationOutcome> => {
      for (const item of covered) await consent.authorize(request(item));
      return refused;
    },
  );
  expect(await send(true)).toEqual(named);
  expect(await send(false, true)).toEqual(named);
  expect(await send(true, false)).toEqual(refused);
  expect(await send(false)).toEqual(refused);
  // An allowed request after the refused one: the row did not end this turn.
  const later = nameOverseasRowRefusal(consent).send(async () => {
    await consent.authorize(request());
    await consent.authorize({ ...request(), remoteProcessing: false });
    return refused;
  });
  expect(await later()).toEqual(refused);
  // No request asked for consent: something else on the device refused.
  expect(await send()).toEqual(refused);
  await selection.choose(true);
  expect(await send(true)).toEqual(refused);
});

test('a refusal of another screen and another failure are not named after the row', async () => {
  const consent = port();
  const other = port();
  const refusal = nameOverseasRowRefusal(consent);
  const elsewhere = refusal.send(async () => {
    await other.authorize(request());
    return refused;
  });
  expect(await elsewhere()).toEqual(refused);
  const failed = { status: 'failure', kind: 'retrieval_failed' } as const;
  const changed = refusal.send(async () => {
    await consent.authorize(request());
    return failed;
  });
  expect(await changed()).toBe(failed);
});

test('a continued turn names the row in the same way', async () => {
  const consent = port();
  const sourceOwner = {} as never;
  const resume = nameOverseasRowRefusal(consent).resume(async () => {
    await consent.authorize(request());
    return { status: 'completed', outcome: refused, sourceOwner };
  });
  const run = () => resume({} as never, request().signal, {} as never);
  expect(await run()).toEqual({
    status: 'completed',
    outcome: named,
    sourceOwner,
  });
  consent.withdraw();
  expect(await run()).toMatchObject({ outcome: refused });
});
