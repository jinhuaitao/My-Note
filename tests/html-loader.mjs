import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/**
 * 让 Node 把 src/views/*.html 当作「文本模块」导入：
 *   import appHtml from './views/app.html'  →  export default "<!DOCTYPE html>…"
 * 与 wrangler.jsonc 里的 Text 规则保持一致，测试无需额外构建。
 */
export async function load(url, context, nextLoad) {
  if (url.endsWith('.html')) {
    const source = await readFile(fileURLToPath(url), 'utf8');
    return {
      format: 'module',
      source: 'export default ' + JSON.stringify(source) + ';',
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
