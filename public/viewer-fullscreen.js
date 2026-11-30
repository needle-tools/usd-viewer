import { viewerIcon } from './usd/viewer/icons.js';

export function fullscreenButton(target, name, beforeEnter) {
  const button = document.createElement('button');
  button.className = 'usd-icon-button';
  button.type = 'button';
  button.hidden = !target.requestFullscreen;
  button.append(viewerIcon('fullscreen'));
  function update() {
    const active = target.matches(':fullscreen');
    button.setAttribute('aria-pressed', String(active));
    button.title = active ? 'Exit fullscreen' : name + ' fullscreen';
    button.setAttribute('aria-label', button.title);
  }
  button.onclick = async () => {
    try {
      if (target.ownerDocument.fullscreenElement === target) await target.ownerDocument.exitFullscreen();
      else { beforeEnter?.(); await target.requestFullscreen(); }
    } catch (error) { console.warn('Could not switch fullscreen', error); }
  };
  target.addEventListener('fullscreenchange', update);
  update();
  return button;
}

// Classify against the docked viewport before the browser resizes it. A group
// sharing the viewport's tab strip remains available from its top edge.
function nearestEdge(group, viewport) {
  const dx = (group.left + group.right - viewport.left - viewport.right) / (group.width + viewport.width || 1);
  const dy = (group.top + group.bottom - viewport.top - viewport.bottom) / (group.height + viewport.height || 1);
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy > 0 ? 'bottom' : 'top';
}

