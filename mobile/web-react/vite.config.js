import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {createHash} from 'node:crypto';

// Two targets build from one source:
//
//   default       -> ../android/app/src/main/assets/www  (shipped in the APK)
//   --mode web    -> dist                                 (served by server.js)
//
// The WebView loads file:///android_asset/www/index.html, and ES modules are
// blocked by CORS on file://. So the APK build is one classic IIFE bundle, and
// the HTML is post-processed: stylesheet inlined, `type="module"` dropped, and
// the bundle referenced with a content hash (a file:// page caches ./assets/*.js
// by path, so a same-named rebuild could otherwise keep serving an older
// bundle). The web target is served over http, so it keeps Vite's normal module
// output and code splitting.
function webViewHtmlPlugin() {
  return {
    name: 'webview-html',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const cssAssets = Object.values(bundle).filter(
        item => item.type === 'asset' && item.fileName.endsWith('.css'),
      );
      const cssText = cssAssets.map(asset => String(asset.source)).join('\n');
      for (const asset of cssAssets) delete bundle[asset.fileName];

      const html = Object.values(bundle).find(
        item => item.type === 'asset' && item.fileName.endsWith('.html'),
      );
      if (!html) return;

      let out = String(html.source);
      if (cssText) out = out.replace('</head>', `<style>${cssText}</style></head>`);
      for (const chunk of Object.values(bundle).filter(item => item.type === 'chunk')) {
        const hash = createHash('sha256').update(chunk.code).digest('hex').slice(0, 12);
        out = out.replace(`./${chunk.fileName}`, `./${chunk.fileName}?v=${hash}`);
      }
      out = out
        .replace(/<script type="module"([^>]*)>/g, '<script$1 defer>')
        .replace(/ crossorigin/g, '');
      html.source = out;
    },
  };
}

export default defineConfig(({mode}) => {
  const isWeb = mode === 'web';

  return {
    plugins: isWeb ? [react()] : [react(), webViewHtmlPlugin()],
    base: './',
    build: {
      outDir: isWeb
        ? 'dist'
        : '../android/app/src/main/assets/www',
      emptyOutDir: true,
      target: isWeb ? 'es2020' : 'es2017',
      ...(isWeb
        ? {}
        : {
            // One chunk: a second file would be fetched as a module and fail on file://.
            rollupOptions: {
              output: {
                format: 'iife',
                inlineDynamicImports: true,
              },
            },
          }),
    },
  };
});