/** @jest-environment ./test-support/nativeTypeScriptEnvironment.js */

import {
  glassAreas,
  nativeButtons,
  nativeViews,
  otherGlassButtons,
  otherOverlays,
  otherPinned,
  pinnedHeaderException,
} from '../testSupport/reviewedTopActionFiles';
import {
  buttonsOverContent,
  scanTopActionFiles,
  type TopActionScan,
} from '../testSupport/topActionScan';

import { topActionDefects, type Files } from '../testSupport/topActionDefects';

// Jest's host-only file access; the app's TS target has no Node types.
declare const __dirname: string;
const { readdirSync, readFileSync } = require('node:fs') as {
  readdirSync(path: string, options: { recursive: true }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join } = require('node:path') as { join(...parts: string[]): string };

/**
 * #4515: Settings and every button at the top of a screen, a modal or a viewer
 * come from one row, on one line, over the content. A screen registers its
 * buttons with `useNavigationRouteActions`; a modal passes them to
 * `FloatingTopActionHost`. Neither draws or places them. A screen that UIKit draws
 * takes them from `FloatingTopActionGeometry`.
 *
 * This reads syntax. It cannot see a button in the normal flow of a header that is
 * neither glass nor over the content; the frames of the screens are tested for that.
 */

const load = (root: string, wanted: (path: string) => boolean) =>
  Object.fromEntries(
    readdirSync(root, { recursive: true })
      .filter(wanted)
      .map(path => [path, readFileSync(join(root, path), 'utf8')]),
  );
const app = join(__dirname, '..', '..');
const ios = join(app, '..', 'ios');
const shipped: Files = {
  source: load(
    app,
    path =>
      /\.tsx?$/.test(path) &&
      !/(^|\/)(__tests__|testSupport)\/|\.test\.tsx?$/.test(path),
  ),
  swift: load(ios, path => /^(OrotMobile|Navigation)\/.*\.swift$/.test(path)),
};

const loaders = (files: readonly TopActionScan[], module: string) =>
  files
    .filter(({ loads }) => loads.includes(module))
    .map(({ path }) => path)
    .sort();
const bars =
  /\b(UIBarButtonItem|UINavigationController|UINavigationBar|UIToolbar|UIHostingController|GlassIconButton|NavigationGlassSurfaceView|FloatingTopActionRow)\(/g;

const scans = new Map<string, TopActionScan>();
function owners({ source, swift }: Files) {
  const files = scanTopActionFiles(source, shipped.source, scans);
  const glass = loaders(files, 'GlassIconButton');
  return {
    row: loaders(files, 'FloatingTopActionRow'),
    rail: ['NavigationActionButton', 'NavigationGlassSurface'].map(module =>
      loaders(files, module).filter(path => !path.startsWith('navigation/')),
    ),
    glass: Object.fromEntries(
      files
        .filter(({ path }) => glass.includes(path))
        .map(({ path, buttons }) => [path, buttons]),
    ),
    overlays: buttonsOverContent(files),
    pinned: Object.fromEntries(
      files
        .filter(({ pinned }) => pinned.length)
        .map(({ path, pinned }) => [path, [...pinned].sort()]),
    ),
    pinnedHeader: loaders(files, pinnedHeaderException.component),
    glassAreas: Object.fromEntries(
      Object.keys(glassAreas).map(module => [module, loaders(files, module)]),
    ),
    nativeViews: Object.fromEntries(
      files
        .filter(({ natives }) => natives.length)
        .map(({ path, natives }) => [path, natives]),
    ),
    nativeButtons: Object.fromEntries(
      Object.entries(swift)
        .map(
          ([path, text]) =>
            [path, [...text.matchAll(bars)].map(match => match[1]!)] as const,
        )
        .filter(([, made]) => made.length)
        .map(([path, made]) => [path, [...made].sort()]),
    ),
  };
}

const reviewed = <Value>(entries: Record<string, readonly [Value, string]>) =>
  Object.fromEntries(
    Object.entries(entries).map(([path, [value]]) => [path, value]),
  );
/** The glass of the side rail; its owners are the two modal surfaces that share
 * the measured side rail, and Close beside it. */
const railOwners = [
  'layout/ConfirmActionDock.tsx',
  'layout/FullScreenPhotoViewer.tsx',
  'layout/ModalGlassCloseAction.tsx',
];
const expected = {
  row: [
    'layout/FloatingTopActionHost.tsx',
    'navigation/NavigationTopChrome.tsx',
  ],
  rail: [railOwners, railOwners],
  glass: {
    'layout/FloatingTopActionRow.tsx': 1,
    ...reviewed(otherGlassButtons),
  },
  overlays: reviewed(otherOverlays),
  pinned: { ...pinnedHeaderException.styles, ...reviewed(otherPinned) },
  pinnedHeader: pinnedHeaderException.usedBy,
  glassAreas,
  nativeViews,
  nativeButtons,
};

test('only the shared rule draws buttons at the top', () => {
  expect(owners(shipped)).toEqual(expected);
});

const defects = topActionDefects(shipped);

test.each(Object.keys(defects))('the check fails for %s', name => {
  const { source, swift } = defects[name]!;
  expect(
    owners({
      source: { ...shipped.source, ...source },
      swift: { ...shipped.swift, ...swift },
    }),
  ).not.toEqual(expected);
});
