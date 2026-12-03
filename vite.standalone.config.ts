import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function inlineMonolithHtmlPlugin(): Plugin {
  return {
    name: 'velodocs-inline-monolith',
    apply: 'build',
    enforce: 'post',
    writeBundle(_options, bundle) {
      let htmlSource = '';
      const cssParts: string[] = [];
      const jsParts: string[] = [];

      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === 'asset') {
          if (fileName.endsWith('.html')) {
            htmlSource = String(item.source);
          } else if (fileName.endsWith('.css')) {
            cssParts.push(String(item.source));
          }
        } else if (item.type === 'chunk' && fileName.endsWith('.js')) {
          jsParts.push(item.code);
        }
      }

      if (!htmlSource) {
        throw new Error('standalone.html output asset was not generated.');
      }

      // Remove Vite-emitted local stylesheet and module script tags
      let outputHtml = htmlSource.replace(
        /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'](?!https?:)[^"']*["'][^>]*>/gi,
        ''
      );
      outputHtml = outputHtml.replace(
        /<script\b[^>]*type=["']module["'][^>]*src=["'](?!https?:)[^"']*["'][^>]*>\s*<\/script>/gi,
        ''
      );

      if (cssParts.length > 0) {
        const combinedCss = cssParts.join('\n').replace(/<\/style/gi, '<\\/style');
        const styleTag = `<style>\n${combinedCss}\n</style>`;
        const headCloseIdx = outputHtml.lastIndexOf('</head>');
        if (headCloseIdx !== -1) {
          outputHtml =
            outputHtml.slice(0, headCloseIdx) +
            styleTag +
            '\n  ' +
            outputHtml.slice(headCloseIdx);
        }
      }

      if (jsParts.length > 0) {
        const combinedJs = jsParts.join('\n').replace(/<\/script/gi, '<\\/script');
        if (combinedJs.includes('__VITE_PRELOAD__')) {
          throw new Error('Unresolved Vite preload marker found in standalone bundle.');
        }
        const scriptTag = `<script type="module">\n${combinedJs}\n</script>`;
        const bodyCloseIdx = outputHtml.lastIndexOf('</body>');
        if (bodyCloseIdx !== -1) {
          outputHtml =
            outputHtml.slice(0, bodyCloseIdx) +
            scriptTag +
            '\n  ' +
            outputHtml.slice(bodyCloseIdx);
        } else {
          outputHtml += '\n' + scriptTag;
        }
      }

      const outFile = path.resolve(
        import.meta.dirname,
        'public',
        'velodocs-monolith-template.txt'
      );
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, outputHtml, 'utf8');
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [react(), tailwindcss(), inlineMonolithHtmlPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      outDir: '.vite-standalone-tmp',
      emptyOutDir: true,
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      rollupOptions: {
        input: path.resolve(import.meta.dirname, 'standalone.html'),
        output: {
          codeSplitting: false,
        },
      },
    },
  };
});
