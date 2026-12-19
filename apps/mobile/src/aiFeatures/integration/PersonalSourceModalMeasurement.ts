import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  type ComponentRef,
} from 'react';
import type {
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  View,
} from 'react-native';
import {
  useMeasuredModalShortCloseContent,
  type ModalShortExternalBody,
} from '../../layout/useMeasuredModalShortCloseContent';

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

interface SourceModalBodyPort {
  readonly attach: (owner: object, body: ModalShortExternalBody | null) => void;
  readonly layout: (owner: object) => void;
  readonly scroll: (owner: object, event: ScrollEvent) => void;
}

/** Only the current personal modal may ask its enrolled visual body for bounds. */
export const PersonalSourceModalMeasurement =
  createContext<SourceModalBodyPort | null>(null);

export function usePersonalSourceModalClearance(
  enabled: boolean,
  identity: unknown,
) {
  const including = useRef(new Map<object, ModalShortExternalBody>());
  const body = useRef<ModalShortExternalBody>(null);
  const heading = useRef<ComponentRef<typeof View>>(null);
  const external = useMemo(() => ({ body, heading }), []);
  const measured = useMeasuredModalShortCloseContent(
    enabled,
    identity,
    external,
  );
  const { invalidate, onScroll, replaceBody } = measured;
  const port = useMemo<SourceModalBodyPort>(() => {
    const owns = (owner: object) =>
      body.current !== null && including.current.get(owner) === body.current;
    return {
      attach(owner, next) {
        const map = including.current;
        const existing = map.get(owner);
        if (next && next.kind === existing?.kind && next.host === existing.host)
          return;
        if (!next && !existing) return;
        if (next) map.set(owner, next);
        else map.delete(owner);
        // Multiple participants cannot certify that either one covers the
        // other. Wait until precisely one selected body owns the modal.
        body.current =
          map.size === 1 ? (map.values().next().value ?? null) : null;
        replaceBody();
      },
      layout(owner) {
        if (owns(owner)) invalidate();
      },
      scroll(owner, event) {
        if (owns(owner)) onScroll(event);
      },
    };
  }, [invalidate, onScroll, replaceBody]);
  return { ...measured, heading, port: enabled ? port : null };
}

function useBodyScope(enabled: boolean) {
  const current = useContext(PersonalSourceModalMeasurement);
  const owner = useMemo(() => ({}), []);
  const port = enabled ? current : null;
  return { port, owner };
}

/** Measure the already mounted scroll owner, not a surrounding full-height flex view. */
export function usePersonalSourceMeasuredScroll(enabled: boolean) {
  const { owner, port } = useBodyScope(enabled);
  const ref = useCallback(
    (host: ComponentRef<typeof ScrollView> | null) =>
      port?.attach(owner, host ? { kind: 'scroll', host } : null),
    [owner, port],
  );
  return port
    ? {
        ref,
        layout: () => port.layout(owner),
        scroll: (event: ScrollEvent) => port.scroll(owner, event),
      }
    : undefined;
}

export function usePersonalSourceMeasuredInline(enabled: boolean) {
  const { owner, port } = useBodyScope(enabled);
  const ref = useCallback(
    (host: ComponentRef<typeof View> | null) =>
      port?.attach(owner, host ? { kind: 'inline', host } : null),
    [owner, port],
  );
  return port ? { ref, layout: () => port.layout(owner) } : undefined;
}
