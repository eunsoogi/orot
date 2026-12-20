import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { ConversationComposer } from '../ConversationComposer';
import { OverviewComposerOmitsFooter } from '../ConversationOverviewContent';

const warning = '합성 문서의 내용을 읽지 못했어요. 다른 파일을 선택해 주세요.';
const makeProps = () => ({
  value: '합성 질문',
  busy: false,
  onChangeText: jest.fn(),
  onSend: jest.fn(),
  onCancel: jest.fn(),
});
const field = () => screen.getByTestId('rag-conversation-composer-field');
const input = () => screen.getByTestId('rag-conversation-input');
const notice = () => screen.getByTestId('rag-conversation-composer-warning');
const warningText = () => within(field()).getByRole('alert');

test.each([false, true])(
  'shares the composer glass with one wrapping warning and its controls (Overview: %s)',
  async overview => {
    const props = makeProps();
    const remove = jest.fn();
    const document = {
      kind: 'file' as const,
      title: 'Synthetic PDF',
      removeLabel: 'Remove synthetic file',
      onRemove: remove,
    };
    const mounted = (preflightError: string) => (
      <OverviewComposerOmitsFooter.Provider value={overview}>
        <ConversationComposer
          {...props}
          compact={overview}
          documents={[document]}
          preflightError={preflightError}
        />
      </OverviewComposerOmitsFooter.Provider>
    );
    const view = await render(mounted(warning));
    const glass = within(field()).getAllByTestId(
      'rag-conversation-composer-glass',
    );
    expect(glass).toHaveLength(1);
    expect(glass[0].type).toBe('ComposerGlassView');
    expect(glass[0].props.pointerEvents).toBe('none');
    expect(warningText()).toBe(screen.getByTestId('rag-conversation-error'));
    expect(screen.getAllByText(warning)).toHaveLength(1);
    expect(warningText().props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(warningText().props.style).color).toEqual(
      appColors.text,
    );
    const row = StyleSheet.flatten(notice().props.style);
    expect(row.position).toBeUndefined();
    expect(row.backgroundColor).toBeUndefined();
    expect(row.paddingHorizontal).toBeGreaterThan(0);
    expect(
      within(field()).getByTestId('conversation-file-selection'),
    ).toBeTruthy();
    await fireEvent.press(
      screen.getByRole('button', { name: document.removeLabel }),
    );
    expect(remove).toHaveBeenCalledTimes(1);
    expect(within(field()).getByTestId('rag-conversation-input')).toBe(input());
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    expect(props.onSend).toHaveBeenCalledTimes(1);
    await view.rerender(mounted(''));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input().props.value).toBe(props.value);
  },
);

test('reserves measured warning height without losing the scaled editor line', async () => {
  const original = Dimensions.get('window');
  Dimensions.set({ window: { ...original, height: 874, fontScale: 2 } });
  try {
    const props = makeProps();
    const mounted = (preflightError: string) => (
      <ConversationComposer
        {...props}
        maximumInputHeight={165}
        preflightError={preflightError}
      />
    );
    const view = await render(mounted(warning));
    const style = () => StyleSheet.flatten(input().props.style);
    const accessories = () =>
      screen.getByTestId('rag-conversation-composer-accessories');
    expect(style().maxHeight).toBe(style().minHeight);
    await fireEvent(accessories(), 'contentSizeChange', 375, 62);
    expect(style().maxHeight).toBe(103);
    await fireEvent(accessories(), 'contentSizeChange', 375, 139);
    expect(style().maxHeight).toBe(style().minHeight);
    expect(input().props.scrollEnabled).toBe(true);
    const earlierAccessories = accessories();
    const editor = input();
    await view.rerender(mounted('다른 합성 경고'));
    expect(accessories()).not.toBe(earlierAccessories);
    expect(input()).toBe(editor);
    // Never lend the previous warning's measured height to a new string.
    expect(style().maxHeight).toBe(style().minHeight);
    await fireEvent(accessories(), 'contentSizeChange', 375, 42);
    expect(style().maxHeight).toBe(123);
    await view.rerender(mounted(''));
    expect(style().maxHeight).toBe(165);
  } finally {
    await act(() => Dimensions.set({ window: original }));
  }
});

test('keeps a recovery action with the warning it explains', async () => {
  const props = makeProps();
  const retryAnswer = jest.fn();
  await render(
    <ConversationComposer
      {...props}
      preflightError={warning}
      retryAnswer={retryAnswer}
    />,
  );
  const retry = within(field()).getByRole('button', {
    name: t('assistantAppearance.retry'),
  });
  expect(warningText()).toBeTruthy();
  await fireEvent.press(retry);
  expect(retryAnswer).toHaveBeenCalledTimes(1);
  expect(props.onSend).not.toHaveBeenCalled();
});
