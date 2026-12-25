import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  NavigationGeometryProvider,
  useNavigationGeometry,
  useNavigationWindowObservation,
} from '../NavigationGeometryProvider';
import { createNavigationGeometrySnapshot } from '../navigationGeometry';
import { geometryUnderSystemSheet } from '../systemSheetGeometry';
import { attached, windowID } from '../testSupport/physicalRailHarness';
import { openGeometry } from '../testSupport/navigationOpenGeometry';

const page = attached('right', openGeometry);
const [division, camera, status] = page.reservedRegions;
const snapshot = (reading: Parameters<typeof attached>[1]) =>
  createNavigationGeometrySnapshot(reading)!;
const reference = snapshot(page);
/** The status region shrinks and the camera region turns on below a sheet. */
const covered = {
  ...page,
  safeAreaInsets: { ...page.safeAreaInsets, top: 12 },
  reservedRegions: [
    division!,
    { ...camera!, isActive: true },
    { ...status!, frame: { ...status!.frame, height: 60 } },
  ],
};
const keyboard = { x: 0, y: 400, width: 951, height: 269 };

test('readings that describe the sheet leave the page geometry untouched', () => {
  expect(geometryUnderSystemSheet(reference, snapshot(covered), true)).toBe(
    reference,
  );
  // UIKit can omit the rail or scale the presenting view, and the sheet can
  // open a keyboard of its own.
  const sheetState = snapshot({
    ...covered,
    navigationFrame: undefined,
    attachedRailReceipt: undefined,
    hasHinge: undefined,
    hingeObservationPending: true,
    viewportBounds: { x: 10, y: 20, width: 931, height: 640 },
    dockedKeyboardFrame: keyboard,
  });
  expect(geometryUnderSystemSheet(reference, sheetState, true)).toBe(reference);
});

test.each([
  ['resize', { windowBounds: { ...page.windowBounds, width: 700 } }],
  [
    'half-turn rotation',
    { safeAreaInsets: { top: 0, right: 0, bottom: 34, left: 84 } },
  ],
  [
    'fold posture',
    { reservedRegions: [{ ...division!, isActive: true }, camera!, status!] },
  ],
  ['move without a division', { reservedRegions: [camera!, status!] }],
  ['hinge change', { hasHinge: false }],
] as const)('a real %s applies under the sheet', (_, change) => {
  const incoming = snapshot({ ...covered, ...change });
  expect(geometryUnderSystemSheet(reference, incoming, true)).toBeUndefined();
});

test('the page keyboard may leave while its regions stay', () => {
  const typing = snapshot({ ...page, dockedKeyboardFrame: keyboard });
  const result = geometryUnderSystemSheet(typing, snapshot(covered), true);
  expect(result).toMatchObject({
    safeAreaInsets: page.safeAreaInsets,
    reservedRegions: page.reservedRegions,
  });
  expect(result?.dockedKeyboardFrame).toBeUndefined();
  const same = snapshot({ ...covered, dockedKeyboardFrame: keyboard });
  expect(geometryUnderSystemSheet(typing, same, true)).toBe(typing);
});

test('a first reading under a sheet still places the page', () => {
  expect(
    geometryUnderSystemSheet(null, snapshot(covered), true),
  ).toBeUndefined();
});

function Readout() {
  const top = useNavigationGeometry()?.reservedRegions[2]?.frame.height;
  const { attachedWindowID } = useNavigationWindowObservation();
  return (
    <Text testID="readout">{`${top}/${attachedWindowID ?? 'detached'}`}</Text>
  );
}

test('a full-screen sheet that detaches the page restores it unchanged, and only in its own window', async () => {
  await render(
    <NavigationGeometryProvider>
      <Readout />
    </NavigationGeometryProvider>,
  );
  const report = (nativeEvent: object) =>
    fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor'),
      'geometryChange',
      { nativeEvent },
    );
  const underSheet = { ...covered, systemSheetPresented: true };
  const shows = (text: string) =>
    expect(screen.getByTestId('readout')).toHaveTextContent(text);
  await report(page);
  await report(underSheet);
  shows(`124/${windowID}`);
  await report({ windowDetached: windowID });
  shows('124/detached');
  await report(underSheet);
  shows(`124/${windowID}`);
  await report(covered);
  shows(`60/${windowID}`);
  const other = '988f7077-0a48-41cf-96ea-eeec79d7cf18';
  await report({ ...underSheet, ...page, windowObservationID: other });
  shows(`124/${other}`);
});
