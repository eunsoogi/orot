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
  const [actionRevision, setActionRevision] = useState(0);
  const revision = useRef(0);
  const locked = useRef(false);
  const [admission, setAdmission] = useState<{
    factory: typeof repositoryFactory;
    epoch: number;
    mode: 'protected' | 'visibleOnly';
  }>();
  const nextEpoch = useRef(0);
  const clearedEpoch = useRef<number | undefined>(undefined);
  const latestFactory = useRef(repositoryFactory);
  latestFactory.current = repositoryFactory;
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
    locked.current = false;
    // Retire captured handlers synchronously. The view and its scroll owner
    // have a separate lifetime, tied only to the repository and tab.
    const pause = () => {
      generation++;
      proving = false;
      setActionRevision(++revision.current);
    };
    const retire = () => {
      generation += 1;
      proving = false;
      admittedEpoch.current = undefined;
      setAdmission(undefined);
    };
    const prove = () => {
      if (
        ended ||
        admittedEpoch.current ||
        locked.current ||
        proving ||
        !liveAuthority.current()
      )
        return;
      const ticket = generation;
      const admit = (mode: 'protected' | 'visibleOnly') => {
        if (ended || generation !== ticket || !liveAuthority.current()) return;
        const epoch = ++nextEpoch.current;
        admittedEpoch.current = epoch;
        setAdmission({ factory: repositoryFactory, epoch, mode });
      };
      if (!witness) {
        admit('visibleOnly');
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
          admit('protected');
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
        locked.current = true;
        pause();
      },
      () => {
        locked.current = false;
        prove();
      },
    );
    const appState = subscribeToAppStateChanges(phase => {
      if (phase === 'active') prove();
      else pause();
    });
    const clear = subscribeLocalDataClear(() => {
      clearedEpoch.current = admittedEpoch.current;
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
  // One stay on this tab with this repository and data. A phase change or a
  // lock does not end it, unlike the action authority of a single render.
  const presentationCurrent = () =>
    admittedEpoch.current === epoch && exactTab?.() !== false;
  const canAct = Object.assign(
    () =>
      presentationCurrent() &&
      !locked.current &&
      revision.current === actionRevision &&
      isCurrent(),
    {
      presentationCurrent,
      dataRevoked: () =>
        clearedEpoch.current === epoch ||
        latestFactory.current !== admission.factory,
    },
  );
  return (
    <RetainedRootTabPresentation visible={visible} isActionCurrent={canAct}>
      <NavigationLeaveStateRegistrationProvider
        registerLeaveState={visible ? registerLeaveState : () => () => {}}
      >
        <NavigationPrimaryActionContext.Provider
          value={visible ? primary : null}
        >
          <NavigationRouteScrollView key={epoch}>
            {visible ? children : retained.current}
          </NavigationRouteScrollView>
        </NavigationPrimaryActionContext.Provider>
      </NavigationLeaveStateRegistrationProvider>
    </RetainedRootTabPresentation>
  );
}
