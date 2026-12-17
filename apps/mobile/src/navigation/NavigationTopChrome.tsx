import type { ReactNode } from 'react';
import { createContext } from 'react';
import { StyleSheet, View } from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
import { appSpacing } from '../layout/appSpacing';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import type { navigationDirectCommitPlan } from './navigationDirectCommitPlan';
import { pageActionDescriptor } from './navigationActionDescriptor';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import { settleNavigationRequest } from './nativeNavigationActions';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

export interface NavigationCompactChrome {
  readonly settings: boolean;
  readonly settingsPageKey?: string;
  readonly pages: readonly NavigationRouteAction[];
  readonly hasBack: boolean;
  readonly width: number;
  readonly renderTop: (
    pages: readonly NavigationRouteAction[],
    columns: number,
    settingsPlacement: { offset: number; top: number },
  ) => ReactNode;
}

export const floatingSettingsTarget = 44;
export const floatingSettingsGap = appSpacing.sm;
export const floatingSettingsTrailingGutter = pageHeadingHorizontalInset;
const target = floatingSettingsTarget;
const gap = floatingSettingsGap;
export const minimumNavigationTopControlWidth = target + 2 * gap;
export const NavigationCompactChromeContext = createContext({
  moveSettings: false,
  directCount: null as number | null,
  hideBack: false,
  commit: null as ReturnType<typeof navigationDirectCommitPlan> | null,
});

export function navigationTopChromePlan(
  width: number,
  actions: number,
  settings: boolean,
) {
  const columns = Math.max(
    1,
    Math.floor((width - 2 * gap + gap) / (target + gap)),
  );
  const rows = actions ? Math.ceil((actions + Number(settings)) / columns) : 0;
  return {
    columns,
    height: rows === 0 ? 0 : rows * target + (rows + 1) * gap,
  };
}

/** Each action is a full UIKit hit target; only the arrangement, not its role, changes. */
export function NavigationTopChrome({
  actions,
  settings,
  onSettings,
  settingsPlacement,
  columns,
  disabled,
  isCurrent,
}: {
  readonly actions: readonly NavigationRouteAction[];
  readonly settings?: NavigationGlassAction;
  readonly onSettings: () => void;
  readonly settingsPlacement: { offset: number; top: number };
  readonly columns: number;
  readonly disabled: boolean;
  readonly isCurrent: () => boolean;
}) {
  const items: ReactNode[] = actions.map(action => {
    const descriptor = pageActionDescriptor(action, disabled);
    return (
      <GlassIconButton
        key={descriptor.id}
        navigationAction={descriptor}
        accessibilityRole="button"
        accessibilityHint={descriptor.accessibilityHint}
        accessibilityLabel={descriptor.accessibilityLabel}
        accessibilityState={{
          disabled: descriptor.disabled,
          busy: descriptor.busy,
        }}
        disabled={descriptor.disabled}
        onPress={() => {
          if (isCurrent() && !descriptor.disabled && !descriptor.busy)
            settleNavigationRequest(Promise.resolve(action.onPress()));
        }}
        style={styles.control}
        symbolName={descriptor.systemImageName ?? 'ellipsis'}
        testID={descriptor.testID}
      />
    );
  });
  if (settings && items.length) {
    // Gear alone never participates in the content-height allocation.
    items.splice(
      Math.min(columns - 1, items.length),
      0,
      <View key="settings-slot" pointerEvents="none" style={styles.control} />,
    );
  }
  const rows = [];
  for (let index = 0; index < items.length; index += columns) {
    rows.push(
      <View key={index} pointerEvents="box-none" style={styles.row}>
        {items.slice(index, index + columns)}
      </View>,
    );
  }
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.stack,
        settings && {
          minHeight: Math.max(target + 2 * gap, settingsPlacement.top + target),
        },
      ]}
      testID={rows.length ? 'navigation-top-chrome' : undefined}
    >
      {rows}
      {settings ? (
        <View
          pointerEvents="box-none"
          style={[
            styles.floating,
            {
              right: floatingSettingsTrailingGutter + settingsPlacement.offset,
              top: settingsPlacement.top,
            },
          ]}
          testID="navigation-floating-settings"
        >
          <GlassIconButton
            navigationAction={{ ...settings, neutralSelection: true }}
            accessibilityRole="button"
            accessibilityLabel={settings.accessibilityLabel}
            accessibilityState={{
              disabled: settings.disabled,
              selected: settings.selected,
            }}
            disabled={settings.disabled}
            onPress={onSettings}
            style={styles.control}
            symbolName={settings.systemImageName ?? 'gearshape'}
            testID={settings.testID}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  control: { width: target, height: target },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap },
  stack: { padding: gap, gap },
  floating: { position: 'absolute', width: target, height: target },
});
