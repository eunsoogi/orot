import { FloatingModalActionHeader } from '../layout/FloatingModalActionHeader';
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Modal, Pressable, View, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import {
  MeasuredModalGeometry,
  useMeasuredModalCloseRail,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
import { ConversationA2UISurface } from './ConversationA2UISurface';
import { ConversationA2UILocalDraftOwner } from './conversationA2UILocalDraftOwner';
import { archivedPairedDetailsFor } from './archivedPairedDetailsBinding';
import { openArchivedPairedDetail } from './openArchivedPairedDetail';
import type { ConversationA2UINode } from './conversationA2UI';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** Only the explicit tap asks for one exact, already visible read-only panel.
 * Failed/missing owner keeps all accepted text inline. */
const idle = () => () => {};
export function ArchivedPairedDetailsSurface({
  root,
  testID,
}: {
  root: ConversationA2UINode;
  testID?: string;
}) {
  const bound = archivedPairedDetailsFor(root);
  const owner = useContext(ConversationA2UILocalDraftOwner);
  const mounted = useRef(false);
  const retire = useRef<(() => void) | undefined>(undefined);
  const [failed, setFailed] = useState<{
    root: ConversationA2UINode;
    owner: typeof owner;
  }>();
  const canShow = useSyncExternalStore(owner?.subscribe ?? idle, () =>
    Boolean(bound && owner?.hasArchive?.(root, bound.lease)),
  );
  const [detail, setDetail] = useState<{
    root: ConversationA2UINode;
    owner: typeof owner;
    signal: AbortSignal;
    body: ConversationA2UINode;
    close: () => void;
  }>();
  const close = useCallback(() => {
    const flight = retire.current;
    retire.current = undefined;
    flight?.();
    if (mounted.current) setDetail(undefined);
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      close();
    };
  }, [close, root, owner]);

  const open = async (section: 0 | 1) => {
    if (!bound || retire.current || !mounted.current) return;
    const ownership = owner?.beginArchive?.(
      root,
      bound.lease,
      () => mounted.current,
      close,
    );
    if (!ownership) {
      setFailed({ root, owner });
      return;
    }
    const data = subscribeLocalDataClear(close);
    const removed = subscribeLocalSourceDeletion(close);
    const flight = () => {
      data();
      removed();
      ownership.close();
    };
    retire.current = flight;
    const dismiss = () => {
      if (retire.current === flight) close();
    };
    const result = await openArchivedPairedDetail({
      signal: ownership.controller.signal,
      current: ownership.current,
      ...bound,
      section,
    });
    if (
      !result ||
      result.signal.aborted ||
      retire.current !== flight ||
      !ownership.current()
    ) {
      result?.dispose();
      if (mounted.current && retire.current === flight)
        setFailed({ root, owner });
      dismiss();
      return;
    }
    result.signal.addEventListener('abort', dismiss, { once: true });
    setDetail({
      root,
      owner,
      signal: result.signal,
      body: result.selected.body,
      close: dismiss,
    });
  };
  if (
    !bound ||
    root.component !== 'Column' ||
    !canShow ||
    (failed?.root === root && failed.owner === owner)
  )
    return <ConversationA2UISurface root={root} testID={testID} />;
  const visibleDetail =
    detail?.root === root && detail.owner === owner && !detail.signal.aborted
      ? detail
      : undefined;
  return (
    <View testID={testID}>
      {root.children.map((child, position) => {
        const slot = bound.panels.indexOf(position);
        const trigger =
          child.component === 'Column' ? child.children[0] : undefined;
        if (slot < 0 || trigger?.component !== 'Text')
          return <ConversationA2UISurface key={child.id} root={child} />;
        return (
          <Pressable
            key={child.id}
            onPress={() => open(slot === 0 ? 0 : 1)}
            accessibilityRole="button"
            accessibilityLabel={trigger.text}
          >
            <ConversationA2UISurface root={trigger} />
          </Pressable>
        );
      })}
      {visibleDetail && (
        <ArchivedPairedDetailModal
          body={visibleDetail.body}
          close={visibleDetail.close}
        />
      )}
    </View>
  );
}

function ArchivedPairedDetailModal({
  body,
  close,
}: {
  readonly body: ConversationA2UINode;
  readonly close: () => void;
}) {
  const { fullWindow, modalProps } = useMeasuredModalPresentation();
  return (
    <Modal visible {...modalProps} onRequestClose={close}>
      <MeasuredModalGeometry>
        <ArchivedPairedDetailBody
          body={body}
          close={close}
          fullWindow={fullWindow}
        />
      </MeasuredModalGeometry>
    </Modal>
  );
}

function ArchivedPairedDetailBody({
  body,
  close,
  fullWindow,
}: {
  readonly body: ConversationA2UINode;
  readonly close: () => void;
  readonly fullWindow: boolean;
}) {
  const insets = useSafeAreaInsets();
  const rail = useMeasuredModalCloseRail(0);
  const label = t('savedMemory.close');
  const closeControl = (
    <Pressable
      onPress={close}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={rail && [styles.control, rail.control]}
    >
      {rail ? <AppSymbol name="xmark" size={20} /> : <AppText>{label}</AppText>}
    </Pressable>
  );
  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={close}
      style={(fullWindow || rail) && styles.window}
    >
      <View
        style={[
          (fullWindow || rail) && styles.window,
          fullWindow && {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          },
          rail?.content,
        ]}
      >
        {!rail && (
          <FloatingModalActionHeader
            includeSideInsets
            label={label}
            onPress={close}
          />
        )}
        <ScrollView>
          <ConversationA2UISurface root={body} />
        </ScrollView>
      </View>
      {rail && closeControl}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: appColors.background },
  control: { alignItems: 'center', justifyContent: 'center' },
});
