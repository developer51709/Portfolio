import React from 'react';
import ReactDOM from 'react-dom/client';
import GitProfile from './components/gitprofile.tsx';
import { ContextMenuHost } from './components/context-menu';
import {
  applySeo,
  loadSiteSettings,
  mergeSiteSettings,
} from './utils/siteSettings.ts';
import { applyAppearance } from './utils/appearance.ts';

// NOTE: The old `isKnownPath` pathname gate here was the cause of the whole
// site rendering the 404 page in production: it stripped trailing slashes
// (turning the root path '/' into '') and then compared against the base,
// so — with base '/' — isKnownPath was false for every URL, including the
// homepage. The path router (`/projects`, `/invoice/<id>`, ...) handles all
// navigation client-side, so every path renders the app; unknown paths show
// the 404 error page inside GitProfile.
const root = ReactDOM.createRoot(document.getElementById('root')!);

void (async () => {
  // The admin console can override parts of gitprofile.config.ts at runtime;
  // the fetch is bounded, so a slow API just means the compiled config is used.
  const settings = await loadSiteSettings();
  applySeo(settings);
  // The palette comes from the console; an empty or missing block keeps the
  // site's built-in blue and dark surfaces.
  applyAppearance(settings?.appearance);

  root.render(
    <React.StrictMode>
      <GitProfile config={mergeSiteSettings(CONFIG, settings)} />
      <ContextMenuHost />
    </React.StrictMode>,
  );
})();
