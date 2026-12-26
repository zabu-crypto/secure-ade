import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import App from './App';
import { I18nProvider } from './i18n/react';
import './styles.css';

async function boot() {
  const root = createRoot(document.getElementById('root')!);
  // Development only: ?gallery=runtimes shows the agent runtimes' gallery (docs/runtime-spec.md §8.9).
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('gallery') === 'runtimes') {
    const { RuntimesGallery, galleryLocale } = await import('./dev/runtimes-gallery');
    root.render(
      <StrictMode>
        <I18nProvider locale={galleryLocale()}>
          <RuntimesGallery />
        </I18nProvider>
      </StrictMode>,
    );
    return;
  }
  // Development only: ?gallery=evidence shows step 6's evidence surfaces (docs/anti-laziness-spec.md §5.7).
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('gallery') === 'evidence') {
    const { EvidenceGallery, galleryLocale } = await import('./dev/evidence-gallery');
    root.render(
      <StrictMode>
        <I18nProvider locale={galleryLocale()}>
          <EvidenceGallery />
        </I18nProvider>
      </StrictMode>,
    );
    return;
  }
  // Development only: ?gallery=controls shows the task-controls gallery instead of the app.
  // import.meta.env.DEV is false in production builds, so this import is removed there.
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('gallery') === 'controls') {
    const { ControlsGallery, galleryLocale } = await import('./dev/controls-gallery');
    root.render(
      <StrictMode>
        <I18nProvider locale={galleryLocale()}>
          <ControlsGallery />
        </I18nProvider>
      </StrictMode>,
    );
    return;
  }
  // Design mode: in a plain browser during development, use a scripted fake backend.
  // import.meta.env.DEV is false in production builds, so this import is removed there.
  if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)) await import('./dev/mock');
  root.render(
    <StrictMode>
      <I18nProvider>
        <App />
      </I18nProvider>
    </StrictMode>,
  );
}
void boot();
