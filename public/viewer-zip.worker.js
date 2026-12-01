import {unzipSync} from './usd/vendor/fflate/fflate.js';

self.onmessage = async ({data: archive}) => {
  try {
    const paths = new Set();
    const entries = unzipSync(new Uint8Array(await archive.arrayBuffer()), {
      filter({name}) {
        const path = name.replaceAll('\\', '/');
        if (path.endsWith('/') || path.startsWith('__MACOSX/')) return false;
        const parts = path.split('/');
        if (/^[A-Za-z]:/.test(path) || parts.some(part => !part || part === '.' || part === '..' || part.includes('\0'))) {
          throw new Error('The ZIP contains an invalid file path.');
        }
        if (paths.has(path)) throw new Error('The ZIP contains duplicate file paths.');
        paths.add(path);
        return true;
      },
    });
    const files = Object.entries(entries).map(([name, bytes]) => {
      const path = name.replaceAll('\\', '/');
      return {path, file: new File([bytes], path.split('/').pop())};
    });
    self.postMessage({files});
  } catch (error) {
    self.postMessage({error: error.message || 'Invalid ZIP archive.'});
  }
};
