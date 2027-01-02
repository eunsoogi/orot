import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { useNavigationLocalSurface } from '../NavigationLocalSurfaceContext';
import { Pressable, StyleSheet, Text } from 'react-native';
import {
  MeasuredLocalLayout,
  MeasuredSurfaceContent,
  MeasuredWindowLayout,
  useMeasuredSurfaceMetrics,
} from '../MeasuredNavigationSurface';

const first = {
  generation: 1,
  revision: 1,
  frame: { x: 12, y: 20, width: 300, height: 600 },
  insets: { top: 20, right: 11, bottom: 31, left: 7 },
};
const zero = { top: 0, right: 0, bottom: 0, left: 0 };
function Content({ rendered }: { readonly rendered?: () => void }) {
  rendered?.();
  const [draft, setDraft] = useState('initial');
  const metrics = useMeasuredSurfaceMetrics();
  const metric = useNavigationLocalSurface();
  return (
    <MeasuredSurfaceContent
      testID="measured-content"
      edges={['top', 'right']}
      basePadding={{ right: 5 }}
    >
      <Text testID="local-receipt">
        {metric ? `${metric.generation}:${metric.revision}` : 'pending'}
      </Text>
      <Text testID="surface-frame">{JSON.stringify(metrics.frame)}</Text>
      <Text testID="surface-insets">{JSON.stringify(metrics.insets)}</Text>
      <Pressable testID="edit-draft" onPress={() => setDraft('edited')}>
        <Text>{draft}</Text>
      </Pressable>
    </MeasuredSurfaceContent>
  );
}
const sensor = (id: string) =>
  screen.getByTestId(id, { includeHiddenElements: true });
const emit = (id: string, nativeEvent: object) =>
  fireEvent(sensor(id), 'localSurfaceChange', { nativeEvent });
const padding = () =>
  StyleSheet.flatten(screen.getByTestId('measured-content').props.style);

/** A lost first native delivery is represented by withholding the event. The
 * same first receipt, when replayed, must mount and accept exactly once. */
test('window layout waits for actual first receipt and preserves settled state after detach', async () => {
  const id = 'navigation-window-geometry-sensor';
  await render(
    <MeasuredWindowLayout>
      <Content />
    </MeasuredWindowLayout>,
  );
  expect(screen.queryByTestId('measured-content')).toBeNull();
  expect(screen.queryByTestId('local-receipt')).toBeNull();
  await emit(id, first);
  expect(padding()).toMatchObject({ paddingTop: 20, paddingRight: 16 });
  expect(padding()).not.toHaveProperty('paddingBottom');
  expect(screen.getByTestId('local-receipt').props.children).toBe('1:1');
  await fireEvent.press(screen.getByTestId('edit-draft'));
  await emit(id, first);
  expect(screen.getByText('edited')).toBeTruthy();
  expect(screen.getByTestId('local-receipt').props.children).toBe('1:1');
  await emit(id, { ...first, revision: 2, frame: { ...first.frame, x: 14 } });
  expect(screen.getByTestId('local-receipt').props.children).toBe('1:2');
  await emit(id, first);
  expect(screen.getByTestId('local-receipt').props.children).toBe('1:2');
  await emit(id, { generation: 1, revision: 3, detached: true });
  expect(screen.getByTestId('local-receipt').props.children).toBe('pending');
  expect(screen.getByText('edited')).toBeTruthy();
  await emit(id, { ...first, revision: 4 });
  expect(screen.getByTestId('local-receipt').props.children).toBe('pending');
  const rotated = {
    ...first,
    generation: 2,
    frame: { x: 18, y: 7, width: 600, height: 300 },
    insets: { top: 2, right: 28, bottom: 0, left: 14 },
  };
  await emit(id, rotated);
  expect(screen.getByTestId('local-receipt').props.children).toBe('2:1');
  expect(padding()).toMatchObject({ paddingTop: 2, paddingRight: 33 });
  expect(screen.getByTestId('surface-frame').props.children).toBe(
    JSON.stringify(rotated.frame),
  );
  expect(screen.getByText('edited')).toBeTruthy();
});

test('explicit consumed-zero initial local frame is mount-only and not an attachment receipt', async () => {
  const id = 'navigation-local-surface-sensor';
  const initial = { frame: first.frame, insets: zero };
  const fixture = (frame: typeof first.frame) => (
    <MeasuredLocalLayout initialMetrics={{ frame, insets: zero }}>
      <Content />
    </MeasuredLocalLayout>
  );
  const view = await render(fixture(initial.frame));
  expect(padding()).toMatchObject({ paddingTop: 0, paddingRight: 5 });
  expect(screen.getByTestId('local-receipt').props.children).toBe('pending');
  await view.rerender(fixture({ ...initial.frame, x: 222 }));
  expect(screen.getByTestId('surface-frame').props.children).toBe(
    JSON.stringify(initial.frame),
  );
  await emit(id, first);
  expect(screen.getByTestId('local-receipt').props.children).toBe('1:1');
  expect(padding()).toMatchObject({ paddingTop: 20, paddingRight: 16 });
});

