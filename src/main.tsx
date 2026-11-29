import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import { applyDarkSlateMode, getSavedDarkSlateMode } from './services/theme';
import { App } from './App';

applyDarkSlateMode(getSavedDarkSlateMode());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
