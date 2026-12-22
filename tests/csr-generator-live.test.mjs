#!/usr/bin/env node
/**
 * The CSR generator in the BUILT app, in a real browser: Tools -> CSR Generator -> Generate gives a request
 * that an independent reader accepts.
 *
 * Why this exists: tests/csr-generator.test.mjs mounts the tool in jsdom from an esbuild bundle, and
 * tests/csr-parse-back.test.mjs calls src/utils/csr.js under Node. Neither loads what the app loads: the chunk
 * Vite builds, in the browser's own WebCrypto. With asn1js 4 and pkijs 4 that difference matters - both carry a
 * copy of @peculiar/utils 4 beside the tree's @peculiar/utils 2, and pkijs checks instanceof against asn1js's
 * classes, so a bundler that picks the wrong copy, or two copies of asn1js, breaks the tool ("Incorrect key
 * data") while Node is fine. This drives the production build (vite build + vite preview) in headless Chrome.
 *
 * For RSA 2048 and ECDSA p256 (invented names, example.test):
 *   - the tool shows a PEM certificate request and no error;
 *   - Node reads the request's key (the type and size asked for);
 *   - openssl (SKIP without it) verifies the self-signature and shows the subject and the DNS names typed.
 * And no page error was raised.
 *
 * Run:  node tests/csr-generator-live.test.mjs
 * SKIPs (exit 0, a "SKIP:" line) without Chrome/Chromium or with SKIP_BROWSER_TESTS=1; CHROME_BIN names one.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { launchDocumentsApp, sleep } from './helpers/live-documents-app.mjs';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${!ok && detail ? ' | ' + String(detail).slice(0, 500) : ''}`); if (!ok) failed++; };

const PORT = Number(process.env.JACARIUM_TEST_OWN_PORT || 5391);
const app = await launchDocumentsApp({ port: PORT, profilePrefix: 'csr-live-', build: 'production' });
if (app.skip) { console.log(`SKIP: ${app.skip}`); process.exit(0); }
const haveOpenssl = spawnSync('openssl', ['version']).status === 0;
if (!haveOpenssl) console.log('SKIP: openssl is not installed - the requests are read by Node only');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csr-live-'));

const clickText = (tag, text) => app.evaluate(`(() => { const el = Array.from(document.querySelectorAll(${JSON.stringify(tag)})).find((e) => e.textContent.trim() === ${JSON.stringify(text)} && e.offsetParent); if (!el) return false; el.click(); return true; })()`);
const setValue = (selector, value, proto = 'HTMLInputElement', event = 'input') => app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
  Object.getOwnPropertyDescriptor(window.${proto}.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true })); return true; })()`);

try {
  // a first start shows What's New; in a window this wide the Tools page is under "More"
  if (await clickText('button', 'Got it!')) await sleep(500);
  let opened = await clickText('button', 'Tools');
  if (!opened) { await clickText('button', 'More'); await sleep(500); opened = await app.evaluate(`(() => { const el = Array.from(document.querySelectorAll('button, a, [role="menuitem"]')).find((e) => e.textContent.trim() === 'Tools' && e.offsetParent); if (!el) return false; el.click(); return true; })()`); }
  await sleep(1500);
// the tools are folded into their categories: the search field lists the one asked for
  await setValue('input[placeholder="Search tools..."]', 'CSR');
  await sleep(800);
    const tool = await app.evaluate(`(() => { const el = Array.from(document.querySelectorAll('button, a, [role="button"], li, div')).filter((e) => e.textContent.trim() === 'CSR Generator' && e.offsetParent).pop(); if (!el) return false; el.click(); return true; })()`);
  const form = await app.waitFor(`!!document.querySelector('input[placeholder="example.com, www.example.com (comma separated)"]')`, 15000);
  check('the Tools page opens the CSR Generator', opened && tool && form, JSON.stringify({ opened, tool, form }));
  if (!form) throw new Error('the CSR Generator did not open');

  const DOMAINS = ['alpha.example.test', 'beta.example.test'];
  let previous = '';
  for (const [keyType, expected] of [['RSA-2048', { type: 'rsa', bits: 2048 }], ['ECDSA-p256', { type: 'ec', curve: 'prime256v1' }]]) {
    await setValue('input[placeholder="example.com, www.example.com (comma separated)"]', DOMAINS.join(', '));
    await setValue('select', keyType, 'HTMLSelectElement', 'change');
    await setValue('input[placeholder="My Company"]', 'Synthetic Org');
    const clicked = await clickText('button', 'Generate');
    // (the same <pre> is reused: a new request is one whose text differs from the previous one's)
    const pem = await app.waitFor(`(() => { const p = Array.from(document.querySelectorAll('pre')).find((e) => /BEGIN CERTIFICATE REQUEST/.test(e.textContent) && e.textContent !== ${JSON.stringify(previous)}); return p ? p.textContent : (/Failed to generate CSR[^\\n]*/.exec(document.body.textContent) || [''])[0]; })()`, 120000);
    previous = String(pem || '');
    const isPem = /^-----BEGIN CERTIFICATE REQUEST-----/.test(String(pem || '').trim());
    check(`${keyType}: Generate shows a PEM certificate request, no error`, clicked && isPem, String(pem).slice(0, 200));
    if (!isPem) continue;
    const file = path.join(tmp, `${keyType}.pem`);
    fs.writeFileSync(file, pem.replace(/\r\n/g, '\n'));
    if (haveOpenssl) {
      const verify = spawnSync('openssl', ['req', '-in', file, '-noout', '-verify'], { encoding: 'utf8' });
      const text = spawnSync('openssl', ['req', '-in', file, '-noout', '-text', '-nameopt', 'RFC2253'], { encoding: 'utf8' }).stdout || '';
      const pub = spawnSync('openssl', ['req', '-in', file, '-noout', '-pubkey'], { encoding: 'utf8' }).stdout || '';
      const key = pub ? crypto.createPublicKey(pub) : null;
      const keyOk = key && key.asymmetricKeyType === expected.type && (expected.bits ? key.asymmetricKeyDetails.modulusLength === expected.bits : key.asymmetricKeyDetails.namedCurve === expected.curve);
      check(`${keyType}: openssl verifies the self-signature; the subject, the DNS names and the key are the ones asked for`,
        verify.status === 0 && /verify OK/i.test(verify.stdout + verify.stderr) && /Subject: CN=alpha\.example\.test,O=Synthetic Org/.test(text) && DOMAINS.every((d) => text.includes(`DNS:${d}`)) && keyOk,
        `${verify.status} ${(text.match(/Subject: .*/) || [''])[0]} ${key && key.asymmetricKeyType}`);
    }
  }
  check('no page error', app.errors.length === 0, app.errors.slice(0, 3).join(' | '));
} catch (error) {
  check('the test ran to its end', false, error.message);
} finally {
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
