// The pending-update count on the app icon (NOV-149). The count is the one the
// Downloads & Updates badge shows; the shell puts it on the Dock tile (macOS)
// or, as Windows has no text badge, shows the overlay drawn here on the
// taskbar button.

// The text of the Windows overlay: none at zero; "9+" from 10, as two digits
// do not fit 16 px (the catalog has 10 apps, so no more is ever needed).
export function overlayText(count) {
  if (!(count > 0)) return null;
  return count > 9 ? "9+" : String(count);
}

// The overlay as size × size RGBA bytes (a red disc with white text), or null
// at zero. Needs a canvas, so it only runs in the webview.
export function drawOverlay(count, size) {
  const text = overlayText(count);
  if (!text) return null;
  const g = new OffscreenCanvas(size, size).getContext("2d");
  g.fillStyle = "#d13438";
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#fff";
  g.font = `bold ${Math.round(size * (text.length > 1 ? 0.6 : 0.75))}px "Segoe UI", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, size / 2, size / 2 + size * 0.04);
  return Array.from(g.getImageData(0, 0, size, size).data);
}

// Keeps the icon badge in step with the count. Nothing is sent before ready()
// (first paint and the first check of installed apps and versions are over),
// a count already shown is not sent again, and resend() sends it anyway (the
// window came back). A refused send is reported and tried again next time.
export function createBadgeSync({ send, onError }) {
  let count = 0;
  let ready = false;
  let sent = null;
  const push = () => {
    const pushed = (sent = count);
    const failed = (error) => {
      if (sent === pushed) sent = null; // Not shown: the next show tries again.
      onError(error);
    };
    try {
      Promise.resolve(send(pushed)).catch(failed);
    } catch (error) {
      failed(error);
    }
  };
  return {
    show(next) {
      count = next;
      if (ready && count !== sent) push();
    },
    ready() {
      ready = true;
      push();
    },
    resend() {
      if (ready) push();
    },
  };
}
