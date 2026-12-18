import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from 'react';
import { type View } from 'react-native';
import type { ComposerInputInstance } from './ConversationComposerInput';
import { restoreConversationComposerFocus } from './conversationComposerFocusReturn';

type Anchor = ComponentRef<typeof View>;
type Disclosure = {
  owner: string;
  attachmentOwner: unknown;
  inputAtOpen: ComposerInputInstance | null;
  editor: ComposerInputInstance | null;
  anchor: Anchor | null;
  closing: boolean;
};

/** Once explicitly opened, the same warning survives keyboard/viewport relayout. */
export function useComposerNoticeDisclosure(
  owner: string,
  attachmentOwner: unknown,
  editor: RefObject<ComposerInputInstance | null>,
  isCurrent?: () => boolean,
) {
  const target = useRef<Anchor>(null);
  const live = useRef<Disclosure | undefined>(undefined);
  const [presentation, setPresentation] = useState<{
    disclosure: Disclosure;
    visible: boolean;
  }>();
  useLayoutEffect(
    () => () => {
      live.current = undefined;
    },
    [owner, attachmentOwner],
  );
  useLayoutEffect(() => {
    if (presentation && (!live.current || isCurrent?.() === false)) {
      live.current = undefined;
      setPresentation(undefined);
    }
  }, [owner, attachmentOwner, isCurrent, presentation]);
  const receipt = presentation?.disclosure;
  const sheet =
    receipt &&
    receipt === live.current &&
    receipt.owner === owner &&
    receipt.attachmentOwner === attachmentOwner
      ? presentation
      : undefined;

  function open() {
    if (live.current || isCurrent?.() === false) return;
    const disclosure: Disclosure = {
      owner,
      attachmentOwner,
      inputAtOpen: editor.current,
      editor: editor.current?.isFocused() ? editor.current : null,
      anchor: target.current,
      closing: false,
    };
    live.current = disclosure;
    setPresentation({ disclosure, visible: true });
  }
  function close() {
    const disclosure = sheet?.disclosure;
    if (!disclosure || live.current !== disclosure || disclosure.closing)
      return;
    disclosure.closing = true;
    setPresentation({ disclosure, visible: false });
  }
  function dismissed() {
    const disclosure = sheet?.disclosure;
    if (!disclosure?.closing || live.current !== disclosure) return;
    live.current = undefined;
    setPresentation(undefined);
    if (isCurrent?.() !== false)
      restoreConversationComposerFocus(
        disclosure.editor,
        editor.current,
        target.current && disclosure.anchor === target.current
          ? target.current
          : disclosure.inputAtOpen === editor.current
            ? editor.current
            : null,
      );
  }
  const canActInSheet = () =>
    sheet?.visible === true &&
    live.current === sheet.disclosure &&
    !sheet.disclosure.closing;
  return { open, close, dismissed, target, sheet, canActInSheet };
}
