import { useRailPreservingFullscreenPresentation } from '../layout/useRailPreservingModal';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Modal } from 'react-native';
import { NavigationMotionContext } from '../navigation/NavigationMotionContext';
import { MeasuredModalGeometry } from '../layout/MeasuredModalRail';
import { ClassificationReaderWindowBody } from './ClassificationReaderWindowBody';
import type { ClassificationReaderCloseBand } from './useClassificationReaderCloseBand';

/** Optional non-layout reader observation; ordinary app routes provide none. */
export const ClassificationReaderObservationContext =
  createContext<ReactNode>(null);

/** Dismiss before invoking the original action so its consent Modal never competes with this reader. */
export function useClassificationReaderFrame(
  action: () => void,
  documents: readonly string[],
) {
  const [expanded, setExpanded] = useState(false);
  const [opening, setOpening] = useState(0);
  const [closing, setClosing] = useState(false);
  const active = useRef(true);
  const pending = useRef<{
    action: () => void;
    documents: readonly string[];
  } | null>(null);
  const latest = useRef({ action, documents });
  latest.current = { action, documents };
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pending.current = null;
    };
  }, []);
  const close = () => {
    pending.current = null;
    setClosing(true);
    setExpanded(false);
  };
  return {
    expanded,
    opening,
    closing,
    close,
    expand: () => {
      if (!closing && !expanded) {
        setOpening(value => value + 1);
        setExpanded(true);
      }
    },
    execute: () => {
      if (closing || pending.current) return;
      if (!expanded) {
        action();
        return;
      }
      pending.current = { action, documents: [...documents] };
      setClosing(true);
      setExpanded(false);
    },
    dismissed: () => {
      if (!active.current) return;
      const queued = pending.current;
      pending.current = null;
      setClosing(false);
      // A newer model, recipient or screen callback invalidates an action queued under old context.
      if (
        queued &&
        queued.action === latest.current.action &&
        queued.documents.length === latest.current.documents.length &&
        queued.documents.every(
          (document, index) => document === latest.current.documents[index],
        )
      )
        queued.action();
    },
  };
}

/** A same-stage full-window reader is the escape path when the route lane cannot fit one scaled line. */
export function ClassificationReaderFrame({
  expanded,
  closing,
  close,
  dismissed,
  closeBand,
  children,
}: {
  readonly expanded: boolean;
  readonly closing: boolean;
  readonly close: () => void;
  readonly dismissed: () => void;
  readonly closeBand?: ClassificationReaderCloseBand;
  readonly children: ReactNode;
}) {
  const presentation = useRailPreservingFullscreenPresentation(
    expanded || closing,
  );
  const reduceMotion = useContext(NavigationMotionContext);
  const observation = useContext(ClassificationReaderObservationContext);
  return (
    <>
      {!expanded && !closing ? children : null}
      <Modal
        visible={expanded}
        animationType={reduceMotion ? 'none' : 'fade'}
        presentationStyle={presentation.style}
        supportedOrientations={[
          'portrait',
          'portrait-upside-down',
          'landscape-left',
          'landscape-right',
        ]}
        onRequestClose={close}
        onDismiss={dismissed}
        testID="classification-expanded-reader"
      >
        {expanded || closing ? (
          <MeasuredModalGeometry>
            <ClassificationReaderWindowBody
              closing={closing}
              close={close}
              closeBand={closeBand}
              presentation={presentation}
            >
              {children}
              {observation}
            </ClassificationReaderWindowBody>
          </MeasuredModalGeometry>
        ) : null}
      </Modal>
    </>
  );
}
