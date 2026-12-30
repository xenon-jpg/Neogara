import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/manrope';
import '@fontsource-variable/jetbrains-mono';
import App from './App';
import { installNativeBridge } from './lib/tauriBridge';
import './styles.css';
import './minimal.css';

// App reads the bridge lazily during render, so this can run before mounting
// without creating a separate dynamic-import chunk for Electron file:// use.
installNativeBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
