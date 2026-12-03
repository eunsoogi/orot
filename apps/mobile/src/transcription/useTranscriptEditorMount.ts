import { useLayoutEffect } from 'react';

export function useTranscriptEditorMount(
  editorMounted: boolean,
  onEditingChange?: (editing: boolean) => void,
): void {
  useLayoutEffect(() => {
    // Release the enclosing scroll policy when the exact editor leaves the view.
    if (!editorMounted || !onEditingChange) return;
    onEditingChange(true);
    return () => onEditingChange(false);
  }, [editorMounted, onEditingChange]);
}
