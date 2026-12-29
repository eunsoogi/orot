'use strict';

const path = require('node:path');

// Stands in for the text catalog while user-visible features are recorded, so the app source and
// its transformed code stay the same as in an ordinary run.
const catalog = require(path.resolve(__dirname, '../../apps/mobile/src/i18n/ko.ts'));

module.exports = {
  ...catalog,
  ko: globalThis.__OROT_USER_FEATURES__?.catalog(catalog.ko) ?? catalog.ko,
};
