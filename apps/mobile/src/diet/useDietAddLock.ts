import { useEffect, useRef, useState } from 'react';
import { AlbumImportOperation } from './albumImportOperation';
import { mealPhotoNative } from './mealPhotoNative';

/**
 * Runs one add-and-save at a time. `saving` stays true through the whole run, including a
 * retry question, so it outlasts the picker's own busy flag. State updates land on the next
 * render, so a ref blocks a second tap in the same frame. The task learns whether the screen
 * is still mounted before it touches screen state.
 */
export function useDietAddLock() {
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const current = useRef<AlbumImportOperation | undefined>(undefined);
  const [operation, setOperation] = useState<AlbumImportOperation>();
  const [cancelVisible, setCancelVisible] = useState(false);
  const mounted = useRef(true);
  const [focus, setFocus] =
    useState<ReturnType<AlbumImportOperation['cancelledFocus']>>();
  useEffect(() => {
    if (!saving && focus) {
      setFocus(undefined);
      if (focus.current()) {
        try {
          mealPhotoNative().restoreAlbumImportFocus(focus.identifier);
        } catch {
          /* retired native bridge */
        }
      }
    }
  }, [saving, focus]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      current.current?.retire();
    };
  }, []);

  const run = async (
    task: (
      isMounted: () => boolean,
      operation: AlbumImportOperation,
    ) => Promise<void>,
  ) => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    const active = new AlbumImportOperation(visible => {
      if (mounted.current) setCancelVisible(visible);
    });
    current.current = active;
    setOperation(active);
    try {
      await task(() => mounted.current, active);
    } finally {
      try {
        await active.finish();
      } finally {
        current.current = undefined;
        running.current = false;
        if (mounted.current) {
          setSaving(false);
          setOperation(undefined);
          setCancelVisible(false);
          setFocus(active.cancelledFocus());
        }
      }
    }
  };

  return {
    saving,
    run,
    operationId: operation?.signal.aborted ? undefined : operation?.id,
    cancel: cancelVisible ? () => operation?.cancel() : undefined,
  };
}
