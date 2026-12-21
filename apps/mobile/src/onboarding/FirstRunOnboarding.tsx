import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { StartupLoadingScreen } from '../appEntry/StartupLoadingScreen';
import type { AssistantAppearance } from '../assistantAppearance/appearance';
import { AppearanceEditor } from '../assistantAppearance/AppearanceEditor';
import { appColors } from '../layout/appColors';
import {
  NO_HINGE_EDGES,
  SafeAreaHingeEdgesContext,
} from '../layout/safeAreaHingeEdges';
import { NavigationGeometryProvider } from '../navigation/NavigationGeometryProvider';
import {
  NavigationMotionContext,
  useNavigationReduceMotion,
} from '../navigation/NavigationMotionContext';
import {
  fallbackOnboardingPlan,
  planExistingUserOnboarding,
  planNewUserOnboarding,
  type FirstRunOnboardingPlan,
} from './firstRunOnboardingPlan';
import {
  recordSyncOnboardingPort,
  type RecordSyncOnboardingPort,
} from './recordSyncOnboardingPort';
import { RecordSyncOnboardingScreen } from './RecordSyncOnboardingScreen';
import { useOnboardingPane } from './useOnboardingColumn';
import { WelcomeOnboardingScreen } from './WelcomeOnboardingScreen';

/**
 * Runs Welcome, Assistant and Record Sync after storage has opened and the
 * startup recovery screens have had their turn. The caller mounts this only
 * when the assistant appearance read succeeded, as a saved choice or as none:
 * a failed read shows the recovery screen instead, so a read error is never
 * taken for a new install.
 *
 * The steps render at the root, not as a presented modal, because the Health
 * access sheet needs no other view controller to be presented. While a step is
 * shown, the app behind it (mounted only once an appearance exists) cannot be
 * touched or reached by VoiceOver.
 *
 * `needsAppearance` is read once on mount: saving the appearance completes the
 * first two steps, and this component then continues to Record Sync itself.
 */
export function FirstRunOnboarding({
  needsAppearance,
  onAppearanceSaved,
  port = recordSyncOnboardingPort,
  children,
}: {
  readonly needsAppearance: boolean;
  readonly onAppearanceSaved: (value: AssistantAppearance) => void;
  readonly port?: RecordSyncOnboardingPort;
  readonly children: ReactNode;
}) {
  const [plan, setPlan] = useState<FirstRunOnboardingPlan | null>(null);
  const [index, setIndex] = useState(0);
  const [newUser] = useState(needsAppearance);
  const reduceMotion = useNavigationReduceMotion();
  useEffect(() => {
    let current = true;
    (newUser ? planNewUserOnboarding : planExistingUserOnboarding)(port)
      // A planning failure must neither keep the person out nor show nothing.
      .catch(() => fallbackOnboardingPlan(newUser))
      .then(value => {
        if (current) setPlan(value);
      });
    return () => {
      current = false;
    };
  }, [newUser, port]);

  const steps = plan?.steps ?? [];
  const stepName = steps[index];
  const advance = () => setIndex(value => value + 1);
  // An existing user keeps the app mounted while the check runs, so a
  // completed launch shows no extra loading screen.
  const covering = plan === null ? newUser : stepName !== undefined;
  let overlay: ReactNode = null;
  if (plan === null) overlay = newUser ? <StartupLoadingScreen /> : null;
  else if (stepName === 'welcome')
    overlay = (
      <WelcomeOnboardingScreen
        step={index + 1}
        totalSteps={steps.length}
        onStart={advance}
      />
    );
  else if (stepName === 'assistant')
    overlay = (
      <AppearanceEditor
        presentation="screen"
        continues={steps[index + 1] === 'recordSync'}
        step={index + 1}
        totalSteps={steps.length}
        onSave={value => {
          onAppearanceSaved(value);
          advance();
        }}
      />
    );
  else if (stepName === 'recordSync')
    overlay = (
      <RecordSyncOnboardingScreen
        port={port}
        features={port.supportedFeatures()}
        initialSelection={plan.initialSelection}
        variant={plan.recordSyncVariant ?? 'healthOnly'}
        step={index + 1}
        totalSteps={steps.length}
        onDone={advance}
      />
    );

  return (
    <View style={styles.root}>
      <View
        style={styles.root}
        pointerEvents={covering ? 'none' : 'auto'}
        accessibilityElementsHidden={covering}
        importantForAccessibility={covering ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      {overlay ? (
        <View style={styles.overlay} testID="first-run-onboarding">
          {/* The overlay sits outside the shell, so it reads its own posture and Reduce Motion. */}
          <NavigationMotionContext.Provider value={reduceMotion}>
            <NavigationGeometryProvider>
              <OnboardingPane>{overlay}</OnboardingPane>
            </NavigationGeometryProvider>
          </NavigationMotionContext.Provider>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Every step scrolls inside one pane, so no row crosses a horizontal hinge,
 * and takes no device inset at the hinge edge. The tree keeps one shape in
 * every posture, so a step's input and scroll position survive a fold.
 */
function OnboardingPane({ children }: { readonly children: ReactNode }) {
  const pane = useOnboardingPane();
  return (
    <View style={pane?.style ?? styles.root} testID="first-run-onboarding-pane">
      <SafeAreaHingeEdgesContext.Provider
        value={pane?.hingeEdges ?? NO_HINGE_EDGES}
      >
        {children}
      </SafeAreaHingeEdgesContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: appColors.background,
  },
});
