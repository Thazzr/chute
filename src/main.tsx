import './polyfills';
import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { AppRoot } from './app/AppRoot';
import { initNavigation } from './app/nav';
import { createQueryClient } from './app/queryClient';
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
import './styles/player-menus.css';
import './styles/subtitle-dialog.css';

// Chromium 79 accepts gap for grids. Only a layout measurement distinguishes flex support.
const probe = document.createElement('div');
probe.style.cssText = 'position:absolute;display:flex;flex-direction:column;row-gap:1px';
probe.append(document.createElement('div'), document.createElement('div'));
document.body.append(probe);
if (probe.offsetHeight === 0) document.documentElement.classList.add('no-flex-gap');
probe.remove();

// Before the first render: focusable elements register with the service as they mount.
initNavigation();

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
      createRoot(document.getElementById('root')!).render(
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
