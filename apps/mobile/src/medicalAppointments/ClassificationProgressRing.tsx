import { useContext, useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appFontSizes } from '../layout/appTypography';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import { useClassificationProgressMotion } from './useClassificationProgressMotion';

export const classificationProgressLabel = (saving: boolean | 'checking') =>
  t(
    saving === 'checking'
      ? 'medicalAppointments.checkingPriorResults'
      : saving
        ? 'medicalAppointments.savingResults'
        : 'medicalAppointments.progress',
  );

export interface ClassificationProgressRingProps {
  readonly classified: number;
  readonly total: number;
  readonly saving?: boolean | 'checking';
  readonly size: number;
  /** Spoken name of the progress bar; the calendar classification copy by default. */
  readonly accessibilityLabel?: string;
  /**
   * `determinate` fills the arc with finished work. `indeterminate` shows a quarter arc
   * and `'…'` for work without honest intermediate steps, such as one AI request.
   */
  readonly mode?: 'determinate' | 'indeterminate';
  /** `warning` draws the arc in the amber warning color, for example after a partial failure. */
  readonly tone?: 'active' | 'warning';
  /** Rotates the indeterminate arc unless Reduce Motion is on. */
  readonly animateIndeterminate?: boolean;
  /** Adds an exclamation symbol above the number in the warning tone on larger rings. */
  readonly showStatusSymbol?: boolean;
  readonly testIDPrefix?: string;
}

const radius = 44;
const circumference = 2 * Math.PI * radius;

/**
 * The shared circular progress ring (calendar classification, meal menu analysis and
 * onboarding sync). Only the drawn arc eases; accessibility always exposes the counted
 * value. Every optional prop defaults to the classification look, testIDs and copy.
 */
export function ClassificationProgressRing({
  classified,
  total,
  saving = false,
  size,
  accessibilityLabel,
  mode = 'determinate',
  tone = 'active',
  animateIndeterminate = true,
  showStatusSymbol = false,
  testIDPrefix = 'classification-progress',
}: ClassificationProgressRingProps) {
  const percent =
    total > 0 ? Math.floor((100 * Math.min(classified, total)) / total) : 0;
  const shown = useClassificationProgressMotion(percent);
  const indeterminate = mode === 'indeterminate';
  const checking = saving === 'checking' || indeterminate;
  const reduced = useContext(NavigationMotionContext);
  const spinning = indeterminate && animateIndeterminate && !reduced;
  const turn = useSpin(spinning);
  const arcColor =
    tone === 'warning' ? appColors.warning : appColors.primaryText;
  const symbol = showStatusSymbol && tone === 'warning' && size >= 88;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={
        accessibilityLabel ?? classificationProgressLabel(saving)
      }
      accessibilityValue={
        checking ? undefined : { min: 0, max: 100, now: percent }
      }
      style={{ width: size, height: size }}
    >
      <Animated.View
        style={[
          styles.fill,
          spinning
            ? {
                transform: [
                  {
                    rotate: turn.interpolate({
                      inputRange: [0, 1],
                      outputRange: ['0deg', '360deg'],
                    }),
                  },
                ],
              }
            : null,
        ]}
      >
        <Svg
          width="100%"
          height="100%"
          viewBox="0 0 100 100"
          accessible={false}
        >
          <Circle
            cx={50}
            cy={50}
            r={radius}
            stroke={appColors.border}
            strokeWidth={7}
            fill="none"
          />
          <Circle
            cx={50}
            cy={50}
            r={radius}
            stroke={arcColor}
            strokeWidth={7}
            fill="none"
            strokeDasharray={[circumference, circumference]}
            strokeLinecap={indeterminate ? 'round' : undefined}
            testID={`${testIDPrefix}-arc`}
            strokeDashoffset={
              indeterminate
                ? circumference * 0.75
                : circumference * (1 - shown / 100)
            }
            rotation={-90}
            origin="50, 50"
          />
        </Svg>
      </Animated.View>
      <View pointerEvents="none" style={styles.number}>
        {symbol ? (
          <View testID={`${testIDPrefix}-status-symbol`}>
            <AppSymbol
              name="exclamationmark.circle.fill"
              size={Math.min(22, Math.round(size * 0.16))}
              color={appColors.warning}
            />
          </View>
        ) : null}
        {/* The decorative numeral follows circle size; the progressbar exposes the complete spoken value/status. */}
        <AppText
          testID={`${testIDPrefix}-number`}
          // eslint-disable-next-line orot-design/no-dynamic-type-clamping -- Decorative numeral sized from the ring; the progressbar exposes the complete spoken value.
          allowFontScaling={false}
          style={[styles.percent, { fontSize: Math.min(32, size * 0.22) }]}
        >
          {checking ? '…' : shown}
          {checking ? null : '%'}
        </AppText>
      </View>
    </View>
  );
}

/** One turn per 1.2 seconds while `active`; stopped and reset otherwise. */
function useSpin(active: boolean) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) {
      turn.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 1200,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      turn.setValue(0);
    };
  }, [active, turn]);
  return turn;
}

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
  number: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  percent: { fontSize: appFontSizes.screenTitle, fontWeight: '700' },
});
