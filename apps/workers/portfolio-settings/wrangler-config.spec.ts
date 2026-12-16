import { describeWranglerConfig } from '../testing/wrangler-config';

describeWranglerConfig('rapaglaz-portfolio-settings', new URL('.', import.meta.url), {
  required: [],
  optional: [],
});
