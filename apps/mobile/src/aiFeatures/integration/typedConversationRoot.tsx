import type { ComponentType } from 'react';
import {
  TypedConversationRootOwner,
  type AttachTypedConversationService,
} from './typedConversationRootContext';
import { linkSignedTypedGraphCapsule } from './signedTypedGraphCapsule';
import { readTypedConversationOwner } from './typedConversationServiceOwner';
import type { MountedNativeLiteratureSessionHandle } from '../../ragConversation/mountedNativeLiteraturePress';

type Capsule = ReturnType<typeof linkSignedTypedGraphCapsule>;

/** Only the authentic typed entry receives this particular closure. The
 * regular App root, native props and mounted composer do not receive attach. */
export function createTypedConversationRoot<P extends object>(
  App: ComponentType<P>,
) {
  type Mount = { capsule: Capsule; retired: AbortController };
  const mounts = new Set<Mount>();
  let activeRun: { mount: Mount; signal: AbortSignal } | undefined;
  const attach: AttachTypedConversationService = services => {
    const owner = readTypedConversationOwner(services);
    if (!owner) return undefined;
    for (const old of mounts) old.retired.abort();
    const mount = {
      capsule: linkSignedTypedGraphCapsule(owner),
      retired: new AbortController(),
    };
    mounts.add(mount);
    if (mounts.size !== 1) mount.retired.abort();
    return () => {
      mount.retired.abort();
      mounts.delete(mount);
    };
  };
  function current() {
    if (mounts.size !== 1) return undefined;
    const mount = mounts.values().next().value;
    return mount && !mount.retired.signal.aborted ? mount : undefined;
  }
  function TypedApp(props: P) {
    return (
      <TypedConversationRootOwner.Provider value={attach}>
        <App {...props} />
      </TypedConversationRootOwner.Provider>
    );
  }
  return {
    TypedApp,
    capsule: Object.freeze({
      abi: 'orot-typed-graph-capsule-v1',
      async runSelected(
        native: MountedNativeLiteratureSessionHandle,
        signal: AbortSignal,
      ) {
        const mount = current();
        if (!mount || signal.aborted || activeRun)
          return { status: 'failure', kind: 'unavailable' };
        const run = new AbortController();
        const owned = { mount, signal: run.signal };
        activeRun = owned;
        const retire = () => run.abort();
        signal.addEventListener('abort', retire, { once: true });
        mount.retired.signal.addEventListener('abort', retire, { once: true });
        try {
          const result = await mount.capsule.runSelected(native, run.signal);
          return current() === mount && !run.signal.aborted
            ? result
            : { status: 'failure', kind: 'cancelled' };
        } finally {
          if (activeRun === owned) activeRun = undefined;
          signal.removeEventListener('abort', retire);
          mount.retired.signal.removeEventListener('abort', retire);
        }
      },
      verifyCanonicalOffer(offer: unknown) {
        return (
          offer !== null &&
          typeof offer === 'object' &&
          activeRun !== undefined &&
          !activeRun.signal.aborted &&
          current() === activeRun.mount &&
          activeRun.mount.capsule.verifyCanonicalOffer(offer)
        );
      },
    }),
  };
}
