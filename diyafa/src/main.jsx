import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './core-v2/core-v2.css';
import { HelysCoreApp } from './core-v2/HelysCoreApp.tsx';

const DirectBookingWidget = lazy(
  () => import('./core-v2/booking/DirectBookingWidget.tsx')
);

const bookMatch = /^\/book\/([^/]+)\/?$/.exec(window.location.pathname);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {bookMatch ? (
      <Suspense fallback={<div style={{ padding: '2rem', textAlign: 'center' }}>Chargement…</div>}>
        <DirectBookingWidget propertyCode={decodeURIComponent(bookMatch[1])} />
      </Suspense>
    ) : (
      <HelysCoreApp />
    )}
  </StrictMode>
);
