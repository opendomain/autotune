# Dependencies, copied code and credits

## Libraries in js/vendor/

| Library | Version | License | SHA-256 |
|---|---|---|---|
| [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) (Geraint Luff) | 1.3.2 | [MIT](../js/vendor/signalsmith-stretch.LICENSE.txt) | `97530b11…7a46` |
| [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) (`dist/esnext/index.mjs`, mp3.wasm, ogg.wasm) | 0.7.0 | [MIT wrapper](../js/vendor/wasm-media-encoders.LICENSE.txt) | js `34782ed4…6adb`, mp3 `85e81719…eb9a`, ogg `cd1f5034…07ed` |
| [fflate](https://github.com/101arrowz/fflate) (browser ESM) | 0.8.4 | [MIT](../js/vendor/fflate.LICENSE.txt) | `5b481cfd…378c` |

The compiled encoders contain **LAME** (LGPL, https://lame.sourceforge.io) and **libvorbis/libogg** (BSD,
https://xiph.org). They are separate `.wasm` files that can be replaced. Their sources are available from those projects
and the build scripts from wasm-media-encoders. Check the LGPL terms before redistributing this in another product.

The FLAC encoder (js/flac.js) was written for this app.

## Code from opendomain/mixer

Revision `cb63a3def0bcab5f79ceb582bd4467ff77b0510f`, copied without changes:

| Upstream | Here | SHA-256 |
|---|---|---|
| js/knob.js | js/knob.js | `c9749f4aea03cc8caa580f914af2467f49714de887db287fc8329ed6b0a2877a` |
| js/wav.js | js/wav.js | `4229e150304be95b06432e0647beb25b5446e4d5ac2d227f098b48bbf1ab9334` |
| js/drop.js | js/drop.js | `78bb4517905de7cfc6ba0ac01d1a0c85eada6d3caead16541bd5b4d7e5a9fd37` |

The Mixer repository has no license file at that revision. It belongs to the same owner as this project.

## Songs

"[Free Music and Free Beer](https://ccmixter.org/files/admiralbob77/38104)" by Admiral Bob feat. SackJo22, © 2012,
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Original stems, renamed only.

"[A Spatial Voyage From A To B](https://ccmixter.org/files/Kamihamiha/39405)" by Kamihamiha, © 2012, a remix of
"[Spatial voyage from A to B](https://ccmixter.org/files/hansatom/35912)" by Hans Atom, © 2012. Both
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Original stems, renamed only.
