import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';

const loader = new EXRLoader();
self.onmessage = ({ data: { id, bytes } }) => {
  try {
    const { header, ...image } = loader.parse(bytes);
    self.postMessage({ id, image }, [image.data.buffer]);
  } catch (error) {
    self.postMessage({ id, error: String(error.message || error) });
  }
};
