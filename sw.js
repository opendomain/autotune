// Keeps the app itself, so that it opens without a connection. Change VERSION whenever a file of the app changes.
// A new version waits until every tab of the old one is closed, so it never interrupts a recording.
const VERSION = 'autotune-shell-v2';
const SHELL = [
  './', 'index.html', 'styles.css', 'songs.json', 'icon.svg', 'manifest.webmanifest',
  ...['app', 'archive', 'comp', 'drop', 'dsp', 'dsp-worker', 'editor', 'engine', 'export', 'flac', 'keyspeed', 'knob', 'lyrics', 'panels',
    'practice', 'project', 'rack', 'record', 'recorder-worklet', 'render', 'render-worker', 'score', 'state', 'store', 'targets', 'wav',
    'vendor/fflate', 'vendor/signalsmith-stretch', 'vendor/wasm-media-encoders'].map(name => `js/${name}.js`),
  'js/vendor/mp3.wasm', 'js/vendor/ogg.wasm',
];

self.addEventListener('install', event => event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(names => Promise.all(
  names.filter(n => n.startsWith('autotune-shell-') && n !== VERSION).map(n => caches.delete(n))))));
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith(caches.match(request, { ignoreSearch: request.mode === 'navigate' }).then(hit => hit ?? fetch(request)));
});
