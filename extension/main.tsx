/**
 * The entry point of the Twitch panel extension.
 *
 * Twitch serves this page from its own CDN, so it mounts the panel on its own
 * instead of going through the site's router. It shares the site's stylesheet
 * and the panel component, so the panel looks the same in both places.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/assets/index.css';
import ExtensionPanelPage from '../src/components/extension-page';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ExtensionPanelPage />
  </StrictMode>,
);
