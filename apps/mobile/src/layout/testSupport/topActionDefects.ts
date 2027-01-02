export type Files = {
  readonly source: Readonly<Record<string, string>>;
  readonly swift: Readonly<Record<string, string>>;
};

export function topActionDefects(
  shipped: Files,
): Record<string, Partial<Files>> {
  const screen = 'newFeature/NewScreen.tsx';
  const pressable = `import { Pressable } from 'react-native';
export const NewScreen = () => <Pressable onPress={close} style={styles.close} />;`;
  const inAllowed = (path: string, button: string) => ({
    [path]: shipped.source[path]! + `\nexport const Extra = () => ${button};`,
  });
  return {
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
}
