import type { SelectedAiResolution } from '../provider';
import { createConversationSelectedFileSend } from '../sendConversationSelectedFile';
import {
  selectedFileRouteChanges as changes,
  syntheticFileSelection,
  syntheticFileTransport,
  type MutableFileSelection,
} from '../testSupport/selectedFileRouteFixture';

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;
type Phase = 'confirm' | 'read';

function harness(
  options: {
    change?: (selected: MutableFileSelection) => void;
    during?: Phase;
    approve?: boolean;
    routeCurrent?: { value: boolean };
    consentCurrent?: { value: boolean };
    owner?: AbortController;
  } = {},
) {
  const { change, during = 'confirm', approve = true } = options;
  const { routeCurrent, consentCurrent } = options;
  const transport = syntheticFileTransport('Synthetic PDF reply.');
  const selected = syntheticFileSelection(transport);
  const owner = options.owner ?? new AbortController();
  const readVerifiedOriginal = jest.fn(async () => {
    if (during === 'read') change?.(selected);
    return {
      mediaType: 'application/pdf' as const,
      base64: 'JVBERi0xLjQK',
      byteCount: 9,
    };
  });
  const confirm = jest.fn(async () => {
    if (during === 'confirm') change?.(selected);
    return approve;
  });
  const run = createConversationSelectedFileSend({
    selected: selected as ReadySelection,
    fileExtension: 'pdf',
    mediaType: 'application/pdf',
    byteCount: 9,
    prompt: 'Check this synthetic note.',
    signal: owner.signal,
    isCurrent: () => true,
    ...(routeCurrent && { isRouteCurrent: () => routeCurrent.value }),
    ...(consentCurrent && { isConsentCurrent: () => consentCurrent.value }),
    readVerifiedOriginal,
    subscribeInvalidation: () => () => {},
    confirm,
  });
  return { run, transport, readVerifiedOriginal, confirm };
}

test('an unchanged route still sends the approved file once', async () => {
  const { run, transport, readVerifiedOriginal, confirm } = harness();
  await expect(run()).resolves.toEqual({
    status: 'answer',
    text: 'Synthetic PDF reply.',
  });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(readVerifiedOriginal).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledTimes(1);
});

test.each(Object.keys(changes) as (keyof typeof changes)[])(
  'changing %s during approval reports a route change before reading or sending',
  async key => {
    const { run, transport, readVerifiedOriginal, confirm } = harness({
      change: changes[key],
    });
    await expect(run()).resolves.toEqual({ status: 'route_changed' });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(readVerifiedOriginal).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  },
);

test('a caller route witness that lapses during approval reports a route change', async () => {
  const routeCurrent = { value: true };
  const { run, transport, readVerifiedOriginal } = harness({
    routeCurrent,
    change: () => {
      routeCurrent.value = false;
    },
  });
  await expect(run()).resolves.toEqual({ status: 'route_changed' });
  expect(readVerifiedOriginal).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
});

test('withdrawn Settings consent alone during approval stays a silent cancel', async () => {
  const consentCurrent = { value: true };
  const { run, transport, readVerifiedOriginal } = harness({
    consentCurrent,
    change: () => {
      consentCurrent.value = false;
    },
  });
  await expect(run()).resolves.toEqual({ status: 'cancelled' });
  expect(readVerifiedOriginal).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
});

test('a user cancel or owner abort with a moved route stays silent', async () => {
  const declined = harness({ change: changes.model, approve: false });
  await expect(declined.run()).resolves.toEqual({ status: 'refused' });
  const owner = new AbortController();
  const aborted = harness({
    owner,
    change: selected => {
      changes.model(selected);
      owner.abort();
    },
  });
  await expect(aborted.run()).resolves.toEqual({ status: 'cancelled' });
  for (const { readVerifiedOriginal, transport } of [declined, aborted]) {
    expect(readVerifiedOriginal).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  }
});

test.each(Object.keys(changes) as (keyof typeof changes)[])(
  'changing %s while the original is read stops before any request',
  async key => {
    const { run, transport, readVerifiedOriginal } = harness({
      change: changes[key],
      during: 'read',
    });
    await expect(run()).resolves.toEqual({ status: 'unavailable' });
    expect(readVerifiedOriginal).toHaveBeenCalledTimes(1);
    expect(transport).not.toHaveBeenCalled();
  },
);
