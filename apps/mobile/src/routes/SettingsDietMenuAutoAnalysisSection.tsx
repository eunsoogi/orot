import { useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { useDietMenuAnalysis } from '../diet/dietMenuAnalysisPorts';
import type { MealMenuRecognitionGate } from '../diet/mealMenuRecognitionGate';
import { SettingsMemoryControl } from './SettingsMemoryControl';

function statusText(on: boolean, gate: MealMenuRecognitionGate | null) {
  if (!on) return t('settings.dietMenuAuto.off');
  if (gate?.status === 'consent_required')
    return t('settings.dietMenuAuto.onWithoutConsent');
  return gate?.status === 'ready'
    ? t('settings.dietMenuAuto.on', {
        provider: gate.input.providerName,
        model: gate.input.modelName,
      })
    : undefined;
}

/**
 * "식사를 등록할 때 메뉴 자동 분석" (DESIGN_SPEC 7, SPEC 6.2): a plain preference. Changing
 * it asks for no consent; without one the section points to the model settings.
 */
export function SettingsDietMenuAutoAnalysisSection({
  onOpenModelSettings,
}: {
  readonly onOpenModelSettings: () => void;
}) {
  const ports = useDietMenuAnalysis();
  const focused = useIsFocused();
  // Unknown until the first readable answer; a failed read never shows as off.
  const [on, setOn] = useState<boolean>();
  const [gate, setGate] = useState<MealMenuRecognitionGate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const writes = useRef(0);

  useEffect(() => {
    if (!focused) return;
    let latest = 0;
    // What is shown stays until the new answer arrives, and after an unreadable one.
    const check = () => {
      const version = ++latest;
      const written = writes.current;
      const current = () => version === latest;
      ports.automatic().then(
        value => current() && written === writes.current && setOn(value),
        () => undefined,
      );
      ports.check('manual').then(
        value => current() && setGate(value),
        () => undefined,
      );
    };
    check();
    const stop = ports.subscribeModel(check);
    return () => {
      latest = -1;
      stop();
    };
  }, [focused, ports]);

  const change = async (next: boolean) => {
    writes.current++;
    setChanging(true);
    setError(null);
    try {
      await ports.setAutomatic(next);
      setOn(next);
    } catch {
      setError(
        t(
          next
            ? 'settings.dietMenuAuto.onFailed'
            : 'settings.dietMenuAuto.offFailed',
        ),
      );
    } finally {
      setChanging(false);
    }
  };

  return (
    <>
      <SettingsMemoryControl
        title={t('settings.dietMenuAuto.title')}
        description={[t('settings.dietMenuAuto.info')]}
        testID="settings-diet-menu-auto"
        value={on}
        disabled={changing || on === undefined}
        error={Boolean(error)}
        status={error ?? (on === undefined ? undefined : statusText(on, gate))}
        onValueChange={next => {
          change(next).catch(() => undefined);
        }}
      />
      {on && gate?.status === 'consent_required' ? (
        <AppButton
          variant="neutral"
          title={t('diet.menuFind.openModelSettings')}
          onPress={onOpenModelSettings}
          testID="settings-diet-menu-auto-open-model"
        />
      ) : null}
    </>
  );
}
