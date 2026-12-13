/* Local viewer for the unmodified original W4 overview GLB. No remote libraries. */
'use strict';
(() => {
  const assetBase = document.currentScript.src;
  const canvas = document.querySelector('#model');
  // Read the shared CSS colour when drawing: a browser may start before styles settle.
  function stageBackground() {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--model-background').trim();
    const hex = /^#[0-9a-f]{6}$/i.test(value) ? value.slice(1) : 'd1d0d5';
    return [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  }
  const status = document.querySelector('#status');
  const hint = document.querySelector('#hint');
  const resetButton = document.querySelector('#reset');
  const chinese = new URLSearchParams(location.search).get('lang') === 'zh';
  const copy = chinese ? {
    hint: '拖动旋转', reset: '恢复视角', loading: '模型加载中…',
    label: '竹幕设计模型。拖动或按方向键旋转，按加减号缩放，按 R 恢复视角。',
    error: '此浏览器暂时无法显示交互模型。', poster: '竹幕原设计模型，人体穿戴圈架及背部设备。'
  } : {
    hint: 'Drag to rotate', reset: 'Reset view', loading: 'Loading model…',
    label: 'Bamboo Curtain design model. Drag or use arrow keys to rotate. Plus and minus zoom; R resets the view.',
    error: 'The interactive model is unavailable in this browser.',
    poster: 'The original Bamboo Curtain model, with a human figure wearing the frame and back-mounted equipment.'
  };
  document.documentElement.lang = chinese ? 'zh-CN' : 'en';
  hint.textContent = copy.hint;
  resetButton.textContent = copy.reset;
  canvas.setAttribute('aria-label', copy.label);
  status.textContent = copy.loading;

  let gl, program, uniforms, positionAttribute, normalAttribute;
  let parts = [], queued = false, ready = false, inView = true;
  let yaw = 2.5, pitch = .18, zoom = 1, interacted = false;
  const home = {yaw: 2.5, pitch: .18, zoom: 1};
  const pointers = new Map();
  let pinchDistance = 0;
  let renderCount = 0;
  let triangleCount = 0;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function showFailure(error) {
    document.body.classList.add('failed');
    const poster = new Image();
    poster.className = 'model-poster';
    poster.alt = copy.poster;
    const posterUrl = new URL('poster.webp', assetBase);
    posterUrl.search = new URL(location.href).search;
    poster.src = posterUrl.href;
    document.querySelector('.model-stage').prepend(poster);
    status.classList.add('error');
    status.textContent = copy.error;
    status.hidden = false;
    document.documentElement.dataset.modelState = 'error';
    console.error('Bamboo model:', error);
  }

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  function initRenderer() {
    gl = canvas.getContext('webgl2', {alpha: false, antialias: true, preserveDrawingBuffer: true});
    if (!gl) throw new Error('WebGL 2 is unavailable');
    // Lighting matches the original engineering viewer, mapped from Z-up to GLB Y-up.
    const vertex = `#version 300 es
      in vec3 position; in vec3 normal;
      uniform mat4 viewProjection; out vec3 surfaceNormal;
      void main(){gl_Position=viewProjection*vec4(position,1.0);surfaceNormal=normal;}`;
    const fragment = `#version 300 es
      precision mediump float;
      in vec3 surfaceNormal; uniform vec4 color; out vec4 fragmentColor;
      void main(){
        float shade=.57+.43*abs(dot(normalize(surfaceNormal),normalize(vec3(-.4,1.,.6))));
        fragmentColor=vec4(color.rgb*shade,color.a);
      }`;
    program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    uniforms = {
      viewProjection: gl.getUniformLocation(program, 'viewProjection'),
      color: gl.getUniformLocation(program, 'color')
    };
    positionAttribute = gl.getAttribLocation(program, 'position');
    normalAttribute = gl.getAttribLocation(program, 'normal');
    gl.enableVertexAttribArray(positionAttribute);
    gl.enableVertexAttribArray(normalAttribute);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      showFailure(new Error('WebGL context lost'));
    });
  }

  function uploadBuffer(target, array) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, array, gl.STATIC_DRAW);
    return buffer;
  }

  function readOriginalGLB(bytes) {
    const header = new DataView(bytes);
    if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2) {
      throw new Error('Expected the original GLB 2.0 model');
    }
    let json, binaryOffset = -1;
    for (let offset = 12; offset < bytes.byteLength;) {
      const size = header.getUint32(offset, true);
      const type = header.getUint32(offset + 4, true);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, offset + 8, size)));
      if (type === 0x004e4942) binaryOffset = offset + 8;
      offset += 8 + size;
    }
    if (!json || binaryOffset < 0) throw new Error('Missing model geometry');
    // This source exporter bakes all part coordinates into the mesh. Refuse a different
    // transform-bearing model rather than accidentally drawing it with altered proportions.
    if (json.nodes.some(node => node.matrix || node.translation || node.rotation || node.scale)) {
      throw new Error('This viewer expects the original baked-coordinate assembly');
    }
    const components = {SCALAR: 1, VEC3: 3};
    function accessor(index) {
      const a = json.accessors[index], view = json.bufferViews[a.bufferView];
      if (view.byteStride || a.sparse) throw new Error('Unexpected interleaved or sparse model data');
      const offset = binaryOffset + (view.byteOffset || 0) + (a.byteOffset || 0);
      const count = a.count * components[a.type];
      const array = a.componentType === 5126 ? new Float32Array(bytes, offset, count)
        : a.componentType === 5125 ? new Uint32Array(bytes, offset, count)
        : a.componentType === 5123 ? new Uint16Array(bytes, offset, count) : null;
      if (!array) throw new Error('Unexpected model accessor');
      return {array, a};
    }
    for (const node of json.nodes) {
      if (node.mesh === undefined) continue;
      const mesh = json.meshes[node.mesh];
      for (const primitive of mesh.primitives) {
        if (primitive.mode !== undefined && primitive.mode !== 4) throw new Error('Expected triangle geometry');
        const positions = accessor(primitive.attributes.POSITION);
        const normals = accessor(primitive.attributes.NORMAL);
        const indices = accessor(primitive.indices);
        const material = json.materials[primitive.material];
        const color = material.pbrMetallicRoughness.baseColorFactor;
        const low = positions.a.min, high = positions.a.max;
        parts.push({
          name: mesh.name,
          group: mesh.extras?.group,
          positions: uploadBuffer(gl.ARRAY_BUFFER, positions.array),
          normals: uploadBuffer(gl.ARRAY_BUFFER, normals.array),
          indices: uploadBuffer(gl.ELEMENT_ARRAY_BUFFER, indices.array),
          count: indices.array.length,
          indexType: indices.a.componentType === 5125 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
          color: new Float32Array(color),
          transparent: material.alphaMode === 'BLEND',
          bounds: [low, high],
          center: low.map((v, i) => (v + high[i]) / 2)
        });
        triangleCount += indices.array.length / 3;
      }
    }
    if (!parts.length || !parts.some(p => p.group === 'body')) throw new Error('Missing original figure and assembly');
  }

  function cameraMatrix() {
    const width = Math.max(canvas.clientWidth, 1), height = Math.max(canvas.clientHeight, 1);
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const r0 = [cy, 0, sy], r1 = [sy * sp, cp, -cy * sp], r2 = [sy * cp, -sp, -cy * cp];
    const dot = (a, p) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
    // Refit the untouched assembly as the view changes, including all six rod tips.
    // Per-part bounds keep this inexpensive; zoom remains a deliberate visitor action.
    for (const part of parts) for (let bits = 0; bits < 8; bits++) {
      const p = [0, 1, 2].map(i => part.bounds[(bits >> i) & 1][i]);
      const x = dot(r0, p), y = dot(r1, p);
      left = Math.min(left, x); right = Math.max(right, x);
      bottom = Math.min(bottom, y); top = Math.max(top, y);
    }
    const scale = Math.min((width - 32) / (right - left), (height - 48) / (top - bottom)) * .94 * zoom;
    const sx = scale / (width / 2), syScale = scale / (height / 2);
    const centerX = (left + right) / 2, centerY = (bottom + top) / 2;
    return new Float32Array([
      r0[0] * sx, r1[0] * syScale, r2[0] / 10, 0,
      r0[1] * sx, r1[1] * syScale, r2[1] / 10, 0,
      r0[2] * sx, r1[2] * syScale, r2[2] / 10, 0,
      -centerX * sx, -centerY * syScale + 28 / height, 0, 1
    ]);
  }

  function drawPart(part) {
    gl.bindBuffer(gl.ARRAY_BUFFER, part.positions);
    gl.vertexAttribPointer(positionAttribute, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, part.normals);
    gl.vertexAttribPointer(normalAttribute, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.indices);
    gl.uniform4fv(uniforms.color, part.color);
    gl.drawElements(gl.TRIANGLES, part.count, part.indexType, 0);
  }

  function draw() {
    queued = false;
    if (!ready || !inView) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {canvas.width = width; canvas.height = height;}
    gl.viewport(0, 0, width, height);
    gl.clearColor(...stageBackground(), 1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    const matrix = cameraMatrix();
    gl.uniformMatrix4fv(uniforms.viewProjection, false, matrix);
    gl.disable(gl.BLEND);
    for (const part of parts) if (!part.transparent) drawPart(part);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    const depth = part => matrix[2] * part.center[0] + matrix[6] * part.center[1] + matrix[10] * part.center[2];
    const clearParts = parts.filter(p => p.transparent).sort((a, b) => depth(b) - depth(a));
    for (const part of clearParts) drawPart(part);
    gl.depthMask(true);
    renderCount++;
    document.documentElement.dataset.rendered = 'true';
  }

  function requestDraw() {if (!queued) {queued = true; requestAnimationFrame(draw);}}
  function reset() {yaw = home.yaw; pitch = home.pitch; zoom = home.zoom; requestDraw();}
  resetButton.addEventListener('click', reset);
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    interacted = true;
    canvas.focus({preventScroll: true});
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    pinchDistance = pointers.size === 2 ? pointerDistance() : 0;
  });
  function pointerDistance() {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  canvas.addEventListener('pointermove', e => {
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    const dx = e.clientX - previous.x, dy = e.clientY - previous.y;
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    if (pointers.size === 2) {
      const distance = pointerDistance();
      if (pinchDistance > 0) zoom = clamp(zoom * distance / pinchDistance, .6, 2.4);
      pinchDistance = distance;
    } else if (pointers.size === 1) {
      yaw += dx * .008;
      pitch = clamp(pitch + dy * .008, -1.12, 1.12);
    }
    requestDraw();
  });
  const release = e => {pointers.delete(e.pointerId); pinchDistance = 0;};
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);
  canvas.addEventListener('wheel', e => {
    // A visitor scrolling past the untouched embed should keep scrolling the page.
    if (!interacted && !e.ctrlKey) return;
    e.preventDefault();
    zoom = clamp(zoom * Math.exp(-e.deltaY * .0012), .6, 2.4);
    requestDraw();
  }, {passive: false});
  canvas.addEventListener('keydown', e => {
    const actions = {
      ArrowLeft: () => {yaw -= .12;}, ArrowRight: () => {yaw += .12;},
      ArrowUp: () => {pitch = clamp(pitch - .1, -1.12, 1.12);},
      ArrowDown: () => {pitch = clamp(pitch + .1, -1.12, 1.12);},
      '+': () => {zoom = clamp(zoom * 1.12, .6, 2.4);},
      '=': () => {zoom = clamp(zoom * 1.12, .6, 2.4);},
      '-': () => {zoom = clamp(zoom / 1.12, .6, 2.4);},
      r: reset, R: reset, Home: reset
    };
    if (!actions[e.key]) return;
    e.preventDefault(); interacted = true; actions[e.key](); requestDraw();
  });
  new ResizeObserver(requestDraw).observe(canvas);
  new IntersectionObserver(entries => {
    inView = entries[0].isIntersecting;
    if (inView) requestDraw();
  }).observe(canvas);

  // Read-only QA hook. No UI or user tracking data is stored.
  window.__bambooModel = {
    state: () => ({ready, yaw, pitch, zoom, parts: parts.length, triangles: triangleCount,
      renderCount, glError: gl?.getError(), width: canvas.width, height: canvas.height}),
    reset
  };

  (async () => {
    try {
      initRenderer();
      const response = await fetch(new URL('bamboo-curtain-original.glb', assetBase));
      if (!response.ok) throw new Error(`Model HTTP ${response.status}`);
      readOriginalGLB(await response.arrayBuffer());
      ready = true;
      document.documentElement.dataset.modelState = 'ready';
      status.hidden = true;
      requestDraw();
    } catch (error) {showFailure(error);}
  })();
})();
