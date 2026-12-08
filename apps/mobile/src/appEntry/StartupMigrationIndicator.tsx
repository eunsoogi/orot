import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

/** A moving segment reports activity, never elapsed time or guessed completion. */
export function StartupMigrationIndicator() {
  const phase = useRef(new Animated.Value(0)).current;
  const [trackWidth, setTrackWidth] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    let current = true;
    let notified = false;
    const listener = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      value => {
        notified = true;
        if (current) setReduceMotion(value);
      },
    );
    AccessibilityInfo.isReduceMotionEnabled().then(
      value => {
        if (current && !notified) setReduceMotion(value);
      },
      () => {},
    );
    return () => {
      current = false;
      listener.remove();
    };
  }, []);
  useEffect(() => {
    if (reduceMotion || trackWidth <= 0) return;
    phase.setValue(0);
    const movement = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: 950,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    movement.start();
    return () => movement.stop();
  }, [phase, reduceMotion, trackWidth]);
  const label = t('app.startup.migratingDatabase');
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      testID="startup-migration-progress"
      style={styles.group}
    >
      <AppText style={styles.label}>{label}</AppText>
      <View
        onLayout={event => setTrackWidth(event.nativeEvent.layout.width)}
        style={styles.track}
      >
        <Animated.View
          style={[
            styles.segment,
            reduceMotion || trackWidth <= 0
              ? styles.stationary
              : {
                  transform: [
                    {
                      translateX: phase.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-trackWidth * 0.36, trackWidth],
                      }),
                    },
                  ],
                },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    width: '100%',
    maxWidth: 320,
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  label: { textAlign: 'center' },
  track: {
    width: '100%',
    height: 6,
    overflow: 'hidden',
    borderRadius: appRadii.full,
    backgroundColor: appColors.primarySoft,
  },
  segment: {
    height: '100%',
    width: '36%',
    borderRadius: appRadii.full,
    backgroundColor: appColors.primary,
  },
  stationary: { alignSelf: 'center' },
});
