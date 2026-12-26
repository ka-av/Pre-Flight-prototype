import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { scan } from './engine/verdict';
import './index.css';
import { PRESETS } from './presets';

// Let the browser compile the rules before the first click, so the first timing
// shown is a normal one.
setTimeout(() => PRESETS.forEach((p) => (scan(p.code.node, 'node'), scan(p.code.python, 'python'))), 0);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
