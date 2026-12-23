import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { measuredModalActionLayout } from '../measuredModalActionLayout';

const host = { x: 16, y: 47, width: 358, height: 763 };
const body = { ...host, height: 719 };
const clearance = { width: body.width, height: body.height, emptyTop: 120 };
const geometry = createNavigationGeometrySnapshot({
  windowBounds: { x: 0, y: 0, width: 390, height: 844 },
  safeAreaInsets: { top: 47, left: 0, right: 0, bottom: 34 },
  reservedRegionsSupported: true,
  reservedRegions: [],
  navigationSide: 'bottom',
  hasHinge: false,
  dockedKeyboardFrame: { x: 275, y: 47, width: 110, height: 90 },
})!;

test('an actual intrinsic top band fits beside a partial native obstruction, not below a fictitious full-width keyboard', () => {
  const fit = measuredModalActionLayout(
    { host, body, bodyTopClearance: clearance },
    geometry,
    1,
    20,
    false,
  )!;
  expect(fit.top).toMatchObject({ start: 207, top: 0, width: 44, pageSize: 1 });
});

test.each([
  { ...clearance, width: 357 - 2 },
  { ...clearance, height: 763 },
  { ...clearance, emptyTop: 720 },
  { ...clearance, emptyTop: 43 },
])(
  'an unverified intrinsic band cannot authorize a top action: %j',
  bodyTopClearance => {
    const fit = measuredModalActionLayout(
      { host, body, bodyTopClearance },
      geometry,
      1,
      20,
      false,
    )!;
    expect(fit.top).toBeUndefined();
    expect(fit.bottom).toMatchObject({ width: 44, pageSize: 1 });
  },
);

test('the real bottom-connected keyboard still contracts the measured direct dock', () => {
  const bottomKeyboard = createNavigationGeometrySnapshot({
    ...geometry,
    dockedKeyboardFrame: { x: 0, y: 650, width: 390, height: 194 },
  })!;
  const fit = measuredModalActionLayout(
    { host, body },
    bottomKeyboard,
    1,
    20,
    false,
  )!;
  expect(fit.top).toBeUndefined();
  expect(fit.bottom).toMatchObject({ top: 559, bottom: 160, width: 44 });
});
