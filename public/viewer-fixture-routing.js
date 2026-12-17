// Runtime imports are fixed at startup, so a sample that requires nodes
// must navigate when opened from the Needle loader.
export function fixtureNavigation(url, asset, useNodeRenderer) {
  if (useNodeRenderer || !['bounded-volume', 'materialx-displacement', 'webgpu'].includes(asset?.renderer)) return null;
  const target = new URL(url);
  target.searchParams.set('viewer', 'three');
  target.searchParams.set('render', 'nodes');
  return target.href;
}
