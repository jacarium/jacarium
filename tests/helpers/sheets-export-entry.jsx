/**
 * For tests/sheets-live.test.mjs, imported in the running app's page (the Vite dev server serves it as
 * /tests/helpers/sheets-export-entry.jsx): the REAL useImportExport() of the Documents sidebar - exportToJSON,
 * exportCategory, the three ZIP exports, exportToBase64 / importFromBase64 - as plain functions, from one probe
 * render (the hook's functions are useCallback'd with stable deps, as in tests/helpers/documents-import-entry.mjs).
 * Not part of the app bundle.
 */
/* eslint-disable react-refresh/only-export-components -- test entry, not a component module */
import { createElement, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useImportExport } from '../../src/hooks/useImportExport.js';

const held = { importExport: null };
function HookProbe() {
  const importExport = useImportExport();
  useLayoutEffect(() => { held.importExport = importExport; }, [importExport]);
  return null;
}

export function getImportExport() {
  if (!held.importExport) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    flushSync(() => createRoot(host).render(createElement(HookProbe)));
  }
  return held.importExport;
}
