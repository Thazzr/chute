import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Navigator, type NavApi } from '../app/nav';
import { NoticeProvider } from '../app/notice';
import { SiloProvider } from '../app/SiloContext';
import type { DeviceIdentity } from '../api/deviceIdentity';
import { Session } from '../api/session';
import { CardMenuProvider } from '../features/cardMenu/CardMenu';
import type { KeyValueStore } from '../platform';
import { I18nProvider } from '../i18n';
import { CardPrefsProvider } from '../ui/media';
import { BASE_URL } from './apiFixtures';

export const testDevice: DeviceIdentity = { id: 'a'.repeat(32), name: 'LG webOS TV' };

export function memoryStorage(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
  };
}

export function newQueryClient(): QueryClient {
  // No retries and no cache time: a failing request must show its error state right away.
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, refetchOnWindowFocus: false } },
  });
}

function Prefs({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <CardPrefsProvider>{children}</CardPrefsProvider> : children;
}

/** The same screens with the menu of the title cards around each, as the app has it. */
export function withCardMenu<S>(renderScreen: (screen: S, nav: NavApi<S>) => ReactNode) {
  return (screen: S, nav: NavApi<S>) => (
    <CardMenuProvider>{renderScreen(screen, nav)}</CardMenuProvider>
  );
}

/**
 * Renders a screen with i18n (English), React Query, the app's notices, the cards' menu and a Silo
 * client for the test server, as the only (root) entry of a screen stack: Back on it opens the exit
 * popup unless the screen handles it.
 */
export function renderWithSilo(
  ui: ReactNode,
  options: {
    session?: Session;
    queryClient?: QueryClient;
    lang?: 'de' | 'en';
    /** Off for a screen without cards, so no settings are read for it. */
    cardPrefs?: boolean;
  } = {},
) {
  const session = options.session ?? new Session(memoryStorage());
  const queryClient = options.queryClient ?? newQueryClient();
  const result = render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider lang={'lang' in options ? options.lang : 'en'}>
        <SiloProvider baseUrl={BASE_URL} session={session} device={testDevice}>
          <NoticeProvider>
            <Prefs on={options.cardPrefs ?? true}>
              <Navigator initial={null} renderScreen={withCardMenu(() => ui)} />
            </Prefs>
          </NoticeProvider>
        </SiloProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { ...result, session, queryClient };
}

/** Same without a Silo client, for the server screen and the app root. */
export function renderApp(ui: ReactNode) {
  const queryClient = newQueryClient();
  const result = render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider lang="en">{ui}</I18nProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}
