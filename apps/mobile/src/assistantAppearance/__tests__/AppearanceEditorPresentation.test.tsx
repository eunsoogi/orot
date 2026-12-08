import { render } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { AppearanceEditor } from '../AppearanceEditor';

jest.mock('../appearanceStore', () => ({
  appearanceStore: { save: jest.fn() },
}));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    useSafeAreaInsets: () => ({ top: 0, right: 84, left: 0, bottom: 34 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 466, height: 678 }),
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

test('a screen editor keeps the first-run column even with a saved appearance', async () => {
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
});
