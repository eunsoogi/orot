import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AppState,
  Platform,
  requireNativeComponent,
  UIManager,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';

type CoverageEvent = {
  generation: number;
  ordinaryReturn?: boolean;
  kind: 'bound' | 'covered' | 'localized' | 'diagnostic_presented' | 'detached';
};
type NativeProps = ViewProps & {
  presentationGeneration?: number;
  diagnosticPaintToken?: number;
  onRecordsCoverage: (event: NativeSyntheticEvent<CoverageEvent>) => void;
};

let diagnosticPaintSequence = 0;
const name = 'RecordsSnapshotSurface';
const Surface =
  Platform.OS === 'ios' && UIManager.hasViewManagerConfig?.(name)
    ? requireNativeComponent<NativeProps>(name)
    : null;

export const hasRecordsNativeSnapshotSurface = Surface !== null;

/** One native window owner around the existing React scores and rows. */
export function RecordsSnapshotSurface({
  children,
  revision,
  active,
  onBound,
  onReturnCover,
  confirmedReturnGeneration,
  onRowsCommitted,
  neutral,
  terminal,
  neutralStyle,
  ...props
}: ViewProps & {
  children: ReactNode;
  revision?: string;
  active: boolean;
  onBound(bound: boolean): void;
  onReturnCover?: (generation: number) => void;
  confirmedReturnGeneration?: number;
  onRowsCommitted?: () => void;
  neutral: ReactNode;
  terminal: boolean;
  neutralStyle?: ViewProps['style'];
}) {
  const membership = useRef<{ generation: number; bound: boolean } | undefined>(
    undefined,
  );
  const lastPaint = useRef<string | undefined>(undefined);
  const acknowledgedReturn = useRef<number | undefined>(undefined);
  const latestReturnCover = useRef(0);
  const beforeSuspension = useRef<{ revision?: string } | undefined>(undefined);
  const [covered, setCovered] = useState<{
    generation: number;
    revision?: string;
    local: boolean;
    baselineKnown: boolean;
    ordinaryReturn: boolean;
  }>();
  const committedDiagnosticPaint = useRef<
    | {
        token: number;
        report: () => void;
      }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    let wasActive = AppState.currentState === 'active';
    const phase = (next: string) => {
      if (next !== 'active' && (wasActive || !beforeSuspension.current))
        beforeSuspension.current = { revision: lastPaint.current };
      wasActive = next === 'active';
    };
    const subscription = AppState.addEventListener('change', phase);
    phase(AppState.currentState ?? 'unknown');
    return () => subscription.remove();
  }, []);
  const onCoverage = useCallback(
    (event: NativeSyntheticEvent<CoverageEvent>) => {
      const { generation, kind, ordinaryReturn } = event.nativeEvent;
      if (!Number.isSafeInteger(generation) || generation < 1) return;
      if (kind === 'diagnostic_presented') {
        const paint = committedDiagnosticPaint.current;
        if (paint?.token === generation) {
          committedDiagnosticPaint.current = undefined;
          paint.report();
        }
        return;
      }
      if (kind === 'bound' || kind === 'detached') {
        const current = membership.current;
        if (kind === 'bound' && (!current || generation > current.generation)) {
          membership.current = {
            generation,
            bound: true,
          };
          onBound(true);
        } else if (
          kind === 'detached' &&
          current?.generation === generation &&
          current.bound
        ) {
          membership.current = { generation, bound: false };
          onBound(false);
          setCovered(undefined);
        }
        return;
      }
      if (kind !== 'covered' && kind !== 'localized') return;
      if (ordinaryReturn && generation > latestReturnCover.current) {
        latestReturnCover.current = generation;
        onReturnCover?.(generation);
      }
      const baseline = beforeSuspension.current;
      const previousRevision = baseline?.revision ?? lastPaint.current;
      setCovered(previous => {
        if (previous && previous.generation > generation) return previous;
        if (previous?.generation === generation) {
          return kind === 'localized' ? { ...previous, local: true } : previous;
        }
        return {
          generation,
          revision: previousRevision,
          local: kind === 'localized',
          baselineKnown: Boolean(baseline),
          ordinaryReturn: ordinaryReturn === true,
        };
      });
    },
    [onBound, onReturnCover],
  );
  const locallyProtected =
    active && covered?.local && AppState.currentState === 'active';
  const baseline = covered?.ordinaryReturn ? beforeSuspension.current : covered;
  const fresh = revision !== undefined && revision !== baseline?.revision;
  // Native activation can precede the JS suspension/return notifications.
  // An ordinary cover only acknowledges a frame from the JS return cycle.
  const returnKnown =
    !covered?.ordinaryReturn || beforeSuspension.current !== undefined;
  const neutralPaint =
    locallyProtected &&
    returnKnown &&
    (terminal || (!covered.ordinaryReturn && !fresh && !covered.baselineKnown));
  const currentProof =
    !covered?.ordinaryReturn ||
    confirmedReturnGeneration === covered.generation;
  const acknowledgment =
    locallyProtected && returnKnown && (neutralPaint || (fresh && currentProof))
      ? covered.generation
      : undefined;
  // Native can release the cover to show a safe retry without authorizing rows.
  const rowsAcknowledged = acknowledgment !== undefined && !neutralPaint;
  const ordinaryPending =
    covered?.ordinaryReturn &&
    !neutralPaint &&
    !rowsAcknowledged &&
    acknowledgedReturn.current !== covered.generation;
  useLayoutEffect(() => {
    if (!active || revision === undefined || AppState.currentState !== 'active')
      return;
    if (
      acknowledgment !== undefined &&
      (!covered?.ordinaryReturn || rowsAcknowledged)
    ) {
      if (covered?.ordinaryReturn) acknowledgedReturn.current = acknowledgment;
      beforeSuspension.current = undefined;
    }
    if (!beforeSuspension.current || acknowledgment !== undefined)
      lastPaint.current = revision;
  }, [
    acknowledgment,
    active,
    covered?.ordinaryReturn,
    revision,
    rowsAcknowledged,
  ]);
  const diagnosticPaint = useMemo(() => {
    if (
      !onRowsCommitted ||
      ordinaryPending ||
      neutralPaint ||
      !active ||
      !Surface
    )
      return;
    return { token: ++diagnosticPaintSequence, report: onRowsCommitted };
  }, [active, neutralPaint, onRowsCommitted, ordinaryPending]);
  useLayoutEffect(() => {
    // Layout events must name this committed paint. JS coverage events can lag UIKit.
    committedDiagnosticPaint.current = diagnosticPaint;
    return () => {
      committedDiagnosticPaint.current = undefined;
    };
  }, [diagnosticPaint]);
  if (!active || !Surface) return <View {...props}>{children}</View>;
  return (
    <Surface
      {...props}
      {...(neutralPaint && {
        pointerEvents: 'auto' as const,
        accessibilityElementsHidden: false,
        importantForAccessibility: 'auto' as const,
        style: neutralStyle,
      })}
      {...(ordinaryPending && {
        pointerEvents: 'none' as const,
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants' as const,
      })}
      presentationGeneration={acknowledgment}
      diagnosticPaintToken={diagnosticPaint?.token}
      onRecordsCoverage={onCoverage}
    >
      {ordinaryPending ? null : neutralPaint ? neutral : children}
    </Surface>
  );
}
