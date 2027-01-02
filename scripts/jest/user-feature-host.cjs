'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { hidesDescendants } = require('./user-feature-visibility.cjs');

// Stands in for react-reconciler while user-visible features are recorded. It forwards to the real
// module and reports each host element once its commit is complete, with its children attached.
const renderer = fs.realpathSync(
  path.resolve(__dirname, '../../apps/mobile/node_modules/test-renderer'),
);
// The explicit file name keeps Jest's module mapping from resolving back to this file.
const createReconciler = require(
  require.resolve('react-reconciler/index.js', { paths: [renderer] }),
);

module.exports = function createObservedReconciler(host) {
  let changed = new Set();
  const attached = (instance) => {
    let node = instance;
    while (node.parent) node = node.parent;
    return node !== instance && node.tag === 'CONTAINER';
  };
  const addInside = (instance) => {
    for (const child of instance.children ?? []) {
      changed.add(child);
      addInside(child);
    }
  };
  return createReconciler({
    ...host,
    createInstance(...args) {
      const instance = host.createInstance(...args);
      changed.add(instance);
      return instance;
    },
    createTextInstance(...args) {
      const instance = host.createTextInstance(...args);
      changed.add(instance);
      return instance;
    },
    commitUpdate(instance, ...args) {
      const wasHidden = hidesDescendants(instance);
      host.commitUpdate(instance, ...args);
      changed.add(instance);
      // Revealing a part shows everything in it, although React updates only the part itself.
      if (wasHidden && !hidesDescendants(instance)) addInside(instance);
    },
    unhideInstance(instance, ...args) {
      host.unhideInstance(instance, ...args);
      changed.add(instance);
      addInside(instance);
    },
    unhideTextInstance(instance, ...args) {
      host.unhideTextInstance(instance, ...args);
      changed.add(instance);
    },
    commitTextUpdate(instance, ...args) {
      host.commitTextUpdate(instance, ...args);
      changed.add(instance);
    },
    resetAfterCommit(container) {
      host.resetAfterCommit(container);
      const committed = changed;
      changed = new Set();
      for (const instance of committed) {
        // A later commit may still attach an element of an interrupted or suspended render.
        if (!attached(instance)) changed.add(instance);
        else if (typeof instance.text === 'string') {
          globalThis.__OROT_USER_FEATURES__?.text(instance.text, instance);
          // A button is named by its text, which sits up to three elements below it.
          let owner = instance.parent;
          for (let level = 0; level < 3 && owner.unstable_fiber; level += 1, owner = owner.parent)
            committed.add(owner);
        } else globalThis.__OROT_USER_FEATURES__?.host(instance);
      }
    },
  });
};
