const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const label = value => String(Number(value.toPrecision(12)));

// The clock shows elapsed whole seconds and the frame within that second.
// At a fractional stage rate the first integral time code of a second is ceil(s × rate).
export function createTimeCodeInput(first, last, rate, step, seek) {
  const input = document.createElement('input');
  input.className = 'usd-time-frame'; input.type = 'text'; input.spellcheck = false;
  input.setAttribute('role','spinbutton'); input.setAttribute('aria-label','Current frame');
  input.setAttribute('aria-valuemin',String(first)); input.setAttribute('aria-valuemax',String(last));
  input.title = 'Enter minutes:seconds.frames or a USD time code';
  const pad = value => String(value).padStart(2,'0');
  let time, formatted, editing = false, changed = false;
  function setTime(value) {
    if (time === value) return;
    time = value;
    const whole = Math.floor(Math.abs(value)), seconds = Math.floor(whole / rate);
    formatted = step < 1 ? label(value)
      : (value < 0 ? '-' : '') + pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60) + '.' + pad(whole - Math.ceil(seconds * rate));
    input.setAttribute('aria-valuenow',String(value)); input.setAttribute('aria-valuetext',formatted);
    if (!editing) input.value = formatted;
  }
  function parse(value) {
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return Number(value);
    const match = /^(-?)(\d+):([0-5]\d)\.(\d+)$/.exec(value);
    if (!match) return NaN;
    const seconds = Number(match[2]) * 60 + Number(match[3]);
    const frame = Math.ceil(seconds * rate) + Number(match[4]);
    return Math.floor(frame / rate) === seconds ? (match[1] ? -frame : frame) : NaN;
  }
  function commit() {
    const value = changed ? parse(input.value.trim()) : NaN;
    editing = changed = false;
    if (Number.isFinite(value)) seek(value);
    input.value = formatted;
  }
  input.onfocus = () => { editing = true; input.select(); };
  input.oninput = () => { editing = changed = true; };
  input.onblur = commit;
  input.onkeydown = event => {
    if (event.key === 'Enter') commit();
    else if (event.key === 'Escape') { changed = false; input.blur(); }
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      editing = changed = false; seek(time + (event.key === 'ArrowUp' ? step : -step));
      input.value = formatted;
    } else return;
    event.preventDefault(); event.stopPropagation();
  };
  return {element:input,setTime};
}

