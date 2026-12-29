import '../../../test-support/mocks/settingsSaveUndo';
import { act, renderHook } from '@testing-library/react-native';
import { initialPreferences, liveModel } from '../liveVoicePreferences';
import { useOpenAiVoicePairSave } from '../useOpenAiVoicePairSave';

function fixture() {
  return {
    active: true,
    pair: {
      speechModel: liveModel,
      backendModel: 'gpt-6-luna' as const,
      accountRevision: 5,
    },
    preferences: { ...initialPreferences, voice: 'noeul' as const },
    commit: jest.fn(async (_input: { current: () => boolean }) => () => true),
    onSaved: jest.fn(),
    onUnavailable: jest.fn(),
  };
}
type Input = ReturnType<typeof fixture>;
const open = (initialProps: Input) =>
  renderHook((props: Input) => useOpenAiVoicePairSave(props), { initialProps });

test('does not persist a new grant or preferences when cancelled or ownership changes', async () => {
  const input = fixture();
  const form = await open(input);
  await act(async () => {
    form.result.current.save();
  });
  expect(form.result.current.disclosureSheet).not.toBeNull();
  await act(async () =>
    form.result.current.disclosureSheet?.props.onDecision(false),
  );
  expect(input.commit).not.toHaveBeenCalled();
  await act(async () => {
    form.result.current.save();
  });
  const stale = form.result.current.disclosureSheet?.props.onDecision;
  expect(stale).toBeDefined();
  await form.rerender({
    ...input,
    pair: { ...input.pair, accountRevision: 6 },
  });
  await act(async () => stale?.(true));
  expect(input.commit).not.toHaveBeenCalled();
  expect(input.onSaved).not.toHaveBeenCalled();
});

test('hiding and returning to retained voice tab cannot revive an approved held writer', async () => {
  const input = fixture();
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  let writerCurrent: (() => boolean) | undefined;
  const committed = jest.fn();
  input.commit.mockImplementation(async ({ current }) => {
    writerCurrent = current;
    await held;
    if (!current()) throw new Error('Settings draft expired');
    committed();
    return () => true;
  });
  const form = await open(input);
  await act(async () => {
    form.result.current.save();
  });
  expect(input.commit).not.toHaveBeenCalled();
  await act(async () =>
    form.result.current.disclosureSheet?.props.onDecision(true),
  );
  expect(input.commit).toHaveBeenCalledWith(
    expect.objectContaining({ preferences: input.preferences }),
  );
  expect(writerCurrent?.()).toBe(true);
  await form.rerender({ ...input, active: false });
  expect(writerCurrent?.()).toBe(false);
  await form.rerender(input);
  expect(writerCurrent?.()).toBe(false);
  await act(async () => release());
  expect(committed).not.toHaveBeenCalled();
  expect(input.onSaved).not.toHaveBeenCalled();
});
