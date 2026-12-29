import { act, renderHook } from '@testing-library/react-native';
import { disclosedInformation } from '../settingsDisclosureSummary';
import { useSettingsDisclosure } from '../useSettingsDisclosure';

const summary = {
  providerId: 'openai-live',
  modelId: 'gpt-live-1.1',
  recipient: 'OpenAI Live API',
  subtitle: 'Synthetic title',
  ...disclosedInformation([{ kind: 'conversation', text: 'Synthetic scope' }]),
  notice: 'Synthetic notice',
};

it('rejects competing and aborted decisions and cannot accept an old callback for the same summary', async () => {
  const form = await renderHook(useSettingsDisclosure);
  const signal = new AbortController();
  let first!: Promise<boolean>;
  await act(async () => {
    first = form.result.current.confirmDisclosure(summary, signal.signal);
  });
  const obsolete = form.result.current.disclosureSheet?.props.onDecision;
  expect(obsolete).toBeDefined();
  await expect(form.result.current.confirmDisclosure(summary)).resolves.toBe(
    false,
  );
  await act(async () => signal.abort());
  await expect(first).resolves.toBe(false);
  expect(form.result.current.disclosureSheet).toBeNull();
  let second!: Promise<boolean>;
  await act(async () => {
    second = form.result.current.confirmDisclosure(summary);
  });
  await act(async () => obsolete(true));
  expect(form.result.current.disclosureSheet).not.toBeNull();
  await act(async () =>
    form.result.current.disclosureSheet?.props.onDecision(true),
  );
  await expect(second).resolves.toBe(true);
});

it('contains a summary only and unmount cannot grant permission', async () => {
  const form = await renderHook(useSettingsDisclosure);
  let pending!: Promise<boolean>;
  await act(async () => {
    pending = form.result.current.confirmDisclosure(summary);
  });
  expect(form.result.current.disclosureSheet?.props.summary).toEqual(summary);
  expect(form.result.current.disclosureSheet?.props.request).toBeUndefined();
  await form.unmount();
  await expect(pending).resolves.toBe(false);
});

it('separates the local-only decision and denies a retired button', async () => {
  const form = await renderHook(useSettingsDisclosure);
  const owner = new AbortController();
  type Pending = ReturnType<
    ReturnType<typeof useSettingsDisclosure>['reviewDisclosure']
  >;
  let first!: Pending;
  await act(async () => {
    first = form.result.current.reviewDisclosure(summary, owner.signal, true);
  });
  const retired = form.result.current.disclosureSheet?.props.onDecision;
  expect(form.result.current.disclosureSheet?.props.summary).toMatchObject({
    cancelLabel: '동의 없이 저장',
  });
  expect(retired).toBeDefined();
  await act(async () => owner.abort());
  await expect(first).resolves.toBe('cancel');

  let second!: Pending;
  await act(async () => {
    second = form.result.current.reviewDisclosure(summary);
  });
  await act(async () => retired(false));
  const sheet = form.result.current.disclosureSheet;
  expect(sheet).not.toBeNull();
  expect(sheet?.props.summary).toEqual(summary);
  await act(async () => sheet?.props.onDecision(true));
  await expect(second).resolves.toBe('approve');

  let third!: Pending;
  await act(async () => {
    third = form.result.current.reviewDisclosure(summary, undefined, true);
  });
  await act(async () =>
    form.result.current.disclosureSheet?.props.onDecision(false),
  );
  await expect(third).resolves.toBe('keep-local');
  await form.unmount();
});
