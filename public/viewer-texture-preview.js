// Files can display these source textures without adding them to the active scene.
import {CompressedTexture, LinearFilter, RGBAFormat, RGB_ETC1_Format, RGB_ETC2_Format, RGB_S3TC_DXT1_Format, RGBA_S3TC_DXT1_Format, WebGLRenderer} from 'three';

function rgbaCanvas({data,width,height}) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const bytes = new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength);
  canvas.getContext('2d').putImageData(new ImageData(bytes,width,height),0,0);
  return canvas;
}

export async function texturePreview(blob, extension) {
  const buffer = await blob.arrayBuffer();
  if (extension === 'tga') {
    const {TGALoader} = await import('three/addons/loaders/TGALoader.js');
    return rgbaCanvas(new TGALoader().parse(buffer));
  }
  const {DDSLoader} = await import('three/addons/loaders/DDSLoader.js');
  const {format,mipmaps} = new DDSLoader().parse(buffer,false);
  const mip = mipmaps[0];
  if (!mip) throw new Error('Unsupported DDS pixel format.');
  if (format === RGBAFormat) return rgbaCanvas(mip);

  const {decompress} = await import('three/addons/utils/WebGLTextureUtils.js');
  const renderer = new WebGLRenderer({alpha:true,premultipliedAlpha:false});
  // Legacy DXT1 files signal one-bit transparency in the DDS pixel format flags.
  const hasAlpha = (new DataView(buffer).getUint32(80,true) & 1) !== 0;
  const gpuFormat = format === RGB_S3TC_DXT1_Format && hasAlpha ? RGBA_S3TC_DXT1_Format
    : format === RGB_ETC1_Format ? RGB_ETC2_Format : format;
  const texture = new CompressedTexture([mip],mip.width,mip.height,gpuFormat);
  try {
    const gl = renderer.getContext();
    for (const extension of ['WEBGL_compressed_texture_s3tc','EXT_texture_compression_bptc','WEBGL_compressed_texture_etc']) gl.getExtension(extension);
    if (!gl.getParameter(gl.COMPRESSED_TEXTURE_FORMATS).includes(gpuFormat)) {
      throw new Error('This device cannot preview this DDS compression format.');
    }
    texture.minFilter = texture.magFilter = LinearFilter;
    texture.needsUpdate = true;
    const decoded = decompress(texture,Infinity,renderer);
    // DDS stores the top row first. The GPU blit reads row zero at the bottom.
    const canvas = document.createElement('canvas');
    canvas.width = mip.width; canvas.height = mip.height;
    const context = canvas.getContext('2d');
    context.translate(0,canvas.height); context.scale(1,-1); context.drawImage(decoded.image,0,0);
    decoded.dispose();
    return canvas;
  } finally {
    texture.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }
}