export function createTimelineRuler(first, last, { seek, beginScrub, endScrub, togglePlayback, step = 1 }) {
  const div = className => Object.assign(document.createElement('div'), {className});
  const element = div('usd-time-track'), ruler = div('usd-time-ruler'), ticks = div('usd-time-ticks');
  ticks.setAttribute('aria-hidden', 'true');
  const slider = document.createElement('input');
  slider.type = 'range'; slider.step = 'any'; slider.setAttribute('aria-label', 'Time code');
  const playhead = div('usd-time-playhead'), overview = div('usd-time-overview');
  const region = div('usd-time-region'), position = div('usd-time-position');
  overview.append(region, position);
  ruler.append(ticks, playhead, slider);
  const navigator = div('usd-time-navigator');
  const startLabel = document.createElement('small'), endLabel = document.createElement('small');
  startLabel.textContent = label(first); endLabel.textContent = label(last);
  navigator.append(startLabel, overview, endLabel);
  element.append(ruler, navigator);
  ruler.title = 'Scroll to zoom · Shift-scroll or middle-drag to pan · + / − to zoom · F to fit';
  slider.setAttribute('aria-description', ruler.title);
  const duration = last - first, minSpan = duration < step ? duration / 32 : Math.min(2 * step, duration);
  let start = first, end = last, time = first;

  function updatePlayhead() {
    slider.value = String(time);
    ruler.style.setProperty('--usd-playhead', (100 * (time - start) / (end - start)) + '%');
    playhead.hidden = time < start || time > end;
    position.style.left = (100 * (time - first) / duration) + '%';
  }
  function drawTicks() {
    const width = ticks.clientWidth;
    if (!width) return;
    const span = end - start;
    const labelWidth = 20 + 7 * Math.max(String(Math.floor(start)).length, String(Math.ceil(end)).length);
    const desired = span / Math.max(1, width / Math.max(44, labelWidth));
    const unit = 10 ** Math.floor(Math.log10(desired));
    const floor = step === 1 && duration >= 1 ? 1 : 0;
    let major = Math.max(floor, [1, 2, 5, 10].find(n => n * unit >= desired) * unit);
    // Even a narrow dock should have more than one point of reference.
    if (Math.floor(end / major) <= Math.ceil(start / major) && major > floor) {
      major = Math.max(floor, major / (major === 5 * unit ? 2.5 : 2));
    }
    const minor = [10, 5, 2, 1].map(n => major / n).find(step =>
      step * width / span >= 5 && (!floor || Number.isInteger(step))) || major;
    const marks = document.createDocumentFragment();
    const firstIndex = Math.ceil(start / minor - 1e-9);
    const count = Math.floor(end / minor + 1e-9) - firstIndex + 1;
    for (let i = 0; i < count; i++) {
      const value = (firstIndex + i) * minor, fraction = clamp((value - start) / span, 0, 1);
      const numbered = Math.abs(value / major - Math.round(value / major)) < 1e-8;
      const mark = document.createElement(numbered ? 'span' : 'i');
      mark.style.left = (fraction * 100) + '%';
      if (numbered) {
        const text = document.createElement('b');
        text.textContent = label(value);
        if (fraction * width < labelWidth / 2) text.style.transform = 'none';
        else if ((1 - fraction) * width < labelWidth / 2) text.style.transform = 'translateX(-100%)';
        mark.append(text);
      }
      marks.append(mark);
    }
    ticks.replaceChildren(marks);
  }
  function setView(left, span) {
    span = clamp(span, minSpan, duration);
    start = clamp(left, first, last - span); end = Math.min(last, start + span);
    slider.min = String(start); slider.max = String(end);
    region.style.left = (100 * (start - first) / duration) + '%';
    region.style.width = (100 * span / duration) + '%';
    overview.title = `Frames ${label(start)}–${label(end)} of ${label(first)}–${label(last)} · Drag to pan · Drag edges to zoom · Double-click to fit`;
    drawTicks(); updatePlayhead();
  }
  function zoom(factor, fraction) {
    const span = end - start, next = clamp(span * factor, minSpan, duration);
    setView(start + (span - next) * fraction, next);
  }
  function setTime(value, reveal = false) {
    if (time === value && !(reveal && (value < start || value > end))) return;
    time = value;
    if (reveal && (value < start || value > end)) setView(value - (end - start) / 2, end - start);
    else updatePlayhead();
  }
  function fractionAt(event) {
    const rect = ticks.getBoundingClientRect();
    return clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  }
  element.addEventListener('wheel', event => {
    event.preventDefault();
    if (document.activeElement !== slider) slider.focus({preventScroll:true});
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1;
    if (event.shiftKey || (!event.ctrlKey && Math.abs(event.deltaX) > Math.abs(event.deltaY))) {
      setView(start + (event.deltaX || event.deltaY) * scale * (end - start) / element.clientWidth, end - start);
    } else zoom(Math.exp(clamp(event.deltaY * scale * (event.ctrlKey ? 0.01 : 0.003), -2, 2)), fractionAt(event));
  }, {passive: false});
  slider.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const anchor = clamp((time - start) / (end - start), 0, 1);
    switch (event.key.toLowerCase()) {
      case '+': case '=': zoom(0.5, anchor); break;
      case '-': case '_': zoom(2, anchor); break;
      case 'pageup': setView(start - (end - start) * 0.8, end - start); break;
      case 'pagedown': setView(start + (end - start) * 0.8, end - start); break;
      case '0': case 'f': setView(first, duration); break;
      case 'arrowleft': case 'arrowright': seek(time + (event.key === 'ArrowLeft' ? -step : step) * (event.shiftKey ? 10 : 1)); break;
      case 'home': seek(first); break;
      case 'end': seek(last); break;
      case ' ': togglePlayback(); break;
      default: return;
    }
    event.preventDefault(); event.stopPropagation();
  };
  let drag;
  element.onpointerdown = event => {
    const inOverview = overview.contains(event.target);
    if (event.button !== 1 && !(event.button === 0 && inOverview)) return;
    event.preventDefault();
    slider.focus({preventScroll:true});
    const rect = (inOverview ? overview : ticks).getBoundingClientRect();
    const x = event.clientX, span = end - start;
    let edge;
    if (inOverview) {
      const bounds = region.getBoundingClientRect();
      const zone = Math.min(7, bounds.width / 3);
      if (Math.abs(x - bounds.left) <= zone) edge = 'start';
      else if (Math.abs(x - bounds.right) <= zone) edge = 'end';
      else if (x < bounds.left || x > bounds.right) setView(first + (x - rect.left) / rect.width * duration - span / 2, span);
    }
    drag = { x, start, end, span, edge, id:event.pointerId, scale: (inOverview ? duration : -span) / Math.max(1, rect.width) };
    (inOverview ? overview : element).setPointerCapture(event.pointerId);
  };
  element.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    const delta = (event.clientX - drag.x) * drag.scale;
    if (drag.edge === 'start') {
      const left = clamp(drag.start + delta, first, drag.end - minSpan);
      setView(left, drag.end - left);
    } else if (drag.edge === 'end') setView(drag.start, clamp(drag.end + delta, drag.start + minSpan, last) - drag.start);
    else setView(drag.start + delta, drag.span);
  };
  element.onlostpointercapture = event => { if (event.pointerId === drag?.id) drag = undefined; };
  overview.ondblclick = () => setView(first, duration);
  slider.onpointerdown = event => { if (event.button === 0) beginScrub(); };
  slider.onpointerup = slider.onpointercancel = slider.onblur = endScrub;
  slider.oninput = () => {
    const value = slider.valueAsNumber;
    // Keep exact endpoints even when they do not lie on the scrub grid.
    const frame = duration >= step && value !== first && value !== last
      ? clamp(Math.round(value / step), Math.ceil(start / step), Math.floor(end / step)) * step : value;
    slider.value = String(frame);
    if (frame !== time) seek(frame);
  };
  setView(first, duration);
  const observer = new ResizeObserver(drawTicks);
  observer.observe(ticks);
  return {element, setTime, dispose: () => observer.disconnect()};
}
