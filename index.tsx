import './src/index.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './src/App';
import { bootstrapHostWidgets } from './src/surface/core/hostWidgetBootstrap';

// Host contribution: make the ruled relic components mountable through the
// host widget seam. Inert unless a ViewSpec names a relic id.
bootstrapHostWidgets();

const rootElement = document.getElementById('root');
if (rootElement) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
