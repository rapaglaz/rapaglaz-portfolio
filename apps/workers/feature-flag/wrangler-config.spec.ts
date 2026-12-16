import { describeWranglerConfig } from '../testing/wrangler-config';

describeWranglerConfig('rapaglaz-feature-flag', new URL('.', import.meta.url), {
  required: ['KV'],
  optional: [],
});
