/** @jest-environment ./test-support/nativeTypeScriptEnvironment.cjs */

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
type Files = {
  readonly source: Readonly<Record<string, string>>;
  readonly swift: Readonly<Record<string, string>>;
};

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

const screen = 'newFeature/NewScreen.tsx';
const pressable = `import { Pressable } from 'react-native';
export const NewScreen = () => <Pressable onPress={close} style={styles.close} />;`;
const inAllowed = (path: string, button: string) => ({
  [path]: shipped.source[path]! + `\nexport const Extra = () => ${button};`,
});
const defects: Record<string, Partial<Files>> = {
  'a plain pressable placed at the top': {
    source: {
      [screen]: `${pressable}
const styles = StyleSheet.create({ close: { position: 'absolute', top: 60, right: 20 } });`,
    },
  },
  'a pressable with its place in a style module': {
    source: {
      [screen]: pressable,
      'newFeature/newScreenStyles.ts': `export const styles = StyleSheet.create({ close: { position: 'absolute', top: 60 } });`,
      'newFeature/NewScreenParts.tsx': `import { styles } from './newScreenStyles';\n${pressable}`,
    },
  },
  'a header of a native view': {
    source: {
      [screen]: `import { requireNativeComponent } from 'react-native';
const Header = requireNativeComponent('NewHeaderView');
export const NewScreen = () => <Header />;`,
    },
  },
  'a shared button loaded with require': {
    source: {
      [screen]: `const { GlassIconButton } = require('../layout/GlassIconButton');
export const NewScreen = () => <GlassIconButton symbolName="plus" />;`,
    },
  },
  'a shared button that is imported': {
    source: {
      [screen]: `import { GlassIconButton } from '../layout/GlassIconButton';
export const NewScreen = () => <GlassIconButton symbolName="plus" />;`,
    },
  },
  'a glass button added in a file of the allowed list': {
    source: inAllowed(
      'recording/RecordingLibraryHeading.tsx',
      '<GlassIconButton onPress={add} symbolName="plus" />',
    ),
  },
  'a glass button added to the measured rail fallback': {
    source: inAllowed(
      'navigation/NavigationGlassFallbackSurface.tsx',
      '<GlassIconButton onPress={add} symbolName="plus" />',
    ),
  },
  'a plain button added in a file of the allowed list': {
    source: inAllowed(
      'voiceSettings/LiveVoiceCatalogSelect.tsx',
      "<Pressable onPress={add} style={{ position: 'absolute', top: 60 }} />",
    ),
  },
  'a top button added beside the passive route drag decoration': {
    source: inAllowed(
      'navigation/NavigationRouteScrollView.tsx',
      "<Pressable onPress={add} style={{ position: 'absolute', top: 60 }} />",
    ),
  },
  'a top button added beside the passive lifted widget background': {
    source: inAllowed(
      'routes/overview/OverviewMetricTiles.tsx',
      "<Pressable onPress={add} style={{ position: 'absolute', top: 60 }} />",
    ),
  },
  'a top button added beside a chart selection target': {
    source: inAllowed(
      'ui/charts/ChartRangeRenderer.tsx',
      "<Pressable onPress={add} style={{ position: 'absolute', top: 60 }} />",
    ),
  },
  'a bar button added beside the native chart host': {
    swift: {
      'OrotMobile/AppHealthPlotView.swift':
        shipped.swift['OrotMobile/AppHealthPlotView.swift']! +
        '\nfunc forbiddenTopAction() -> UIBarButtonItem { UIBarButtonItem(systemItem: .close) }',
    },
  },
  'a second native component added beside the startup observation marker': {
    source: inAllowed(
      'appEntry/OrotColdOverviewMountNativeComponent.ts',
      "codegenNativeComponent<NativeProps>('ForbiddenTopAction')",
    ),
  },
  'a pinned header on a screen that is not the Schedule': {
    source: {
      [screen]: `export const NewScreen = () => <View style={styles.header}><Title /></View>;
const styles = StyleSheet.create({ header: { position: 'absolute', top: 0, left: 0, right: 0 } });`,
    },
  },
  'a glass band on a screen that is not the Schedule': {
    source: {
      [screen]: `import { NativeGlassBackdrop } from '../layout/NativeGlassBackdrop';
export const NewScreen = () => <View><NativeGlassBackdrop rectangularMaterial /></View>;`,
    },
  },
  'the pinned header of the Schedule on another screen': {
    source: {
      [screen]: `import { SchedulePinnedMaterial } from '../calendar/SchedulePinnedMaterial';
export const NewScreen = () => <SchedulePinnedMaterial visible={month} onLayout={measure} />;`,
    },
  },
  'a native screen with its own bar button': {
    swift: {
      'OrotMobile/NewViewer.swift':
        'navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close)',
    },
  },
};

test.each(Object.keys(defects))('the check fails for %s', name => {
  const { source, swift } = defects[name]!;
  expect(
    owners({
      source: { ...shipped.source, ...source },
      swift: { ...shipped.swift, ...swift },
    }),
  ).not.toEqual(expected);
});
