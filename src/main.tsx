import React from 'react';
import {createRoot} from 'react-dom/client';
import Ide from './Ide';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Ide />
  </React.StrictMode>,
);
