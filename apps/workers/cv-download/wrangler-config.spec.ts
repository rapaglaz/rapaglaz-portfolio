import { describeWranglerConfig } from '../testing/wrangler-config';

describeWranglerConfig('rapaglaz-cv-download', new URL('.', import.meta.url), {
  required: ['PORTFOLIO_FILES', 'TURNSTILE_SECRET', 'DOWNLOAD_RATE_LIMITER'],
  optional: ['ALLOWED_ORIGINS', 'ALLOW_TEST_TOKEN'],
});
