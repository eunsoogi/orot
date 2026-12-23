import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { AppText } from '../AppText';
import { PersonalSourceSheet } from '../../aiFeatures/integration/PersonalSourceSheet';
import { measuredModalActionLayout } from '../measuredModalActionLayout';

import {
  closeID,
  saveID,
  bodyID,
  headingID,
  dockID,
  topID,
  host,
  bodyFrame,
  headingFrame,
  ordinary,
  installWitnesses,
  stage,
  signal,
  frame,
} from '../testSupport/measuredModalActionSurfaceFixture';

test('a natural measured heading lends its existing band to both complete controls without changing the body or title', async () => {
  const witnesses = installWitnesses();
  const close = jest.fn(),
    save = jest.fn();
  const view = await render(stage(close, save));
  try {
    const scroll = screen.getByTestId('synthetic-scroll');
    expect(screen.queryByTestId(topID)).toBeNull();
    expect(
      within(screen.getByTestId(dockID)).getByTestId(closeID),
    ).toBeVisible();
    await signal();
    await frame('measured-modal-action-surface', host);
    await frame(bodyID, bodyFrame);
    await frame(headingID, headingFrame);
    const floating = screen.getByTestId(topID);
    expect(floating).toHaveStyle({
      position: 'absolute',
      top: 0,
      start: 220,
      width: 96,
    });
    expect(screen.queryByTestId(dockID)).toBeNull();
    expect(screen.getByTestId('synthetic-scroll')).toBe(scroll);
    expect(screen.getAllByRole('header')).toHaveLength(1);
    expect(screen.getByTestId(headingID)).not.toHaveStyle({ minHeight: 44 });
    expect(within(floating).getByTestId(closeID)).toHaveStyle({
      width: 44,
      height: 44,
    });
    expect(within(floating).getByTestId(saveID)).not.toBeEnabled();
    await fireEvent.press(within(floating).getByTestId(saveID));
    expect(save).not.toHaveBeenCalled();
    await fireEvent.press(within(floating).getByTestId(closeID));
    expect(close).toHaveBeenCalledTimes(1);
    await fireEvent.scroll(scroll, {
      nativeEvent: { contentOffset: { x: 0, y: 340 } },
    });
    expect(screen.getByTestId(topID)).toBe(floating);
    // A long natural heading blocks the existing aperture, not the original
    // title/body layout. Both controls stay in the sibling direct bottom dock.
    witnesses.heading({ ...headingFrame, width: 300 });
    await frame(headingID, { ...headingFrame, width: 300 });
    expect(screen.queryByTestId(topID)).toBeNull();
    expect(screen.getByTestId('synthetic-scroll')).toBe(scroll);
    expect(
      within(screen.getByTestId(dockID)).getByTestId(closeID),
    ).toBeVisible();
    expect(
      within(screen.getByTestId(dockID)).getByTestId(saveID),
    ).toBeVisible();
  } finally {
    witnesses.restore();
    await view.unmount();
  }
});

test('the titleless full-width scroll does not manufacture a reserved top header; Close stays outside the body', async () => {
  const witnesses = installWitnesses();
  witnesses.body({ ...bodyFrame, y: 0 });
  const close = jest.fn(),
    save = jest.fn();
  const view = await render(stage(close, save, false));
  try {
    await signal();
    await frame('measured-modal-action-surface', host);
    await frame(bodyID, { ...bodyFrame, y: 0 });
    expect(screen.queryByTestId(headingID)).toBeNull();
    expect(screen.queryByTestId(topID)).toBeNull();
    expect(screen.queryByTestId('floating-modal-action-header')).toBeNull();
    const dock = screen.getByTestId(dockID);
    expect(
      within(screen.getByTestId(bodyID)).queryByTestId(closeID),
    ).toBeNull();
    expect(screen.getAllByTestId(closeID)).toHaveLength(1);
    expect(within(dock).getByTestId(closeID)).toHaveStyle({
      width: 44,
      height: 44,
    });
    await fireEvent.press(within(dock).getByTestId(closeID));
    expect(close).toHaveBeenCalledTimes(1);
    // Detached geometry cannot dispatch a queued predecessor callback.
    const stale = within(dock).getByTestId(closeID).props.onPress;
    await signal({ windowDetached: ordinary.windowObservationID });
    expect(typeof stale).toBe('function');
    stale();
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    witnesses.restore();
    await view.unmount();
  }
});

