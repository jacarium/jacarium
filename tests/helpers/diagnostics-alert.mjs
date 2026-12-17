/**
 * A Diagnostics page's message box, as the frame tests read it.
 *
 * A page in the Diagnostics frame (the Log Viewer, the Histogram) does not show its showAlert() itself: the frame is
 * as tall as its content, so a fixed box in it is centred in the whole page and dims the frame only. The frame asks
 * the app (window.diagnosticsAlert), which shows its own dialog over the window (src/components/DiagnosticsPage.jsx,
 * the shared ConfirmationModal as an alert). These read and close that dialog, from the frame's handle.
 *
 *   alertState(frame)   { modal, alert, alertText }: open or not, the title, the message ('' when closed)
 *   closeAlert(frame)   OK clicked, if the dialog is open; waits until it is gone
 *   alertBox(frame)     where it lies: { view: [w, h], backdrop, panel, ok: rects [x, y, w, h], okOnTop, okFocused,
 *                       role, ariaModal, label, scrollY } - null when closed
 */
const pageOf = (frame) => (typeof frame.page === 'function' ? frame.page() : frame);

export async function alertState(frame) {
  return pageOf(frame).evaluate(() => {
    const d = document.querySelector('[data-testid="confirmation-modal"]');
    const text = d && d.querySelector('[data-testid="diagnostics-alert-message"]');
    return { modal: !!text, alert: text ? (d.querySelector('h3') || {}).textContent.trim() : '', alertText: text ? text.textContent.trim() : '' };
  });
}

export async function closeAlert(frame) {
  const page = pageOf(frame);
  await page.evaluate(() => { const b = document.querySelector('[data-testid="confirmation-modal"] [data-testid="confirm-ok"]'); if (b) b.click(); });
  await page.waitForFunction(() => !document.querySelector('[data-testid="confirmation-modal"]'), null, { timeout: 5000 }).catch(() => {});
}

export async function alertBox(frame) {
  return pageOf(frame).evaluate(() => {
    const panel = document.querySelector('[data-testid="confirmation-modal"]');
    if (!panel) return null;
    const ok = panel.querySelector('[data-testid="confirm-ok"]');
    const rect = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 10) / 10); };
    const o = ok.getBoundingClientRect();
    const hit = document.elementFromPoint(o.left + o.width / 2, o.top + o.height / 2);
    return {
      view: [window.innerWidth, window.innerHeight], backdrop: rect(panel.parentElement), panel: rect(panel), ok: rect(ok),
      okOnTop: hit === ok || ok.contains(hit), okFocused: document.activeElement === ok,
      role: panel.getAttribute('role'), ariaModal: panel.getAttribute('aria-modal'), label: panel.getAttribute('aria-label'), scrollY: window.scrollY,
    };
  });
}
