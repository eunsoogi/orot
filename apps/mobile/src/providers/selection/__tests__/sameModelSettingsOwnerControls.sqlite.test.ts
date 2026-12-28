import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { conversationSelectedFilePorts } from '../../../ragConversation/conversationSelectedFileAuthorization';
import { providerSelectionStore } from '../keychainSelectionStore';

test.each(['model', 'credential', 'file-permission'] as const)(
  'a real %s change cannot reuse the old selected-file authorization',
  async change => {
    const fixture = openSavedWebSettingsFixture();
    const signal = new AbortController().signal;
    const selection = fixture.selection;
    const selected = {
      ...fixture.execution.selected,
      recipient: fixture.recipient,
      option: {
        ...fixture.execution.selected.option,
        modelId: selection.modelId,
      },
    };
    const input = {
      slot: 'conversation' as const,
      selection,
      recipient: fixture.recipient,
      remote: true,
      reviewedSelectedFileOption: selected.option,
      search: { web: false, medical: true },
      store: providerSelectionStore,
      signal,
      isCurrent: () => true,
    };
    try {
      await saveModelSettingsConsent(input);
      const route = await conversationSelectedFilePorts.authorization();
      expect(route?.selected.selection).toEqual(selection);
      expect(route?.current()).toBe(true);
      const grant = await conversationSelectedFilePorts.grant(selected, signal);
      expect(grant?.transfer).toBe('extracted_text');
      expect(grant?.current()).toBe(true);
      if (change === 'model') {
        await providerSelectionStore.save({
          ...selection,
          modelId: 'other-synthetic-model',
        });
      } else if (change === 'credential') {
        const finish = fixture.credential.begin();
        fixture.setEpoch('other-synthetic-epoch');
        finish();
      } else {
        // A real reviewed permission set change is not a same-model no-op.
        await saveModelSettingsConsent({
          ...input,
          reviewedSelectedFileOption: undefined,
        });
      }
      expect(grant?.current()).toBe(false);
      expect(
        await conversationSelectedFilePorts.grant(selected, signal),
      ).toBeNull();
      if (change !== 'file-permission') expect(route?.current()).toBe(false);
      if (change === 'file-permission')
        expect(await providerSelectionStore.load()).toEqual(selection);
      if (change === 'model')
        expect(await providerSelectionStore.load()).toEqual({
          ...selection,
          modelId: 'other-synthetic-model',
        });
    } finally {
      fixture.sql.close();
    }
  },
);
