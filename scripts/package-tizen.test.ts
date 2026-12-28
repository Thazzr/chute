import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tizenConfig, tizenHtml } from './package-tizen-lib.mjs';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf-8');

describe('the Tizen package', () => {
  it('gives config.xml the version, under ids Tizen accepts', () => {
    const xml = tizenConfig(read('tizen/config.xml'), '1.2.3');
    expect(xml).toMatch(/<widget [^>]*\bversion="1\.2\.3"/);
    // The package id has exactly ten letters and digits, and the application id starts with it.
    expect(xml).toMatch(/ id="([0-9a-zA-Z]{10})\.Chute" package="\1"/);
  });

  it('loads webapis before the app and carries the launch parameters', () => {
    const html = tizenHtml(read('index.html'), { server: 'https://a.test/?b&c', probe: true });
    expect(html).toContain(
      '<html data-launch-params="{&quot;server&quot;:&quot;https://a.test/?b&amp;c&quot;,&quot;probe&quot;:true}"',
    );
    const first = html.indexOf('<script');
    expect(html.indexOf('<script src="$WEBAPIS/webapis/webapis.js"></script>')).toBe(first);
  });
});
