import { supportsSettingsConsentScope } from '../../agent/execution/settingsConsentAuthorization';
import { publicMedicalSearchConsentScope } from '../../agent/execution/inferenceConsentScopes';
import { settingsConsentRecipient } from '../../agent/execution/settingsConsentRecipient';
import { APPLE_PCC_PROVIDER_ID } from '../../providers/selection/privateCloudCompute';
import { withdrawOverseasTransfer } from '../../storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import {
  closeTransferPaths,
  names,
  openTransferPaths,
  paths,
  port,
  requestsFor,
  signal,
  storedGrants,
  storeGrant,
} from '../testSupport/overseasTransferPaths';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

let selection: ReturnType<typeof openTransferPaths>;
beforeEach(() => {
  selection = openTransferPaths();
});
afterEach(closeTransferPaths);

test.each(names)(
  'a %s request needs both the overseas row and its own consent',
  async name => {
    const path = paths[name]!;
    // Neither, then the row alone.
    expect(await requestsFor(path)).toBe(0);
    await selection.choose(true);
    expect(await requestsFor(path)).toBe(0);
    // The stored consent alone, for a row that was never or no longer selected.
    await storeGrant(path);
    await selection.choose(false);
    expect(await requestsFor(path)).toBe(0);
    // Both.
    await selection.choose(true);
    expect(await requestsFor(path)).toBeGreaterThan(0);
  },
);

test.each(names)(
  'a %s request that was just approved is not sent when overseas is withdrawn',
  async name => {
    const path = paths[name]!;
    await storeGrant(path);
    await selection.choose(true);
    const before = await storedGrants();
    const approvals: string[] = [];
    const attempt = (withdrawn: boolean) =>
      requestsFor(path, consent => {
        const authorize = consent.authorize.bind(consent);
        consent.authorize = async request => {
          const answer = await authorize(request);
          approvals.push(answer);
          if (withdrawn) await withdrawOverseasTransfer();
          return answer;
        };
      });
    expect(await attempt(false)).toBeGreaterThan(0);
    approvals.length = 0;
    expect(await attempt(true)).toBe(0);
    expect(approvals[0]).toBe('authorized');
    expect(await requestsFor(path)).toBe(0);
    expect(await storedGrants()).toEqual(before);
  },
);

test('one selection covers every feature and leaves each stored consent as it was', async () => {
  for (const [index, name] of names.entries())
    await storeGrant(paths[name]!, index + 1);
  const before = await storedGrants();
  expect(before).not.toContain(null);
  for (const name of names) expect(await requestsFor(paths[name]!)).toBe(0);
  expect(await storedGrants()).toEqual(before);

  await selection.choose(true);
  for (const name of names)
    expect(await requestsFor(paths[name]!)).toBeGreaterThan(0);
  expect(await storedGrants()).toEqual(before);
});

test('a row selected for the previous draft sends nothing under the current notice, and keeps the consents', async () => {
  const path = paths['remote model']!;
  await storeGrant(path);
  selection.openNotice('2026-12-29-draft-2');
  await selection.choose(true);
  expect(await requestsFor(path)).toBeGreaterThan(0);
  const before = await storedGrants();

  selection.openNotice();
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: false,
  });
  expect(await requestsFor(path)).toBe(0);
  expect(await storedGrants()).toEqual(before);
});

test('another notice version stops sending until the row is selected again, and keeps the consents', async () => {
  const path = paths['remote model']!;
  await storeGrant(path);
  await selection.choose(true);
  expect(await requestsFor(path)).toBeGreaterThan(0);
  const before = await storedGrants();

  selection.openNotice('synthetic-later-notice');
  expect(await requestsFor(path)).toBe(0);
  expect(await storedGrants()).toEqual(before);
  await selection.choose(true);
  expect(await requestsFor(path)).toBeGreaterThan(0);
});

test('an unreadable row sends nothing', async () => {
  const path = paths['remote model']!;
  await storeGrant(path);
  await selection.choose(true);
  jest
    .spyOn(unifiedConsentChoicesStore, 'read')
    .mockRejectedValue(new Error('Synthetic lock'));
  expect(await requestsFor(path)).toBe(0);
});

test('a feature is offered only while its search could be sent', async () => {
  const path = paths['literature search']!;
  await storeGrant(path);
  const supported = () =>
    supportsSettingsConsentScope(port(path), {
      ...path.target,
      operationRunId: 'run',
      remoteProcessing: true,
      consentScope: publicMedicalSearchConsentScope,
      allowedScope: { sourceKinds: ['external_medical'] },
      signal: signal(),
    });
  expect(await supported()).toBe(false);
  await selection.choose(true);
  expect(await supported()).toBe(true);
});

// Services of different companies, one of them running on Apple's own servers.
const services = [
  'chatgpt-plan:synthetic:synthetic-model',
  'openai-api-decisions',
  'anthropic-api',
  'gemini-api',
  APPLE_PCC_PROVIDER_ID,
];
test.each(services)(
  'the row decides the same way whichever service receives the data: %s',
  async providerId => {
    const recipient = settingsConsentRecipient(providerId);
    expect(recipient).toEqual(expect.any(String));
    const path = {
      ...paths['remote model']!,
      target: {
        ...paths['remote model']!.target,
        providerId,
        recipient: recipient!,
      },
    };
    const sent: boolean[] = [];
    const attempt = async () => sent.push((await requestsFor(path)) > 0);
    await attempt();
    await selection.choose(true);
    await attempt();
    await storeGrant(path);
    await attempt();
    await selection.choose(false);
    await attempt();
    expect(sent).toEqual([false, false, true, false]);
  },
);
