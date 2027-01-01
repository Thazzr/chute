// What package-tizen.mjs changes on the way from dist/ to out/tizen/.

export const tizenConfig = (template, version) => template.replace('@VERSION@', version);

/**
 * The page with Samsung's `webapis` script before the app's own, and with the launch parameters on
 * its root element: a TV launch carries none (src/platform/tizen reads them).
 */
export function tizenHtml(html, params) {
  const attribute = JSON.stringify(params).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return html
    .replace('<html', () => `<html data-launch-params="${attribute}"`)
    .replace('<head>', () => '<head>\n    <script src="$WEBAPIS/webapis/webapis.js"></script>');
}
