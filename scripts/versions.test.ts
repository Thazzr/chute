import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest runs from the repo root; jsdom replaces URL, so no import.meta.url file URLs here.
const readText = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf-8');
const read = (path: string) => JSON.parse(readText(path)) as Record<string, unknown>;

describe('package metadata', () => {
  it('keeps appinfo.json and package.json on the same version', () => {
    expect(read('public/appinfo.json').version).toBe(read('package.json').version);
  });

  it('uses the app id io.github.thazzr.chute', () => {
    expect(read('public/appinfo.json').id).toBe('io.github.thazzr.chute');
  });

  it('names the same app id in appinfo, service, service client and deploy script', () => {
    const appId = read('public/appinfo.json').id as string;
    const services = read('service/services.json') as {
      id: string;
      services: { name: string }[];
    };
    const capture = (path: string, pattern: RegExp) => pattern.exec(readText(path))?.[1];
    expect(read('service/package.json').name).toBe(`${appId}.service`);
    expect(services.id).toBe(`${appId}.service`);
    expect(services.services.map((s) => s.name)).toEqual([`${appId}.service`]);
    expect(capture('src/platform/webos/serviceFetch.ts', /APP_ID = '([^']+)'/)).toBe(appId);
    expect(capture('scripts/tv-deploy.mjs', /const appId = '([^']+)'/)).toBe(appId);
  });
});