export function mountViewportFullscreen(host, {groups, showPanel, restorePanel, changed}) {
  const controls = document.createElement('div');
  controls.className = 'usd-fullscreen-drawers';
  host.append(controls);
  let layout, selected, activeDrawer, searchSlot;
  const sizes = new Map(), dockSizes = new Map();
  function snapshot() {
    layout = new Map(); dockSizes.clear();
    const entries = groups(), center = entries.find(group => group.panels.some(panel => panel.id === 'viewport'));
    if (!center) return;
    for (const group of entries) {
      const panels = group.panels.filter(panel => panel.id !== 'viewport');
      if (!panels.length) continue;
      const side = group === center ? 'top' : nearestEdge(group.element.getBoundingClientRect(), center.element.getBoundingClientRect());
      if (group !== center) {
        const bounds = group.element.getBoundingClientRect();
        for (const panel of panels) dockSizes.set(panel.id, side === 'left' || side === 'right' ? bounds.width : bounds.height);
      }
      if (!layout.has(side)) layout.set(side, []);
      layout.get(side).push(...panels);
    }
  }
  function close() {
    if (!selected) return;
    const id = selected;
    selected = searchSlot = null;
    activeDrawer.dataset.open = 'false';
    activeDrawer.querySelector('button').setAttribute('aria-expanded','false');
    activeDrawer = null;
    restorePanel(id);
    changed();
  }
  function drawer(side, panels) {
    const section = document.createElement('section'), handle = document.createElement('button');
    section.className = 'usd-fullscreen-edge';
    section.dataset.side = side;
    handle.type = 'button';
    handle.className = 'usd-edge-handle';
    handle.title = panels.map(panel => panel.title).join(', ');
    handle.setAttribute('aria-label', 'Show ' + side + ' panels');
    handle.setAttribute('aria-expanded', 'false');
    const surface = document.createElement('div'), header = document.createElement('div'), body = document.createElement('div');
    surface.className = 'usd-edge-surface';
    header.className = 'usd-edge-header';
    body.className = 'usd-edge-body';
    const divider = document.createElement('div');
    const vertical = side === 'left' || side === 'right';
    const direction = side === 'right' || side === 'bottom' ? -1 : 1;
    const dimension = vertical ? 'width' : 'height';
    const coordinate = vertical ? 'clientX' : 'clientY';
    divider.className = 'usd-edge-divider'; divider.tabIndex = 0;
    divider.setAttribute('role','separator');
    divider.setAttribute('aria-orientation',vertical ? 'vertical' : 'horizontal');
    let dragStart;
    const size = () => Math.round(surface.getBoundingClientRect()[dimension]);
    const maximum = () => Math.floor((vertical ? host.clientWidth : host.clientHeight) * .85);
    const minimum = () => Math.min(vertical ? 160 : 64, maximum());
    function updateDivider() {
      divider.setAttribute('aria-valuemin',String(minimum()));
      divider.setAttribute('aria-valuemax',String(maximum()));
      divider.setAttribute('aria-valuenow',String(size()));
    }
    function setSize(pixels) {
      const value = Math.max(minimum(),Math.min(maximum(),pixels));
      sizes.set(dimension + selected,value);
      surface.style.setProperty('--usd-edge-size',value + 'px');
      updateDivider();
    }
    divider.onpointerdown = event => {
      if (event.button !== 0 || dragStart) return;
      event.preventDefault(); divider.focus({preventScroll:true});
      divider.setPointerCapture(event.pointerId);
      dragStart = {id:event.pointerId, at:event[coordinate], size:size()};
    };
    divider.onpointermove = event => {
      if (dragStart?.id === event.pointerId) setSize(dragStart.size + direction * (event[coordinate] - dragStart.at));
    };
    divider.onlostpointercapture = () => { dragStart = null; };
    divider.onkeydown = event => {
      const arrows = vertical ? ['ArrowLeft','ArrowRight'] : ['ArrowUp','ArrowDown'];
      if (event.key === 'Home') setSize(minimum());
      else if (event.key === 'End') setSize(maximum());
      else if (arrows.includes(event.key)) setSize(size() + direction * (event.key === arrows[0] ? -1 : 1) * (event.shiftKey ? 40 : 10));
      else return;
      event.preventDefault(); event.stopPropagation();
    };
    function open(panel) {
      if (selected === panel.id) return;
      close();
      activeDrawer = section;
      section.dataset.open = 'true';
      handle.setAttribute('aria-expanded','true');
      selected = panel.id;
      searchSlot = header;
      for (const tab of header.querySelectorAll('button')) tab.setAttribute('aria-pressed',String(tab.value === selected));
      const intrinsic = !vertical && selected === 'timeline';
      const pixels = sizes.get(dimension + selected) ?? (intrinsic ? undefined : dockSizes.get(selected));
      surface.dataset.intrinsic = String(intrinsic);
      if (pixels) surface.style.setProperty('--usd-edge-size',pixels + 'px');
      else surface.style.removeProperty('--usd-edge-size');
      divider.setAttribute('aria-label','Resize ' + panel.title);
      showPanel(panel.id, body);
      updateDivider();
      changed();
    }
    let last = panels.find(panel => panel.group.activePanel === panel) || panels[0];
    for (const panel of panels) {
      const tab = document.createElement('button');
      tab.type = 'button'; tab.value = panel.id; tab.textContent = panel.title;
      tab.onclick = () => { last = panel; open(panel); };
      header.append(tab);
    }
    handle.onclick = () => open(last);
    handle.onpointerenter = event => { if (!event.buttons) open(last); };
    section.onpointerleave = () => {
      // Let pointer users return to the model after clicking a tab. Keep the
      // drawer open while editing a field or navigating it with the keyboard.
      const editing = section.querySelector(':focus-visible, input:focus, textarea:focus, [contenteditable=true]:focus');
      if (activeDrawer === section && !dragStart && !editing && host.ownerDocument.fullscreenElement === host) close();
    };
    section.onfocusout = event => {
      if (activeDrawer === section && !section.contains(event.relatedTarget) && !section.matches(':hover') && host.ownerDocument.fullscreenElement === host) close();
    };
    surface.append(header,body,divider); section.append(handle,surface); controls.append(section);
  }
  const toggle = fullscreenButton(host, 'Viewport', snapshot);
  toggle.classList.add('usd-viewport-fullscreen');
  host.append(toggle);
  function update(event) {
    if (event.target !== host) return;
    close();
    controls.replaceChildren();
    if (host.matches(':fullscreen')) for (const [side, panels] of layout || []) drawer(side, panels);
    changed();
  }
  const dismiss = event => {
    if (activeDrawer && !controls.contains(event.target) && event.target !== toggle && host.ownerDocument.fullscreenElement === host) close();
  };
  host.addEventListener('pointerdown', dismiss, true);
  host.addEventListener('fullscreenchange', update);
  return {
    get active() { return host.matches(':fullscreen'); },
    get selected() { return selected; },
    get searchSlot() { return searchSlot; },
    dispose() {
      host.removeEventListener('pointerdown', dismiss, true);
      host.removeEventListener('fullscreenchange', update);
      close(); controls.remove(); toggle.remove();
    },
  };
}
