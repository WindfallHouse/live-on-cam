import type { ProviderId } from '../../shared/types.ts';
import { cam4 } from './cam4.ts';
import { chaturbate } from './chaturbate.ts';
import type { Provider } from './types.ts';

/** Providers the app can check today. */
export const PROVIDERS_READY: Partial<Record<ProviderId, Provider>> = {
  chaturbate,
  cam4,
};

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