test('fit uses actual window coordinates and safe keyboard aperture without decorative-gutter denial', () => {
  const geometry = createNavigationGeometrySnapshot({
    ...ordinary,
    windowBounds: { x: 0, y: 0, width: 100, height: 400 },
    safeAreaInsets: { top: 0, bottom: 0, left: 0, right: 0 },
    dockedKeyboardFrame: { x: 0, y: 260, width: 100, height: 140 },
  })!;
  const narrow = { x: 10, y: 10, width: 70, height: 350 };
  const body = { ...narrow };
  const fit = measuredModalActionLayout(
    { host: narrow, body },
    geometry,
    1,
    20,
    false,
  )!;
  expect(fit.top).toBeUndefined();
  expect(fit.bottom).toMatchObject({
    start: 26,
    top: 206,
    width: 44,
    pageSize: 1,
  });
  const noSpace = { ...narrow, width: 43 };
  const impossible = measuredModalActionLayout(
    { host: noSpace, body: noSpace },
    geometry,
    1,
    0,
    false,
  )!;
  expect(impossible).toEqual({ top: undefined, bottom: undefined });
});

test('the actual PersonalSourceSheet donates only its natural measured title, then closes the same reader outside its scroll', async () => {
  const witnesses = installWitnesses();
  const close = jest.fn();
  const view = await render(
    <PersonalSourceSheet close={close}>
      <ScrollView testID="personal-source-scroll">
        <AppText>합성 근거</AppText>
      </ScrollView>
    </PersonalSourceSheet>,
  );
  try {
    const scroll = screen.getByTestId('personal-source-scroll');
    await signal();
    await frame('measured-modal-action-surface', host);
    await frame(bodyID, bodyFrame);
    await frame(headingID, headingFrame);
    const floating = screen.getByTestId(topID);
    expect(floating).toHaveStyle({
      position: 'absolute',
      top: 0,
      start: 272,
      width: 44,
    });
    expect(screen.queryByTestId(dockID)).toBeNull();
    expect(screen.getByTestId('personal-source-scroll')).toBe(scroll);
    expect(
      within(screen.getByTestId(headingID)).getByRole('header'),
    ).toBeVisible();
    expect(
      within(scroll).queryByTestId('conversation-personal-source-close'),
    ).toBeNull();
    await fireEvent.press(
      within(floating).getByTestId('conversation-personal-source-close'),
    );
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    witnesses.restore();
    await view.unmount();
  }
});

test('a newly obstructed native safe area cannot dispatch a fresh pending dock while same-window measurements are delayed', async () => {
  const witnesses = installWitnesses();
  witnesses.body({ ...bodyFrame, y: 0 });
  const close = jest.fn(),
    save = jest.fn();
  const view = await render(stage(close, save, false));
  try {
    await signal();
    await frame('measured-modal-action-surface', host);
    await frame(bodyID, { ...bodyFrame, y: 0 });
    const prior = screen.getByTestId(closeID).props.onPress;
    await fireEvent.press(screen.getByTestId(closeID));
    expect(close).toHaveBeenCalledTimes(1);
    witnesses.hold();
    await signal({
      ...ordinary,
      reservedRegions: [
        {
          id: 'native-bottom-obstruction',
          kind: 'occlusion',
          frame: { x: 0, y: 690, width: 360, height: 70 },
          isActive: true,
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
        },
      ],
    });
    // The original settled callback is stale. Also test a newly rendered
    // pending target, if present: it must never bypass the new obstruction.
    await act(async () => prior());
    const speculative = screen.queryByTestId(closeID);
    if (speculative) await fireEvent.press(speculative);
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId(dockID)).toBeNull();
    await act(async () => witnesses.release());
    expect(screen.queryByTestId(closeID)).toBeNull();
    await signal();
    await fireEvent.press(screen.getByTestId(closeID));
    expect(close).toHaveBeenCalledTimes(2);
  } finally {
    witnesses.restore();
    await view.unmount();
  }
});
