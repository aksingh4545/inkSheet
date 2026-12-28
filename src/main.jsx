import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        // Notify softly once the app is cached for full offline use
        if (!navigator.serviceWorker.controller && reg.installing) {
          reg.installing.addEventListener('statechange', (e) => {
            if (e.target.state === 'activated') {
              window.dispatchEvent(new CustomEvent('inksheet:offline-ready'));
            }
          });
        }
      })
      .catch(() => {
        // Service worker optional; app remains fully functional
      });
  });
}
