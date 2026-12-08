import { useRef } from 'react';
import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { BrandMark } from '../layout/BrandMark';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import { OnboardingStepIndicator } from './OnboardingStepIndicator';
import { onboardingStyles as styles } from './onboardingStyles';
import { useOnboardingColumn } from './useOnboardingColumn';
import { useOnboardingHeaderFocus } from './useOnboardingHeaderFocus';

/**
 * First step for a new install. It asks for no permission and writes nothing:
 * Start only moves to the assistant step, and an app closed here opens
 * Welcome again. There is no Skip or Back.
 */
export function WelcomeOnboardingScreen({
  step,
  totalSteps,
  onStart,
}: {
  readonly step: number;
  readonly totalSteps: number;
  readonly onStart: () => void;
}) {
  const title = useOnboardingHeaderFocus();
  const started = useRef(false);
  const column = useOnboardingColumn();
  return (
    <SafeAreaLayout
      scrollable
      outerScrollIndicator
      scrollTestID="onboarding-welcome-scroll"
      scrollContentStyle={[styles.content, column]}
    >
      <OnboardingStepIndicator current={step} total={totalSteps} />
      <View style={styles.mark}>
        <BrandMark size={80} />
      </View>
      <AppText
        ref={title}
        accessibilityRole="header"
        style={[styles.title, totalSteps >= 2 && styles.titleAfterSteps]}
      >
        {t('onboarding.welcome.title')}
      </AppText>
      <AppText style={styles.body}>{t('onboarding.welcome.body')}</AppText>
      <AppText style={styles.note}>
        {t('onboarding.welcome.disclaimer')}
      </AppText>
      <AppButton
        testID="onboarding-welcome-start"
        title={t('onboarding.welcome.start')}
        onPress={() => {
          // A second tap during the transition must not skip a step.
          if (started.current) return;
          started.current = true;
          onStart();
        }}
      />
    </SafeAreaLayout>
  );
}
