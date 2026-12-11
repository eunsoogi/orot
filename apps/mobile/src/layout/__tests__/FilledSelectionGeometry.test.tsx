import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { ManualHistoryKindControls } from '../../manualHistory/ManualHistoryKindControls';
import {
  MANUAL_HISTORY_KINDS,
  type ManualHistoryKind,
} from '../../manualHistory/types';
import {
  OpenAiVoiceModelTabs,
  type OpenAiVoiceModelTab,
} from '../../voiceSettings/OpenAiVoiceModelTabs';
import { appColors } from '../appColors';
import { appRadii } from '../appRadii';
import { appSpacing } from '../appSpacing';

test('only the painted manual-health kind is a pill; its radio target is unchanged', async () => {
  const [first, second] = MANUAL_HISTORY_KINDS;
  const onChange = jest.fn();
  const controls = (kind: ManualHistoryKind = first, disabled = false) => (
    <ManualHistoryKindControls
      kind={kind}
      onChange={onChange}
      disabled={disabled}
      inline
    />
  );
  const view = await render(controls());
  const button = (kind: ManualHistoryKind) =>
    screen.getByTestId(`manual-history-kind-${kind}`);
  const style = (kind: ManualHistoryKind) =>
    StyleSheet.flatten(button(kind).props.style);
  expect(style(first)).toMatchObject({
    backgroundColor: appColors.primarySoft,
    borderColor: appColors.primaryText,
    borderRadius: appRadii.full,
    borderWidth: 1,
    minHeight: 48,
    padding: appSpacing.md,
  });
  expect(style(second)).toMatchObject({
    borderRadius: appRadii.md,
    borderWidth: 1,
    minHeight: 48,
    padding: appSpacing.md,
  });
  expect(style(second).backgroundColor).toBeUndefined();
  expect(button(first)).toBeSelected();
  await fireEvent.press(button(second));
  expect(onChange).toHaveBeenCalledWith(second);

  await view.rerender(controls(second, true));
  expect(button(second)).toBeSelected();
  expect(button(second)).toBeDisabled();
  expect(style(second).borderRadius).toBe(appRadii.full);
  expect(style(first).borderRadius).toBe(appRadii.md);
  await fireEvent.press(button(first));
  expect(onChange).toHaveBeenCalledTimes(1);
});

test('Voice settings paints only the selected tab as a pill without changing placement or routing', async () => {
  const onSelect = jest.fn();
  const tabs = (selected: OpenAiVoiceModelTab, disabled = false) => (
    <OpenAiVoiceModelTabs
      selected={selected}
      disabled={disabled}
      onSelect={onSelect}
      speech={<Text>Synthetic voice pane</Text>}
      tools={<Text>Synthetic tools pane</Text>}
    />
  );
  const view = await render(tabs('speech'));
  const tab = (key: OpenAiVoiceModelTab) =>
    screen.getByTestId(`openai-voice-model-tab-${key}`);
  const style = (key: OpenAiVoiceModelTab) =>
    StyleSheet.flatten(tab(key).props.style);
  expect(style('speech')).toMatchObject({
    backgroundColor: appColors.text,
    borderRadius: appRadii.full,
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.compact,
  });
  expect(style('tools')).toMatchObject({
    borderRadius: appRadii.xl,
    minHeight: 44,
  });
  expect(style('tools').backgroundColor).toBeUndefined();
  expect(tab('speech')).toBeSelected();
  expect(screen.getByText('Synthetic voice pane')).toBeVisible();
  await fireEvent.press(tab('tools'));
  expect(onSelect).toHaveBeenCalledWith('tools');

  await view.rerender(tabs('tools', true));
  expect(tab('tools')).toBeSelected();
  expect(tab('tools')).toBeDisabled();
  expect(style('tools').borderRadius).toBe(appRadii.full);
  expect(style('speech').borderRadius).toBe(appRadii.xl);
  expect(screen.getByText('Synthetic tools pane')).toBeVisible();
  await fireEvent.press(tab('speech'));
  expect(onSelect).toHaveBeenCalledTimes(1);
});
