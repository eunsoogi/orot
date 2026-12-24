import {
  useCallback,
  useMemo,
  useRef,
  type ComponentRef,
  type Ref,
} from 'react';
import {
  ScrollView,
  type HostInstance,
  type ScrollViewProps,
} from 'react-native';
import {
  TitleScrollOriginContext,
  type TitleScrollOrigin,
} from './floatingSettingsInset';

type Scroll = ComponentRef<typeof ScrollView>;

/** Lets a title inside `scroll` report its place at rest, however far the
 * person has scrolled when it is measured again. */
function useTitleScrollOrigin(ref?: Ref<Scroll>) {
  const scroll = useRef<Scroll | null>(null);
  const bind = useCallback(
    (host: Scroll | null) => {
      scroll.current = host;
      if (typeof ref === 'function') return ref(host);
      if (ref) ref.current = host;
    },
    [ref],
  );
  const origin = useMemo<TitleScrollOrigin>(
    () => ({
      scroll: () => scroll.current as HostInstance | null,
      content: () => scroll.current?.getInnerViewRef?.(),
    }),
    [],
  );
  return { bind, origin };
}

/** A scroll view whose content starts with the title of the screen. */
export function TitleScrollView({
  ref,
  ...props
}: ScrollViewProps & { readonly ref?: Ref<Scroll> }) {
  const { bind, origin } = useTitleScrollOrigin(ref);
  return (
    <TitleScrollOriginContext.Provider value={origin}>
      <ScrollView {...props} ref={bind} />
    </TitleScrollOriginContext.Provider>
  );
}
