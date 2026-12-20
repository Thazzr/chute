import { describe, expect, it } from 'vitest';
import {
  checkDistFiles,
  checkHtml,
  checkNoServiceTests,
  checkServiceIds,
  checkIcons,
  checkSplash,
  checkVersions,
  serviceSourceFiles,
} from './bundle-checks.mjs';

const goodHtml =
  '<html><head><script defer src="./assets/index-a.js"></script>' +
  '<link rel="stylesheet" href="./assets/index-a.css"></head><body></body></html>';

describe('checkHtml', () => {
  it('accepts a classic deferred script with relative paths', () => {
    expect(checkHtml(goodHtml)).toEqual([]);
  });

  it('accepts a relative img and an img with a data URL', () => {
    const relative = goodHtml.replace('</body>', '<img src="./boot-stroke.png" alt=""></body>');
    const data = goodHtml.replace(
      '</body>',
      '<img alt="" src="data:image/png;base64,AAAA"></body>',
    );
    expect(checkHtml(relative)).toEqual([]);
    expect(checkHtml(data)).toEqual([]);
  });

  it.each(['/boot-stroke.png', 'file:///boot-stroke.png', 'https://cdn.example/a.png'])(
    'rejects the img src %s',
    (src) => {
      const html = goodHtml.replace('</body>', `<img src="${src}" alt=""></body>`);
      expect(checkHtml(html).join('\n')).toContain(`img src "${src}"`);
    },
  );

  it('rejects an absolute img src in single quotes', () => {
    const html = goodHtml.replace('</body>', "<img src='/x.png' alt=''></body>");
    expect(checkHtml(html).join('\n')).toContain('img src "/x.png"');
  });

  it('rejects type="module"', () => {
    const html = goodHtml.replace('<script defer', '<script type="module" defer');
    expect(checkHtml(html).join('\n')).toContain('type="module"');
  });

  it('rejects crossorigin', () => {
    const html = goodHtml.replace('<link ', '<link crossorigin ');
    expect(checkHtml(html).join('\n')).toContain('crossorigin');
  });

  it('rejects absolute and remote script/link references', () => {
    const absoluteScript = goodHtml.replace('"./assets/index-a.js"', '"/assets/index-a.js"');
    const absoluteLink = goodHtml.replace('"./assets/index-a.css"', '"/assets/a.css"');
    const remoteScript = goodHtml.replace('"./assets/index-a.js"', '"https://cdn.example/a.js"');
    expect(checkHtml(absoluteScript)).toHaveLength(1);
    expect(checkHtml(absoluteLink)).toHaveLength(1);
    expect(checkHtml(remoteScript)).toHaveLength(1);
  });

  it('rejects a script without defer', () => {
    const html = goodHtml.replace('<script defer', '<script');
    expect(checkHtml(html).join('\n')).toContain('defer');
  });
});

describe('checkDistFiles', () => {
  const files = [
    'index.html',
    'appinfo.json',
    'icon.png',
    'largeIcon.png',
    'splash.png',
    'boot-stroke.png',
    'boot-cover.png',
    'assets/index-a.js',
  ];

  it('accepts a complete dist with one js file', () => {
    expect(checkDistFiles(files)).toEqual([]);
  });

  it.each(['appinfo.json', 'icon.png', 'largeIcon.png', 'boot-stroke.png', 'boot-cover.png'])(
    'reports missing %s',
    (missing) => {
      expect(checkDistFiles(files.filter((f) => f !== missing)).join('\n')).toContain(missing);
    },
  );

  it('rejects additional js chunks', () => {
    expect(checkDistFiles([...files, 'assets/chunk-b.js']).join('\n')).toContain('exactly one');
  });

  it('rejects a dist without any js file', () => {
    const withoutJs = files.filter((f) => !f.endsWith('.js'));
    expect(checkDistFiles(withoutJs).join('\n')).toContain('exactly one');
  });
});

describe('checkVersions', () => {
  it('accepts equal versions', () => {
    expect(checkVersions('0.0.1', '0.0.1')).toEqual([]);
  });

  it('rejects differing versions', () => {
    expect(checkVersions('0.0.2', '0.0.1').join('\n')).toContain('0.0.2');
  });
});

describe('checkServiceIds', () => {
  const services = {
    id: 'io.example.app.service',
    services: [{ name: 'io.example.app.service' }],
  };
  const pkg = { name: 'io.example.app.service' };

  it('accepts matching ids', () => {
    expect(checkServiceIds('io.example.app', services, pkg)).toEqual([]);
  });

  it('rejects a services.json id that differs from the app id', () => {
    expect(checkServiceIds('io.example.other', services, pkg).join('\n')).toContain(
      'services.json id',
    );
  });

  it('rejects a wrong service name', () => {
    const wrong = { ...services, services: [{ name: 'io.example.app.other' }] };
    expect(checkServiceIds('io.example.app', wrong, pkg).join('\n')).toContain('service names');
  });

  it('rejects a missing service entry', () => {
    const none = { ...services, services: [] };
    expect(checkServiceIds('io.example.app', none, pkg).join('\n')).toContain('service names');
  });

  it('rejects a package.json name that differs', () => {
    const wrong = { name: 'io.example.app' };
    expect(checkServiceIds('io.example.app', services, wrong).join('\n')).toContain(
      'package.json name',
    );
  });
});

