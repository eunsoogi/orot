import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { DietRepositoryContext } from '../diet/dietSession';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { NavigationLeaveStateRegistrationProvider } from '../navigation/useNavigationLeaveStateRegistration';
import { NavigationPrimaryActionContext } from '../navigation/useNavigationPrimaryAction';
import type { NavigationRouteActions } from '../navigation/navigationRouteContracts';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { RetainedRootTabPresentation } from './RetainedRootTabPresentation';
import type { AppNavigationRoute } from './appNavigationRoute';

type Actions = NavigationRouteActions<AppNavigationRoute>;

export function RetainedDietRoot({
  visible,
  isCurrent,
  captureTab,
  registerLeaveState,
  children,
}: {
  readonly visible: boolean;
  readonly isCurrent: () => boolean;
  readonly captureTab?: () => () => boolean;
  readonly registerLeaveState: Actions['registerLeaveState'];
  readonly children: ReactNode;
}) {
  const primary = useContext(NavigationPrimaryActionContext);
  const repositoryFactory = useContext(DietRepositoryContext);
  const [opened, setOpened] = useState(visible);
  const [protectedLoss, setProtectedLoss] = useState(false);
  const [scene, setScene] = useState({ revision: 0, ready: true });
  const sceneNow = useRef(scene);
  const [admission, setAdmission] = useState<{
    factory: typeof repositoryFactory;
    epoch: number;
    mode: 'protected' | 'visibleOnly';
  }>();
  const nextEpoch = useRef(0);
  const admittedEpoch = useRef<number | undefined>(undefined);
  const liveAuthority = useRef(isCurrent);
  liveAuthority.current = isCurrent;
  const observer = useRef<(() => void) | undefined>(undefined);
  const previouslyCurrent = useRef(false);
  const retained = useRef<ReactNode>(null);
  useLayoutEffect(() => {
    if (!visible) return;
    retained.current = children;
    setOpened(true);
  }, [children, visible]);
  useLayoutEffect(() => {
    // Transition settlement can make this same selected tab current without
    // changing its selected prop. Do not re-probe on every content render.
    const current = visible && liveAuthority.current();
    if (current && !previouslyCurrent.current) observer.current?.();
    previouslyCurrent.current = current;
  });

  useLayoutEffect(() => {
    if (!opened) return;
    const witness = createNativeProtectedDataWitness();
    let ended = false;
    let generation = 0;
    let proving = false;
    const updateScene = (ready: boolean, retireActions = false) => {
      const value = sceneNow.current;
      if (value.ready === ready && !retireActions) return;
      sceneNow.current = {
        ready,
        revision: value.revision + Number(retireActions),
      };
      setScene(sceneNow.current);
    };
    let admittedMode: 'protected' | 'visibleOnly' | undefined;
    const retire = () => {
      generation += 1;
      proving = false;
      admittedMode = undefined;
      admittedEpoch.current = undefined;
      setAdmission(undefined);
    };
    const prove = () => {
      if (
        ended ||
        (admittedEpoch.current && sceneNow.current.ready) ||
        proving ||
        !liveAuthority.current()
      )
        return;
      const ticket = generation;
      const admit = (mode: 'protected' | 'visibleOnly') => {
        if (ended || generation !== ticket || !liveAuthority.current()) return;
        const epoch = ++nextEpoch.current;
        admittedEpoch.current = epoch;
        admittedMode = mode;
        setAdmission({ factory: repositoryFactory, epoch, mode });
      };
      if (!witness) {
        if (!admittedEpoch.current) admit('visibleOnly');
        updateScene(true);
        return;
      }
      if (!witness.isForeground()) return;
      proving = true;
      witness.confirmAvailable().then(available => {
        if (generation !== ticket || ended) return;
        proving = false;
        if (!witness.isForeground() || !liveAuthority.current()) return;
        if (available) {
          setProtectedLoss(false);
          if (admittedMode !== 'protected') admit('protected');
          updateScene(true);
        } else {
          // A present bridge that cannot prove availability is not equivalent
          // to an unsupported platform. Explicit retry starts a fresh proof.
          setProtectedLoss(true);
          retire();
        }
      });
    };

    observer.current = prove;
    const protection = witness?.subscribeToLoss(
      () => {
        setProtectedLoss(true);
        retire();
      },
      false,
      () => {
        if (admittedMode === 'visibleOnly') retire();
        prove();
      },
    );
    const appState = subscribeToAppStateChanges(phase => {
      if (phase === 'active') prove();
      else if (phase === 'background' || phase === 'extension') {
        generation += 1;
        proving = false;
        // The OS may briefly cover the same data owner. Keep its mounted
        // state, but retire old actions and reprove before new work on return.
        updateScene(false, true);
      }
    });
    const clear = subscribeLocalDataClear(() => {
      retire();
      prove();
    });
    prove();
    return () => {
      ended = true;
      if (observer.current === prove) observer.current = undefined;
      admittedEpoch.current = undefined;
      protection?.();
      appState.remove();
      clear();
    };
  }, [opened, repositoryFactory]);

  useLayoutEffect(() => {
    // Without a protection witness this is the original visible-only mount.
    // Retire its action token when it leaves so a retained callback cannot
    // become valid again after a fresh visible-only mount.
    if (visible || admission?.mode !== 'visibleOnly') return;
    admittedEpoch.current = undefined;
    setAdmission(undefined);
  }, [admission, visible]);

  if (protectedLoss && visible && !admission)
    return (
      <NavigationRouteScrollView>
        <AppText accessibilityRole="alert">{t('diet.loadFailed')}</AppText>
        <AppButton
          title={t('diet.retry')}
          onPress={() => observer.current?.()}
          variant="secondary"
        />
      </NavigationRouteScrollView>
    );
  if (
    !admission ||
    admission.factory !== repositoryFactory ||
    (!visible && admission.mode !== 'protected')
  )
    return null;
  const epoch = admission.epoch;
  const exactTab = captureTab?.();
  const canAct = () =>
    admittedEpoch.current === epoch &&
    sceneNow.current.ready &&
    sceneNow.current.revision === scene.revision &&
    exactTab?.() !== false &&
    isCurrent();
  return (
    <RetainedRootTabPresentation
      visible={visible}
      presentationActive={scene.ready}
      isActionCurrent={canAct}
    >
      <NavigationLeaveStateRegistrationProvider
        registerLeaveState={
          visible && scene.ready ? registerLeaveState : () => () => {}
        }
      >
        <NavigationPrimaryActionContext.Provider
          value={visible && scene.ready ? primary : null}
        >
          <NavigationRouteScrollView key={epoch}>
            {visible ? children : retained.current}
          </NavigationRouteScrollView>
        </NavigationPrimaryActionContext.Provider>
      </NavigationLeaveStateRegistrationProvider>
    </RetainedRootTabPresentation>
  );
}
