import React from 'react';
import ReactDOM from 'react-dom/client';

import { TransportProof } from './TransportProof';
import './styles.css';

const root = document.getElementById('root');

if (!root) {
  throw new Error('Tauri transport proof root is missing');
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <TransportProof />
  </React.StrictMode>,
);
