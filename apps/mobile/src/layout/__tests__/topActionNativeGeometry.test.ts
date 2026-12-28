import { PixelRatio } from 'react-native';
import {
  topActionCapacity,
  topActionClearance,
  topActionGap,
  topActionGutter,
  topActionLine,
  topActionTarget,
  topActionTitleRoom,
} from '../floatingTopActionGeometry';
import { appFontSizes, appLineHeights } from '../appTypography';
import { pageHeadingStyles } from '../pageHeadingPresentation';

// Jest's host-only file access; the app's TS target has no Node types.
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const read = (path: string) =>
  readFileSync(`${__dirname}/../../../${path}`, 'utf8');
const native = read('ios/Navigation/FloatingTopActionGeometry.swift');

afterEach(() => {
  jest.restoreAllMocks();
});

test('the screens that UIKit draws use the values of the shared rule', () => {
  const values = Object.fromEntries(
    [...native.matchAll(/static let (\w+): CGFloat = ([\d.]+)/g)].map(
      ([, name, value]) => [name, Number(value)],
    ),
  );
  expect(values).toEqual({
    target: topActionTarget,
    gap: topActionGap,
    trailing: topActionGutter,
    titleRoom: topActionTitleRoom,
    titleTop: pageHeadingStyles.inset.paddingTop,
    titleFontSize: appFontSizes.pageTitle,
    titleLineHeight: appLineHeights.pageTitle,
  });
});

test('the native line is the shared line at every text size that the native host lays out', () => {
  jest.spyOn(PixelRatio, 'get').mockReturnValue(3);
  const host = read('../../scripts/tests/TopActionNativeHostRegression.swift');
  const rows = [...host.matchAll(/\(\.\w+, (\d[\d.]*), (\d[\d.]*)\)/g)].map(
    ([, scale, top]) => [Number(scale), Number(top)] as const,
  );
  expect(rows.map(([scale]) => scale)).toEqual([1, 0.823, 1.353, 3.571]);
  for (const [scale, top] of rows) {
    expect(topActionLine(scale) - topActionTarget / 2).toBeCloseTo(top, 2);
    expect(topActionClearance(scale)).toBeCloseTo(
      top + topActionTarget + topActionGap,
      2,
    );
  }
  // Close, Previous and Next are the most that a native screen shows.
  expect(topActionCapacity(320, 0)).toBeGreaterThanOrEqual(3);
});
