/** Decode one EXR at a time and transfer its pixels back without copying them. */
export function createExrTextureDecoder(url) {
  const worker = new Worker(url, { type: 'module' });
  const pending = new Map();
  let nextId = 0;
  let failure;

  function close(error) {
    if (failure) return;
    failure = error;
    worker.terminate();
    for (const task of pending.values()) task.reject(error);
    pending.clear();
  }

  worker.onmessage = ({ data: { id, image, error } }) => {
    const task = pending.get(id);
    if (!task) return;
    pending.delete(id);
    if (error) task.reject(new Error(error));
    else task.resolve(image);
  };
  worker.onerror = event => {
    event.preventDefault();
    close(new Error(event.message || 'EXR texture worker failed.'));
  };

  return {
    decode(source) {
      if (failure) return Promise.reject(failure);
      // The input can be a view into OpenUSD's filesystem or the browser cache.
      const { buffer: bytes } = new Uint8Array(source);
      const id = nextId++;
      return new Promise((resolve, reject) => {
        worker.postMessage({ id, bytes }, [bytes]);
        pending.set(id, { resolve, reject });
      });
    },
    dispose() { close(new DOMException('Texture registry disposed', 'AbortError')); },
  };
}
