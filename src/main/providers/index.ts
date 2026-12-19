import type { ProviderId } from '../../shared/types.ts';
import { BUNDLED_SITE_KEYS } from '../sitekeys.ts';
import { cam4 } from './cam4.ts';
import { createCamsoda } from './camsoda.ts';
import { chaturbate } from './chaturbate.ts';
import type { Provider } from './types.ts';

/** Providers the app can check today. */
export const PROVIDERS_READY: Partial<Record<ProviderId, Provider>> = {
  chaturbate,
  cam4,
};

// CamSoda is checked through its affiliate feed, which needs the affiliate id that ships with the app. A build without
// it (a test run, a build without the key file) leaves CamSoda "Not supported yet".
if (BUNDLED_SITE_KEYS.camsoda?.id) PROVIDERS_READY.camsoda = createCamsoda();

/** What a cam on a site the app does not support yet says on its card. */
export const NOT_READY_REASON: Record<ProviderId, string> = {
  chaturbate: '',
  cam4: '',
  stripchat: 'Not supported yet',
  camsoda: 'Not supported yet',
  bongacams: 'Not supported yet',
  livejasmin: 'Not supported yet',
  myfreecams: '',
};
