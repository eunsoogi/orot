import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { MeasuredFloatingActions } from '../layout/MeasuredFloatingActions';
import type { ReactNode } from 'react';
import { createContext, useContext } from 'react';
import { StyleSheet, View } from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
import { appSpacing } from '../layout/appSpacing';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import type { navigationDirectCommitPlan } from './navigationDirectCommitPlan';
import { pageActionDescriptor } from './navigationActionDescriptor';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import { settleNavigationRequest } from './nativeNavigationActions';
import type { RegisteredHeaderActionRow } from './navigationRegisteredHeaderLane';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

export interface NavigationCompactChrome {
  readonly settings: boolean;
  readonly settingsPageKey?: string;
  readonly headerOwner?: string;
  readonly pages: readonly NavigationRouteAction[];
  readonly hasBack: boolean;
  readonly back?: NavigationRouteAction;
  readonly width: number;
  readonly renderTop: (
    pages: readonly NavigationRouteAction[],
    columns: number,
    settingsPlacement: { offset: number; top: number },
    hosted?: RegisteredHeaderActionRow,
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
  compactBackGesture: false,
  awaitingTopAperture: false,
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
  hosted,
  disabled,
  isCurrent,
}: {
  readonly actions: readonly NavigationRouteAction[];
  readonly settings?: NavigationGlassAction;
  readonly onSettings: () => void;
  readonly settingsPlacement: { offset: number; top: number };
  readonly hosted?: RegisteredHeaderActionRow;
  readonly columns: number;
  readonly disabled: boolean;
  readonly isCurrent: () => boolean;
}) {
  const observation = useNavigationWindowObservation();
  const { epoch, isCurrent: windowCurrent } = useContext(
    NavigationWindowActionAttachment,
  );
  const items = hosted
    ? actions.map(action => pageActionDescriptor(action, disabled))
    : [];
  function activate(id: string) {
    const action = actions.find(
      candidate => pageActionDescriptor(candidate, disabled).id === id,
    );
    if (action) settleNavigationRequest(Promise.resolve(action.onPress()));
  }
  return (
    <View
      pointerEvents="box-none"
      style={[
        (hosted || settings) && {
          // UIKit must be able to hit every absolute child inside its parent bounds.
          minHeight: Math.max(
            hosted ? hosted.top + target : 0,
            settings
              ? Math.max(target + 2 * gap, settingsPlacement.top + target)
              : 0,
          ),
        },
      ]}
      testID={items.length ? 'navigation-top-chrome' : undefined}
    >
      {hosted && (
        <MeasuredFloatingActions
          actions={items}
          pageSize={hosted.pageSize}
          position={{
            start: hosted.start,
            top: hosted.top,
            width: hosted.width,
          }}
          activate={activate}
          isCurrent={() =>
            isCurrent() &&
            windowCurrent(epoch) &&
            !observation.presentationDetached &&
            observation.isReadingCurrent(observation.geometry) &&
            (hosted.isCurrent?.() ?? true)
          }
          testID="navigation-hosted-route-actions"
        />
      )}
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
  floating: { position: 'absolute', width: target, height: target },
});
