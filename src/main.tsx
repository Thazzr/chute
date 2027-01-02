import './polyfills';
import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { AppRoot } from './app/AppRoot';
import { recordWindowFailures } from './app/failure/record';
import { renderApp } from './app/failure/renderApp';
import { initNavigation } from './app/nav';
import { createQueryClient } from './app/queryClient';
import { applyLessMotion } from './features/settings/lessMotion';
import { getPlatform } from './platform';
import { I18nProvider } from './i18n';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles.css';
import './styles/media.css';
import './styles/detail.css';
import './styles/library.css';
import './styles/person.css';
import './styles/boxset.css';
import './styles/search.css';
import './styles/for-you.css';
import './styles/line-list.css';
import './styles/arrange-rows.css';
import './styles/card-badges.css';
import './styles/requests.css';
import './styles/notifications.css';
import './styles/calendar.css';
import './styles/watch-party.css';
import './styles/watch-tonight.css';
import './styles/player-menus.css';
import './styles/player-episodes.css';
import './styles/player-just-said.css';
import './styles/player-pause.css';
import './styles/subtitle-dialog.css';
import './styles/subtitle-search.css';

recordWindowFailures();

// Chromium 79 accepts gap for grids. Only a layout measurement distinguishes flex support.
const probe = document.createElement('div');
probe.style.cssText = 'position:absolute;display:flex;flex-direction:column;row-gap:1px';
probe.append(document.createElement('div'), document.createElement('div'));
document.body.append(probe);
if (probe.offsetHeight === 0) document.documentElement.classList.add('no-flex-gap');
probe.remove();

// Before the first render: focusable elements register with the service as they mount.
initNavigation();

// Before the first render too: the first screen must not slide or fade in either.
applyLessMotion();

const queryClient = createQueryClient();

// The sign-ins sit in an encrypted store that opens asynchronously; the boot view (#boot, beside
// #root and over it) is static markup, so the short wait before the first render shows nothing
// different. React never replaces it: src/app/bootView.ts removes it at the first commit, or
// later when the profile screen is only on its way to Home.
void getPlatform()
  .openSecretStore()
  .then((secrets) => {
    // flushSync: the first screen and its key handlers exist together, as with a render at load,
    // and the boot view's fate is settled in that same commit.
    flushSync(() => {
      renderApp(
        document.getElementById('root')!,
        <StrictMode>
          <QueryClientProvider client={queryClient}>
            <I18nProvider>
              <AppRoot secrets={secrets} />
            </I18nProvider>
          </QueryClientProvider>
        </StrictMode>,
      );
    });
  });
