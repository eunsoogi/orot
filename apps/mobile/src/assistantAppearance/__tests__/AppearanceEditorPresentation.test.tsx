import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { AppearanceEditor } from '../AppearanceEditor';
import {
  appearanceStore,
  type createAppearanceStore,
} from '../appearanceStore';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { deferred } from '../../../test-support/deferred';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';

let mockWidth = 466;

jest.mock('../appearanceStore', () => ({
  appearanceStore: { save: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    useSafeAreaInsets: () => ({ top: 0, right: 84, left: 0, bottom: 34 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: mockWidth, height: 678 }),
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    SafeAreaView: (props: {
      children?: ReactNode;
      edges?: readonly string[];
      testID?: string;
    }) =>
      React.createElement(
        View,
        { accessibilityHint: props.edges?.join(','), testID: props.testID },
        props.children,
      ),
  };
});

beforeEach(() => {
  mockWidth = 466;
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest.mocked(appearanceStore.save).mockReset();
});

const saved = { avatar: 'sun', name: null } as const;

function layoutOf(view: Awaited<ReturnType<typeof render>>) {
  return {
    edges: view.getByTestId('safe-area-root').props.accessibilityHint,
    column: StyleSheet.flatten(
      view.getByTestId('safe-area-scroll-readable-content').props.style,
    ),
  };
}

// `presentation`, not whether a saved appearance exists, picks the layout.
test('a modal editor keeps the horizontal lane even without a saved appearance', async () => {
  const view = await render(
    <AppearanceEditor onSave={jest.fn()} presentation="modal" />,
  );
  const { edges, column } = layoutOf(view);
  expect(edges).toBe('top');
  expect(column.maxWidth).toBeUndefined();
});

test.each([320, 466])(
  'the onboarding screen keeps its own column and the same pill at %dpt',
  async width => {
    mockWidth = width;
    const view = await render(
      <AppearanceEditor
        initial={saved}
        onSave={jest.fn()}
        presentation="screen"
      />,
    );
    const { edges, column } = layoutOf(view);
    // The outer-edge indicator keeps top and left; the right inset is padding.
    expect(edges).toBe('top,left');
    expect(column).toMatchObject({ maxWidth: 520, alignSelf: 'center' });
    expect(view.queryByTestId('assistant-appearance-sheet')).toBeNull();
    const [shell] = view.getAllByTestId('assistant-appearance-name-field');
    expect(view.getAllByTestId('assistant-appearance-name-field')).toHaveLength(
      1,
    );
    expect(shell).toHaveStyle({ borderRadius: 9999, minHeight: 44 });
    expect(StyleSheet.flatten(shell.props.style).borderWidth).toBeUndefined();
    const name = view.getByLabelText(t('assistantAppearance.nameOptional'));
    expect(name).toHaveProp('returnKeyType', 'done');
    await fireEvent.changeText(name, '화면 비서');
    expect(name).toHaveDisplayValue('화면 비서');
    expect(appearanceStore.save).not.toHaveBeenCalled();
  },
);

test.each([320, 466])(
  'Settings uses the keyboard-safe pill and UIKit page-sheet dismissal at %dpt',
  async width => {
    mockWidth = width;
    const cancel = jest.fn();
    const view = await render(
      <AppearanceEditor initial={saved} onSave={jest.fn()} onCancel={cancel} />,
    );
    const sheet = await view.findByTestId('assistant-appearance-sheet');
    const grip = view.getByTestId('assistant-appearance-sheet-grabber', {
      includeHiddenElements: true,
    });
    expect(sheet.props).toMatchObject({
      presentationStyle: 'pageSheet',
      allowSwipeDismissal: true,
      animationType: 'slide',
    });
    expect(grip.props.pointerEvents).toBe('none');
    const scroll = view.getByTestId('assistant-appearance-scroll');
    expect(scroll).toHaveStyle({ backgroundColor: appColors.background });
    expect(grip.parent).toHaveStyle({
      flex: 1,
      backgroundColor: appColors.background,
    });
    expect(grip.parent).toContainElement(scroll);
    expect(
      view.getByRole('header', { name: t('assistantAppearance.title') }),
    ).toHaveStyle({ textAlign: 'left' });
    expect(
      view.getByTestId('assistant-appearance-scroll').props
        .automaticallyAdjustKeyboardInsets,
    ).toBe(true);
    const shell = view.getByTestId('assistant-appearance-name-field');
    expect(shell).toHaveStyle({ borderRadius: 9999, minHeight: 44 });
    expect(StyleSheet.flatten(shell.props.style).borderWidth).toBeUndefined();
    const name = view.getByLabelText(t('assistantAppearance.nameOptional'));
    expect(name).toHaveProp(
      'accessibilityLabel',
      t('assistantAppearance.nameLabel'),
    );
    await fireEvent.changeText(name, '저장하지 않은 이름');
    // Simulate UIKit's completed downward dismissal, not a custom JS gesture.
    await fireEvent(sheet, 'requestClose');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(appearanceStore.save).not.toHaveBeenCalled();
  },
);

test('sheet cannot dismiss while saving; an explicit blank name survives a reopen', async () => {
  const { createAppearanceStore: create } =
    jest.requireActual<typeof import('../appearanceStore')>(
      '../appearanceStore',
    );
  const db = openSqliteTestDatabase(':memory:');
  const actual: ReturnType<typeof createAppearanceStore> = create(
    async () => db.database,
  );
  const held = deferred();
  const cancel = jest.fn();
  const savedCallback = jest.fn();
  jest
    .mocked(appearanceStore.save)
    .mockImplementationOnce(async value => {
      await held.promise;
      return actual.save(value);
    })
    .mockImplementation(actual.save);
  try {
    const first = await render(
      <AppearanceEditor
        initial={saved}
        onSave={savedCallback}
        onCancel={cancel}
      />,
    );
    const firstSheet = await first.findByTestId('assistant-appearance-sheet');
    await fireEvent.changeText(
      first.getByLabelText(t('assistantAppearance.nameOptional')),
      '가'.repeat(25),
    );
    await fireEvent.press(first.getByTestId('assistant-appearance-save'));
    expect(await first.findByRole('alert')).toHaveTextContent(
      t('assistantAppearance.invalidLength'),
    );
    expect(appearanceStore.save).not.toHaveBeenCalled();
    await fireEvent.changeText(
      first.getByLabelText(t('assistantAppearance.nameOptional')),
      '새 비서',
    );
    const pendingSave = fireEvent.press(
      first.getByTestId('assistant-appearance-save'),
    );
    await waitFor(() =>
      expect(firstSheet.props.allowSwipeDismissal).toBe(false),
    );
    await fireEvent(firstSheet, 'requestClose');
    expect(cancel).not.toHaveBeenCalled();
    await act(async () => held.resolve());
    await pendingSave;
    await waitFor(() =>
      expect(savedCallback).toHaveBeenCalledWith({
        avatar: saved.avatar,
        name: '새 비서',
      }),
    );
    const stored = await actual.load();
    expect(stored).toEqual({ avatar: saved.avatar, name: '새 비서' });
    await first.unmount();
    const second = await render(
      <AppearanceEditor
        initial={stored!}
        onSave={savedCallback}
        onCancel={cancel}
      />,
    );
    await second.findByTestId('assistant-appearance-sheet');
    expect(
      second.getByLabelText(t('assistantAppearance.nameOptional')).props.value,
    ).toBe('새 비서');
    await fireEvent.changeText(
      second.getByLabelText(t('assistantAppearance.nameOptional')),
      ' ',
    );
    await fireEvent.press(second.getByTestId('assistant-appearance-save'));
    await waitFor(() => expect(savedCallback).toHaveBeenLastCalledWith(saved));
    expect(await actual.load()).toEqual(saved);
    await second.unmount();
  } finally {
    held.resolve();
    db.close();
  }
});
