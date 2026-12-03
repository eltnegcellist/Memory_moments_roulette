/* Photo wheel with fixed photo slots. The player owns the draw and result. */
const photoWheel = (() => {
  const surface = document.getElementById('photoWheel');
  const button = document.getElementById('photoWheelAction');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const narrowPortrait = matchMedia('(max-width: 600px) and (orientation: portrait)');
  const stepsPerSecond = 6;
  const overviewHold = 500;
  const overviewSpin = 900;
  const zoomDuration = 1700;
  const brakingZoomDuration = 420;
  const overviewPadding = 12;
  const nearestSwapStep = 4;
  const farthestSwapStep = 8;
  const stopWindow = 2600;
  const resultDelay = 350;
  const svgNS = 'http://www.w3.org/2000/svg';
  const wrapAngle = value => ((value % 360) + 360) % 360;

  surface.innerHTML = '<svg viewBox="0 0 500 500" aria-hidden="true">' +
    '<g class="photoWheelDisc">' +
      '<defs class="photoWheelDefs"></defs>' +
      '<circle cx="250" cy="250" r="249" fill="#e5b7ab"/>' +
      '<circle cx="250" cy="250" r="244" fill="#fff3de" stroke="#fff9ee" stroke-width="3"/>' +
      '<circle cx="250" cy="250" r="232" fill="#f3d8c6"/>' +
      '<g class="photoWheelSectors"></g>' +
      '<circle class="photoWheelSteppedRim" cx="250" fill="none" stroke="#bd8c81" stroke-width="4"/>' +
    '</g>' +
    '<circle cx="250" cy="250" r="39" fill="#fffaf2" stroke="#e1b2aa" stroke-width="5"/>' +
    '<circle cx="250" cy="250" r="7" fill="#a52852"/>' +
    '<path class="photoWheelPointer" d="M226 0h48a7 7 0 0 1 6 11l-24 38a7 7 0 0 1-12 0l-24-38a7 7 0 0 1 6-11Z" fill="#a52852" stroke="#fff8ee" stroke-width="4"/></svg>';

  const defs = surface.querySelector('.photoWheelDefs');
  const disc = surface.querySelector('.photoWheelDisc');
  const sectors = surface.querySelector('.photoWheelSectors');
  const steppedRim = surface.querySelector('.photoWheelSteppedRim');
  const wheelSvg = surface.querySelector('svg');
  const pointer = surface.querySelector('.photoWheelPointer');
  const backdropCircles = [...disc.children].filter(node =>
    node !== steppedRim && node.tagName.toLowerCase() === 'circle');
  const hubCircles = [...wheelSvg.children].filter(node => node.tagName.toLowerCase() === 'circle');
  let slots = [];
  let sectorBounds = [];
  let lastPointedSlot = -1;
  let spinStartedAt = 0;
  let rimCircumference;
  let farCameraWidth;
  let zoomProgress;
  let previousNearWidth;
  let angle = 0;
  let brake = null;
  let stopZoom = null;
  let animationFrame;
  let landingTimer;
  let pressedControl;

  function svgElement(tag, attributes) {
    const node = document.createElementNS(svgNS, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  function render(frames) {
    slots = Array.from(frames.keys()).filter(index => frames[index]);
    sectorBounds = [];
    lastPointedSlot = -1;
    angle = 0;
    // World geometry is independent of the camera. The full circular wheel
    // exists at once, including photos that lie outside the close-up viewport.
    const count = slots.length;
    const outer = Math.max(229, count * 215 / (2 * Math.PI));
    const centerY = 20 + outer;
    const cx = 250;
    const ringDepth = Math.min(360, outer - 12);
    const inner = outer - ringDepth;
    const angularStep = 2 * Math.PI / count;
    const quarterTurn = Math.PI / 2;
    const sourceSize = 512;
    const point = (radius, radians) => ({
      x: cx + radius * Math.sin(radians),
      y: centerY - radius * Math.cos(radians)
    });
    const xy = p => p.x.toFixed(3) + ' ' + p.y.toFixed(3);
    const sectorPath = (a, b, c, d) => {
      if (count === 1) {
        const top = centerY - outer;
        return 'M' + cx + ' ' + top + ' a' + outer + ' ' + outer
          + ' 0 1 1 0 ' + (2 * outer) + ' a' + outer + ' ' + outer
          + ' 0 1 1 0 ' + (-2 * outer) + 'Z';
      }
      return 'M' + xy(a) + ' A' + outer + ' ' + outer + ' 0 0 1 ' + xy(b)
        + ' L' + xy(c) + ' A' + inner + ' ' + inner + ' 0 0 0 ' + xy(d) + 'Z';
    };
    const farRadius = centerY + overviewPadding;
    farCameraWidth = 2 * farRadius;
    wheelSvg.dataset.cameraFar = cameraBox(farCameraWidth, centerY - farRadius);
    zoomProgress = previousNearWidth = undefined;
    setCamera(motion.matches ? 1 : 0);
    wheelSvg.dataset.totalFrames = String(count);
    backdropCircles.forEach((circle, i) => {
      circle.setAttribute('cy', String(centerY));
      circle.setAttribute('r', String(outer + [20, 14, 2][i]));
    });
    hubCircles.forEach(circle => circle.setAttribute('cy', String(centerY)));
    const rimRadius = outer + 9;
    rimCircumference = 2 * Math.PI * rimRadius;
    const markSpacing = rimCircumference / Math.max(24, count);
    const markLength = Math.min(11, markSpacing / 3);
    steppedRim.setAttribute('cy', String(centerY));
    steppedRim.setAttribute('r', String(rimRadius));
    steppedRim.setAttribute('stroke-dasharray', markLength + ' ' + (markSpacing - markLength));
    steppedRim.setAttribute('stroke-dashoffset', '0');

    const sources = slots.map(index => svgElement('image', {
      id:'photoWheelSource' + index, href:frames[index], width:sourceSize, height:sourceSize,
      preserveAspectRatio:'xMidYMid slice'
    }));
    const masks = [];
    const groups = slots.map((index, slot) => {
      const center = slot * angularStep;
      const left = center - angularStep / 2;
      const right = center + angularStep / 2;
      const a = point(outer, left), b = point(outer, right);
      const c = point(inner, right), d = point(inner, left);
      const path = sectorPath(a, b, c, d);
      // The ends and any cardinal points on the outer arc bound the whole sector.
      const extrema = [a, b, c, d];
      for (let axis = Math.ceil(left / quarterTurn); axis * quarterTurn <= right; axis++) {
        extrema.push(point(outer, axis * quarterTurn));
      }
      const xs = extrema.map(p => p.x);
      const ys = extrema.map(p => p.y);
      const x = Math.min(...xs), y = Math.min(...ys);
      const width = Math.max(...xs) - x, height = Math.max(...ys) - y;
      sectorBounds.push({x,y,width,height});
      const size = Math.max(width, height) + 2;
      const photoX = x + (width - size) / 2;
      const photoY = y + (height - size) / 2;
      const maskId = 'photoWheelStepClip' + slot;
      const mask = svgElement('clipPath', {id:maskId});
      mask.append(svgElement('path', {d:path}));
      masks.push(mask);
      const photo = svgElement('use', {
        href:'#photoWheelSource' + index,
        transform:'translate(' + photoX + ' ' + photoY + ') scale(' + size / sourceSize + ')'
      });
      const cropped = svgElement('g', {'clip-path':'url(#' + maskId + ')'});
      cropped.append(photo);
      const shape = svgElement('path', {d:path, fill:'none', stroke:'#fff3dd', 'stroke-width':3});
      const selection = svgElement('path', {
        class:'photoWheelSelection', d:path, fill:'none', stroke:'#a52852', 'stroke-width':5
      });
      const group = svgElement('g', {'data-wheel-slot':slot, 'data-frame-index':index});
      group.append(cropped, shape, selection);
      return group;
    });
    defs.replaceChildren(...sources, ...masks);
    sectors.replaceChildren(...groups);
  }

  function cameraBox(width, top) {
    return [250 - width / 2, top, width, width].join(' ');
  }

  function setCamera(progress) {
    const nearWidth = Math.min(narrowPortrait.matches ? 345 : 500, farCameraWidth * .73);
    if (zoomProgress === progress && previousNearWidth === nearWidth) return;
    if (previousNearWidth !== nearWidth) {
      previousNearWidth = nearWidth;
      wheelSvg.dataset.cameraNear = cameraBox(nearWidth, 0);
    }
    zoomProgress = progress;
    // Interpolate magnification while keeping the upper rim in view.
    const width = farCameraWidth * (nearWidth / farCameraWidth) ** progress;
    const top = -overviewPadding * (width - nearWidth) / (farCameraWidth - nearWidth);
    const box = progress === 0 ? wheelSvg.dataset.cameraFar
      : progress === 1 ? wheelSvg.dataset.cameraNear : cameraBox(width, top);
    wheelSvg.setAttribute('viewBox', box);
    pointer.setAttribute('transform', 'translate(' + (250 - width / 2) + ' ' + top
      + ') scale(' + width / 500 + ')');
  }

  function cameraEase(progress) {
    return progress * progress * (3 - 2 * progress);
  }

  function runningSpeed() {
    return 360 * stepsPerSecond / slots.length;
  }

  function renderSlot(position,source) {
    const index=slots[source];
    const group=sectors.children[position];
    group.querySelector('use').setAttribute('href', '#photoWheelSource' + index);
    group.setAttribute('data-frame-index', index);
  }

  function renderSlots(pointedSlot) {
    for(let position=0;position<slots.length;position++){
      renderSlot(position,(position+pointedSlot)%slots.length);
    }
  }

  function draw(value) {
    const nextAngle = slots.length === 1 ? 0 : wrapAngle(value);
    if (angle !== nextAngle) {
      angle = nextAngle;
      steppedRim.setAttribute('stroke-dashoffset', String(-angle * rimCircumference / 360));
    }
    const slot = Math.round(wrapAngle(-angle) / (360 / slots.length)) % slots.length;
    if (slot === lastPointedSlot) return;
    lastPointedSlot = slot;
    renderSlots(slot);
    window.__memoryShareOnFrame?.(slots[slot]);
  }

  function land() {
    setCamera(1);
    draw(brake.target ?? (-slots.indexOf(brake.index) * 360 / slots.length));
    sectors.children[0].setAttribute('data-selected', '');
    const done = brake.done;
    brake = null;
    stopZoom = null;
    if (motion.matches) done();
    else landingTimer = setTimeout(done, resultDelay);
  }

  function travelTo(slot) {
    return wrapAngle(-slot * 360 / slots.length - angle);
  }

  function displayPosition(slot) {
    return (slot-lastPointedSlot+slots.length)%slots.length;
  }

  function outsideCamera(slot) {
    const bounds=sectorBounds[displayPosition(slot)];
    const camera=wheelSvg.viewBox.baseVal;
    const margin=4;
    return bounds.x+bounds.width+margin<camera.x ||
      bounds.x-margin>camera.x+camera.width ||
      bounds.y+bounds.height+margin<camera.y ||
      bounds.y-margin>camera.y+camera.height;
  }

  function startBraking(now) {
    const step=360/slots.length;
    let slot=slots.indexOf(brake.index);
    const distance=travelTo(slot)/step;
    if(distance>farthestSwapStep){
      // The whole wheel is visible at first. Continue spinning while zooming
      // and wait until both photos are outside the actual camera bounds.
      if(!outsideCamera(slot))return;
      let destination;
      for(let i=farthestSwapStep;i>=nearestSwapStep;i--){
        const candidate=(lastPointedSlot-i+slots.length)%slots.length;
        const ahead=travelTo(candidate)/step;
        if(ahead>=nearestSwapStep&&ahead<=farthestSwapStep&&outsideCamera(candidate)){
          destination=candidate;
          break;
        }
      }
      if(destination===undefined)return;
      [slots[slot],slots[destination]]=[slots[destination],slots[slot]];
      renderSlot(displayPosition(slot),slot);
      renderSlot(displayPosition(destination),destination);
      slot=destination;
    }
    const travel=travelTo(slot);
    const travelAtFullSpeed=1000*travel/runningSpeed();
    const available=stopWindow-(now-brake.requestedAt);
    const duration=Math.max(travelAtFullSpeed*1.12,Math.min(available,travelAtFullSpeed*3));
    // Match the initial speed, then decelerate continuously to zero.
    const exponent=Math.max(1,runningSpeed()*duration/(1000*(travel||step)));
    Object.assign(brake,{from:angle,target:-slot*step,travel,duration,exponent,startedAt:now});
  }

  function animate(now) {
    if (motion.matches) {
      if (brake) {
        land();
        return;
      }
      setCamera(1);
    } else {
      const elapsed = Math.max(0, now - spinStartedAt - overviewHold);
      const zoom = Math.min(1, Math.max(0, (elapsed - overviewSpin) / zoomDuration));
      // The camera keeps the same clock while the draw resolves and the wheel brakes.
      if (stopZoom) {
        const closing = cameraEase(Math.min(1, Math.max(0, now - stopZoom.startedAt) / brakingZoomDuration));
        setCamera(Math.max(zoomProgress, cameraEase(zoom), stopZoom.from + (1 - stopZoom.from) * closing));
      } else {
        setCamera(cameraEase(zoom));
      }
      if (brake?.startedAt !== undefined) {
        const brakingElapsed = Math.max(0, now - brake.startedAt);
        const progress = brake.duration ? Math.min(1, brakingElapsed / brake.duration) : 1;
        if (progress === 1 && zoomProgress === 1) {
          land();
          return;
        }
        draw(brake.from + brake.travel * (1 - (1 - progress) ** brake.exponent));
      } else {
        draw(elapsed * runningSpeed() / 1000);
        if (brake && (elapsed || slots.length === 1)) startBraking(now);
      }
    }
    animationFrame = requestAnimationFrame(animate);
  }

  function resetMotion() {
    cancelAnimationFrame(animationFrame);
    clearTimeout(landingTimer);
    brake = null;
    stopZoom = null;
  }

  for (const control of [surface, button]) {
    control.addEventListener('pointerdown', () => { pressedControl = control; });
    control.addEventListener('pointercancel', () => { pressedControl = null; });
    control.addEventListener('click', event => {
      const startedHere = pressedControl === control;
      pressedControl = null;
      if ((event.pointerType || event.detail > 0) && !startedHere) return;
      if (!primed) unlockAudio();
      else ensureAudio();
      if (running) stopRun();
      else startRun();
    });
    control.addEventListener('keydown', event => {
      if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    });
  }

  function controls(label, disabled = false) {
    button.textContent = label;
    surface.setAttribute('aria-label', label);
    button.disabled = surface.disabled = disabled;
  }

  function showControls(label, disabled) {
    stage.classList.add('photoWheelActive');
    surface.hidden = button.hidden = false;
    controls(label, disabled);
  }

  return {
    waiting(frames) {
      resetMotion();
      render(frames);
      showControls('準備中…', true);
    },
    start(frames) {
      resetMotion();
      render(frames);
      showControls('ストップ');
      spinStartedAt = performance.now();
      draw(0);
      animationFrame = requestAnimationFrame(animate);
    },
    hold() {
      stopZoom = { startedAt: performance.now(), from: zoomProgress };
      controls('減速中…', true);
    },
    stop(index, done, requestedAt=performance.now()) {
      stopZoom ??= { startedAt: performance.now(), from: zoomProgress };
      brake = {index,done,requestedAt};
      if (motion.matches) {
        cancelAnimationFrame(animationFrame);
        land();
      }
    },
    hide() {
      resetMotion();
      pressedControl = null;
      stage.classList.remove('photoWheelActive');
      surface.hidden = button.hidden = true;
    }
  };
})();