test('nested owner inherits parent once then keeps independent controller frame without borrowing later events', async () => {
  const rootID = 'navigation-window-geometry-sensor';
  const localID = 'navigation-local-surface-sensor';
  await render(
    <MeasuredWindowLayout>
      <MeasuredLocalLayout>
        <Content />
      </MeasuredLocalLayout>
    </MeasuredWindowLayout>,
  );
  await emit(rootID, first);
  expect(screen.getByTestId('local-receipt').props.children).toBe('pending');
  expect(padding()).toMatchObject({ paddingTop: 20, paddingRight: 16 });
  await emit(rootID, { ...first, revision: 2, insets: zero });
  expect(padding()).toMatchObject({ paddingTop: 20, paddingRight: 16 });
  const own = {
    ...first,
    generation: 2,
    frame: { ...first.frame, x: 90 },
    insets: zero,
  };
  await emit(localID, own);
  expect(screen.getByTestId('local-receipt').props.children).toBe('2:1');
  expect(padding()).toMatchObject({ paddingTop: 0, paddingRight: 5 });
  expect(screen.getByTestId('surface-frame').props.children).toBe(
    JSON.stringify(own.frame),
  );
});

const emitVisualInsets = (id: string, insets: typeof first.insets) =>
  fireEvent(sensor(id), 'experimental_onSafeAreaInsetsChange', {
    nativeEvent: { insets },
  });

test('the root visual inset event changes only padding, never the atomic local receipt', async () => {
  const id = 'navigation-window-geometry-sensor';
  const visual = { top: 42, right: 9, bottom: 12, left: 3 };
  await render(
    <MeasuredWindowLayout>
      <Content />
    </MeasuredWindowLayout>,
  );
  await emitVisualInsets(id, visual);
  // Root layout admission still requires the actual local geometry receipt.
  expect(screen.queryByTestId('measured-content')).toBeNull();
  await emit(id, first);
  expect(padding()).toMatchObject({ paddingTop: 42, paddingRight: 14 });
  expect(screen.getByTestId('local-receipt').props.children).toBe('1:1');
  expect(screen.getByTestId('surface-frame').props.children).toBe(
    JSON.stringify(first.frame),
  );
  expect(screen.getByTestId('surface-insets').props.children).toBe(
    JSON.stringify(first.insets),
  );
  await emit(id, { ...first, revision: 2, insets: zero });
  expect(screen.getByTestId('local-receipt').props.children).toBe('1:2');
  expect(screen.getByTestId('surface-insets').props.children).toBe(
    JSON.stringify(zero),
  );
  expect(padding()).toMatchObject({ paddingTop: 42, paddingRight: 14 });
});

test('the contained route paints its own visual insets without borrowing root visual events', async () => {
  const rootID = 'navigation-window-geometry-sensor';
  const routeID = 'navigation-local-surface-sensor';
  const visual = { top: 8, right: 16, bottom: 12, left: 2 };
  const rendered = jest.fn();
  await render(
    <MeasuredWindowLayout initialMetrics={first}>
      <MeasuredLocalLayout
        initialMetrics={{ frame: first.frame, insets: zero }}
      >
        <Content rendered={rendered} />
      </MeasuredLocalLayout>
    </MeasuredWindowLayout>,
  );
  expect(padding()).toMatchObject({ paddingTop: 0, paddingRight: 5 });
  const initialRenders = rendered.mock.calls.length;
  await emitVisualInsets(rootID, first.insets);
  expect(padding()).toMatchObject({ paddingTop: 0, paddingRight: 5 });
  await emitVisualInsets(routeID, visual);
  expect(padding()).toMatchObject({ paddingTop: 8, paddingRight: 21 });
  expect(rendered).toHaveBeenCalledTimes(initialRenders);
  expect(screen.getByTestId('local-receipt').props.children).toBe('pending');
  expect(screen.getByTestId('surface-insets').props.children).toBe(
    JSON.stringify(zero),
  );
  await fireEvent.press(screen.getByTestId('edit-draft'));
  await emit(routeID, first);
  await emit(routeID, { generation: 1, revision: 2, detached: true });
  expect(screen.getByTestId('local-receipt').props.children).toBe('pending');
  expect(screen.getByText('edited')).toBeTruthy();
  expect(padding()).toMatchObject({ paddingTop: 8, paddingRight: 21 });
});

test('a modal self surface uses only its own native visual insets without a measurement gate', async () => {
  await render(
    <MeasuredLocalLayout
      initialMetrics={{ frame: first.frame, insets: first.insets }}
    >
      <MeasuredSurfaceContent
        selfVisualInsets
        style={{ flex: 1 }}
        testID="modal-self"
      >
        <Text>Self modal content</Text>
      </MeasuredSurfaceContent>
    </MeasuredLocalLayout>,
  );
  const surface = () => screen.getByTestId('modal-self');
  const style = () => StyleSheet.flatten(surface().props.style);
  expect(screen.getByText('Self modal content')).toBeTruthy();
  expect(style()).toEqual({ flex: 1 });
  await fireEvent(surface(), 'experimental_onSafeAreaInsetsChange', {
    nativeEvent: { insets: { top: 12, right: 8, bottom: 5, left: 3 } },
  });
  expect(style()).toMatchObject({
    paddingTop: 12,
    paddingRight: 8,
    paddingBottom: 5,
    paddingLeft: 3,
  });
  const ownStyle = style();
  await emit('navigation-local-surface-sensor', {
    ...first,
    revision: 2,
    insets: { top: 9, right: 9, bottom: 9, left: 9 },
  });
  expect(style()).toEqual(ownStyle);
  await fireEvent(surface(), 'experimental_onSafeAreaInsetsChange', {
    nativeEvent: { insets: zero },
  });
  expect(style()).toMatchObject({
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
  });
  expect(screen.getByText('Self modal content')).toBeTruthy();
});
