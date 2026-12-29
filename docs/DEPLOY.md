# Deployment and offline use

GitHub Pages serves the root of `main` (**Settings → Pages → Deploy from a branch**). Pushing to `main` publishes.
URLs are relative, so a subfolder works. Any static https host that serves `.js` and `.wasm` with their usual types will do.

The service worker keeps the app after the first visit. Songs are kept only after **Save for offline**.
**Change `VERSION` in sw.js whenever an app file changes**, or visitors keep the old files. A new version waits until
all tabs of the old one are closed, so it never interrupts a recording.
