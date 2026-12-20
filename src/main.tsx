import './polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { AppRoot } from './app/AppRoot';
import { initNavigation } from './app/nav';
import { createQueryClient } from './app/queryClient';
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

// Before the first render: focusable elements register with the service as they mount.
initNavigation();

const queryClient = createQueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <AppRoot />
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>,
);
