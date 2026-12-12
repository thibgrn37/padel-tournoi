import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { FenetreDiffusion } from './ui/FenetreDiffusion';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.hash === '#diffusion' ? <FenetreDiffusion /> : <App />}
  </StrictMode>,
);
