import { useCallback, useEffect, useRef, useState } from 'react';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { useDietMenuAnalysis } from '../diet/dietMenuAnalysisPorts';
import { useDietSession } from '../diet/dietSession';
import type { SupportedPhotoInput } from '../diet/mealMenuRecognitionGate';
import { SettingsMemoryControl } from './SettingsMemoryControl';

type AutoAnalysisState =
  | { readonly status: 'checking' }
  /** `unsupported`: the model cannot see photos. `unavailable`: the route is not usable now. */
  | { readonly status: 'unsupported' | 'unavailable'; readonly on: boolean }
  | {
      readonly status: 'supported';
      readonly on: boolean;
      readonly input: SupportedPhotoInput;
      readonly consented: boolean;
    };

/**
 * "식사를 등록할 때 메뉴 자동 분석" (DESIGN_SPEC 7, SPEC 6.2). Turning it on without a receipt
 * for the selected account and model opens the consent step first; skipping there keeps it
 * off. Turning it off never asks. Revoking the receipt below reads as off here.
 */
export function SettingsDietMenuAutoAnalysisSection({
  refreshKey,
  onOpenConsent,
}: {
  /** Changes when the consent list below may have revoked a receipt. */
  readonly refreshKey?: unknown;
  /** Opens the analysis screen at its consent step; absent where navigation is not owned. */
  readonly onOpenConsent?: () => void;
}) {
  const ports = useDietMenuAnalysis();
  const [{ analysis }, session] = useDietSession();
  const [state, setState] = useState<AutoAnalysisState>({
    status: 'checking',
  });
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [checks, setChecks] = useState(0);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  useEffect(() => {
    let current = true;
    setState({ status: 'checking' });
    Promise.all([ports.automatic(), ports.check('manual')])
      .then(([on, gate]) => {
        if (!current) return;
        setState(
          'input' in gate
            ? {
                status: 'supported',
                on,
                input: gate.input,
                consented: gate.status === 'ready',
              }
            : {
                status:
                  gate.status === 'unavailable' ? 'unavailable' : 'unsupported',
                on,
              },
        );
      })
      .catch(() => current && setState({ status: 'unsupported', on: false }));
    return () => {
      current = false;
    };
  }, [analysis, checks, ports, refreshKey]);
  useEffect(
    () => ports.subscribeModel(() => setChecks(count => count + 1)),
    [ports],
  );

  const change = useCallback(
    async (next: boolean) => {
      if (changing || state.status === 'checking') return;
      setChanging(true);
      setError(null);
      try {
        if (!next) await ports.decline();
        else if (state.status !== 'supported') return;
        else if (state.consented) {
          if (!(await ports.agree(state.input)) && mounted.current)
            setError(t('settings.dietMenuAuto.onFailed'));
        } else if (onOpenConsent) {
          session.update({
            analysis: {
              mealIds: [],
              trigger: 'registration',
              next: 'settings',
              gate: { status: 'consent_required', input: state.input },
            },
          });
          onOpenConsent();
          return;
        }
      } catch {
        if (mounted.current)
          setError(
            next
              ? t('settings.dietMenuAuto.onFailed')
              : t('settings.dietMenuAuto.offFailed'),
          );
      } finally {
        if (mounted.current) {
          setChanging(false);
          setChecks(count => count + 1);
        }
      }
    },
    [changing, onOpenConsent, ports, session, state],
  );

  const on = state.status === 'supported' && state.consented && state.on;
  // An on-device route keeps photos on this iPhone, so its copy never reads as a send.
  const onDevice =
    state.status === 'supported' && state.input.destination === 'on-device';
  const pending = state.status !== 'checking' && state.on && !on;
  const status =
    state.status === 'checking'
      ? t('settings.dietMenuAuto.checking')
      : state.status === 'unsupported'
        ? t('settings.dietMenuAuto.unsupported')
        : state.status === 'unavailable'
          ? t('settings.dietMenuAuto.unavailable')
          : pending
            ? t(
                onDevice
                  ? 'settings.dietMenuAuto.pendingOnDevice'
                  : 'settings.dietMenuAuto.pending',
              )
            : on
              ? t('settings.dietMenuAuto.on', {
                  provider: state.input.providerName,
                  model: state.input.modelName,
                })
              : t(
                  onDevice
                    ? 'settings.dietMenuAuto.offOnDevice'
                    : 'settings.dietMenuAuto.off',
                );
  // Off can always be chosen; on needs a model that accepts photos.
  const disabled =
    changing ||
    state.status === 'checking' ||
    ((state.status === 'unsupported' || state.status === 'unavailable') && !on);

  return (
    <>
      <SettingsMemoryControl
        title={t('settings.dietMenuAuto.title')}
        description={[
          t(
            onDevice
              ? 'settings.dietMenuAuto.infoOnDevice'
              : 'settings.dietMenuAuto.info',
          ),
        ]}
        testID="settings-diet-menu-auto"
        value={state.status === 'checking' ? undefined : on}
        disabled={disabled}
        error={Boolean(error)}
        status={error ?? status ?? undefined}
        onValueChange={next => {
          change(next).catch(() => undefined);
        }}
      />
      {pending ? (
        <AppButton
          title={t('settings.dietMenuAuto.disable')}
          testID="settings-diet-menu-disable"
          disabled={changing}
          variant="secondary"
          onPress={() => {
            change(false).catch(() => undefined);
          }}
        />
      ) : null}
    </>
  );
}