describe('serviceSourceFiles', () => {
  it('keeps service js files and drops tests and non-js files', () => {
    expect(
      serviceSourceFiles([
        'index.js',
        'proxy.js',
        'proxy.test.js',
        'proxy.test.ts',
        'services.json',
      ]),
    ).toEqual(['index.js', 'proxy.js']);
  });
});

describe('checkNoServiceTests', () => {
  it('accepts a service folder without tests', () => {
    expect(checkNoServiceTests(['index.js', 'proxy.js', 'services.json'])).toEqual([]);
  });

  it.each(['proxy.test.ts', 'proxy.test.js', 'proxy.spec.js', 'lib/a.spec.ts'])(
    'rejects %s',
    (name) => {
      expect(checkNoServiceTests(['index.js', name]).join('\n')).toContain(name);
    },
  );
});

describe('checkSplash', () => {
  function png(width: number, height: number, signature = '89504e470d0a1a0a'): Buffer {
    const header = Buffer.alloc(24);
    Buffer.from(signature, 'hex').copy(header);
    header.writeUInt32BE(width, 16);
    header.writeUInt32BE(height, 20);
    return header;
  }
  const read = (name: string) => (name === 'splash.png' ? png(1920, 1080) : Buffer.alloc(0));

  it('accepts a 1920x1080 PNG named by appinfo.json', () => {
    expect(checkSplash({ splashBackground: 'splash.png' }, ['splash.png'], read)).toEqual([]);
  });

  it('rejects an appinfo.json without splashBackground', () => {
    expect(checkSplash({}, ['splash.png'], read).join('\n')).toContain('no splashBackground');
  });

  it('rejects a splashBackground that is not in dist', () => {
    expect(
      checkSplash({ splashBackground: 'splash.png' }, ['icon.png'], read).join('\n'),
    ).toContain('not in dist');
  });

  it('rejects a file that is not a PNG', () => {
    const jpeg = () => png(1920, 1080, 'ffd8ffe000104a46');
    expect(
      checkSplash({ splashBackground: 'splash.png' }, ['splash.png'], jpeg).join('\n'),
    ).toContain('not a PNG');
  });

  it('rejects a file cut off before the size without throwing', () => {
    const cut = () => png(1920, 1080).subarray(0, 12);
    expect(
      checkSplash({ splashBackground: 'splash.png' }, ['splash.png'], cut).join('\n'),
    ).toContain('not a PNG');
  });

  it.each([
    [1920, 720],
    [1280, 1080],
  ])('rejects a %ix%i PNG', (width, height) => {
    const wrong = () => png(width!, height!);
    expect(
      checkSplash({ splashBackground: 'splash.png' }, ['splash.png'], wrong).join('\n'),
    ).toContain('must be 1920x1080');
  });

  it('rejects a PNG of another size', () => {
    const small = () => png(1280, 720);
    expect(
      checkSplash({ splashBackground: 'splash.png' }, ['splash.png'], small).join('\n'),
    ).toContain('1280x720');
  });
});

describe('checkIcons', () => {
  function png(width: number, height: number, signature = '89504e470d0a1a0a'): Buffer {
    const header = Buffer.alloc(24);
    Buffer.from(signature, 'hex').copy(header);
    header.writeUInt32BE(width, 16);
    header.writeUInt32BE(height, 20);
    return header;
  }
  const appinfo = { icon: 'icon.png', largeIcon: 'largeIcon.png' };
  const files = ['icon.png', 'largeIcon.png'];
  const read = (name: string) => (name === 'icon.png' ? png(80, 80) : png(130, 130));

  it('accepts an 80x80 icon and a 130x130 largeIcon', () => {
    expect(checkIcons(appinfo, files, read)).toEqual([]);
  });

  it('rejects an icon of the wrong width', () => {
    const wide = (name: string) => (name === 'icon.png' ? png(81, 80) : png(130, 130));
    expect(checkIcons(appinfo, files, wide)).toEqual([
      'icon "icon.png" is 81x80, it must be 80x80',
    ]);
  });

  it('rejects a largeIcon of the wrong height', () => {
    const tall = (name: string) => (name === 'icon.png' ? png(80, 80) : png(130, 131));
    expect(checkIcons(appinfo, files, tall)).toEqual([
      'largeIcon "largeIcon.png" is 130x131, it must be 130x130',
    ]);
  });

  it('rejects a file that is not a PNG', () => {
    const jpeg = (name: string) =>
      name === 'icon.png' ? png(80, 80, 'ffd8ffe000104a46') : png(130, 130);
    expect(checkIcons(appinfo, files, jpeg)).toEqual(['icon "icon.png" is not a PNG']);
  });

  it('rejects an icon that is not in dist', () => {
    expect(checkIcons(appinfo, ['largeIcon.png'], read)).toEqual([
      'icon "icon.png" is not in dist',
    ]);
  });

  it('rejects an appinfo.json without icon', () => {
    expect(checkIcons({ largeIcon: 'largeIcon.png' }, files, read)).toEqual([
      'appinfo.json has no icon',
    ]);
  });

  it('rejects an appinfo.json without largeIcon', () => {
    expect(checkIcons({ icon: 'icon.png' }, files, read)).toEqual([
      'appinfo.json has no largeIcon',
    ]);
  });

  it('rejects the 80x80 picture given as largeIcon', () => {
    const same = { icon: 'icon.png', largeIcon: 'icon.png' };
    expect(checkIcons(same, ['icon.png'], read)).toEqual([
      'largeIcon "icon.png" is 80x80, it must be 130x130',
    ]);
  });
});
