/**
 * Single browser printing helper used by every receipt/label print button.
 *
 * The document is rendered into a real, laid-out off-screen iframe and printed
 * with the browser's native window.print() call. This uses the same Chrome /
 * Windows print dialog on localhost and on the deployed site, so the installed
 * printer list (for example a Windows POS-58 driver) is always provided by the
 * operating system and can never be hardcoded by the website.
 */
let activePrintFrame: HTMLIFrameElement | null = null;

function removeFrame(iframe: HTMLIFrameElement): void {
  try {
    iframe.remove();
  } catch {
    /* ignore */
  }
  if (activePrintFrame === iframe) {
    activePrintFrame = null;
  }
}

function waitForPrintAssets(doc: Document): Promise<void> {
  const fontsReady =
    doc.fonts && typeof doc.fonts.ready?.then === 'function'
      ? doc.fonts.ready.then(
          () => undefined,
          () => undefined,
        )
      : Promise.resolve();

  const pendingImages = Array.from(doc.images ?? []).filter((img) => !img.complete);
  const imagesReady = Promise.all(
    pendingImages.map(
      (img) =>
        new Promise<void>((resolve) => {
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        }),
    ),
  ).then(() => undefined);

  return Promise.all([fontsReady, imagesReady]).then(() => undefined);
}

export function printHtmlDocument(html: string, title = 'Print Receipt'): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      reject(new Error('Printing is only available in the browser.'));
      return;
    }

    if (activePrintFrame) {
      removeFrame(activePrintFrame);
    }

    const iframe = document.createElement('iframe');
    iframe.title = title;
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('tabindex', '-1');
    // Real dimensions keep Chrome's print layout engine working normally; it is
    // only moved off-screen for display. Avoid display:none / 0x0 dimensions.
    iframe.style.cssText =
      'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0;opacity:0;pointer-events:none;';
    document.body.appendChild(iframe);
    activePrintFrame = iframe;

    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win || !doc) {
      removeFrame(iframe);
      reject(new Error('Could not open the system print view.'));
      return;
    }

    let settled = false;
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      removeFrame(iframe);
      reject(new Error(message));
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      const frame = iframe;
      window.setTimeout(() => removeFrame(frame), 60000);
      resolve();
    };

    const triggerPrint = () => {
      if (settled) return;
      try {
        win.focus();
        if (typeof win.print !== 'function') {
          fail('This browser does not support printing.');
          return;
        }
        win.print();
        succeed();
      } catch (err) {
        fail(err instanceof Error ? err.message : 'Unable to open the print dialog.');
      }
    };

    try {
      doc.open();
      doc.write(html);
      doc.close();
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not prepare the document for printing.');
      return;
    }

    void waitForPrintAssets(doc).then(() => {
      window.setTimeout(triggerPrint, 60);
    });
  });
}
