import { NavigationContext } from '@react-navigation/native';
import { useEffect, useState, type ContextType, type ReactNode } from 'react';

type Navigation = NonNullable<ContextType<typeof NavigationContext>>;
type Listener = () => void;

/**
 * A stack screen for tests: `isFocused` is `onTop`, and the screen sends `focus` or
 * `blur` when that changes, as React Navigation does. Synthetic, no navigator.
 */
export function FakeStackScreen({
  onTop,
  children,
}: {
  readonly onTop: boolean;
  readonly children: ReactNode;
}) {
  const [screen] = useState(() => {
    const state = { onTop, listeners: new Map<string, Set<Listener>>() };
    const navigation = {
      isFocused: () => state.onTop,
      addListener: (type: string, listener: Listener) => {
        const set = state.listeners.get(type) ?? new Set<Listener>();
        state.listeners.set(type, set.add(listener));
        return () => set.delete(listener);
      },
    } as unknown as Navigation;
    return { state, navigation };
  });
  useEffect(() => {
    if (screen.state.onTop === onTop) return;
    screen.state.onTop = onTop;
    screen.state.listeners
      .get(onTop ? 'focus' : 'blur')
      ?.forEach(listener => listener());
  }, [screen, onTop]);
  return (
    <NavigationContext.Provider value={screen.navigation}>
      {children}
    </NavigationContext.Provider>
  );
}
