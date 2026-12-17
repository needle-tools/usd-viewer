// Compare the whole document with only the GPU uniform values masked.
// Graph changes, texture and sampler edits, and compile-time inputs still rebuild.
export function trackMaterialXUniforms(xml, document, uniforms) {
  const parse = text => new DOMParser().parseFromString(text, 'application/xml').documentElement;
  const template = parse(xml);
  const bindings = [];
  for (const [path, uniform] of Object.entries(uniforms)) {
    const input = document.getMaterialXNode(path);
    if (!input?.nodeXML.hasAttribute('value')) continue;
    const indices = [];
    for (let element = input.nodeXML; element.parentElement; element = element.parentElement) {
      indices.unshift(Array.prototype.indexOf.call(element.parentElement.children, element));
    }
    bindings.push({indices, input, uniform});
  }
  const locate = (root, indices) => indices.reduce((element, index) => element?.children[index], root);
  for (const {indices} of bindings) locate(template, indices).removeAttribute('value');

  let current = xml;
  return next => {
    if (next === current) return () => {};
    const candidate = parse(next);
    const values = [];
    for (const {indices, input} of bindings) {
      const element = locate(candidate, indices);
      if (!element?.hasAttribute('value')) return null;
      values.push(input.getUniformValue(element.getAttribute('value')));
      element.removeAttribute('value');
    }
    if (!template.isEqualNode(candidate)) return null;
    return () => {
      for (const [index, {uniform}] of bindings.entries()) {
        const value = values[index];
        if (typeof value === 'number') uniform.value = value;
        else uniform.value.copy(value);
      }
      current = next;
    };
  };
}

export const materialXUniformUpdates = new WeakMap();
