// Home's 50,000-triangle Winged Victory. Source and conversion in
// home-entrance/winged-victory.txt. The photograph stays available as a fallback.
const vertex = `#version 300 es
  layout(location=0) in vec3 position;
  layout(location=1) in vec3 normal;
  layout(location=2) in float occlusion;
  layout(location=3) in vec2 photoUV;
  layout(location=4) in float coverage;
  uniform mat3 view;
  uniform vec2 origin;
  uniform float zoom;
  out vec3 stone, surface;
  out vec3 mapping;
  out float ambient;

  void main() {
    vec3 p = view * (position - vec3(-.146, .5, -.235));
    vec2 local = origin + zoom * p.xy * vec2(4.0 / 3.0, 1.0);
    gl_Position = vec4(local, -p.z, 1.0);
    surface = view * normal;
    stone = position;
    ambient = occlusion;
    mapping = vec3(photoUV, coverage);
  }`;

const fragment = `#version 300 es
  precision highp float;
  in vec3 stone, surface;
  in vec3 mapping;
  in float ambient;
  uniform sampler2D photograph;
  out vec4 color;

  // Sample grain in model space so it follows the stone through the turn.
  float grain(vec3 p) {
    p = fract(p * vec3(.1031, .11369, .13787));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z) - .5;
  }

  void main() {
    vec3 n = normalize(surface);
    float key = max(0.0, dot(n, normalize(vec3(-.62, .73, .60))));
    float fill = max(0.0, dot(n, normalize(vec3(.78, .35, .55))));
    float edge = pow(1.0 - abs(n.z), 3.0) * max(n.y, 0.0);
    float light = (.48 + .43 * key + .24 * fill + .10 * edge) * (.34 + .66 * ambient);

    // UVs follow the scan. Keep the folds and feathers crisp while letting
    // the moving light shade the stone, including surfaces behind the wing.
    const vec3 luminance = vec3(.299, .587, .114);
    float pigment = dot(texture(photograph, mapping.xy, -.25).rgb, luminance);
    float soft = dot(texture(photograph, mapping.xy, 1.6).rgb, luminance);
    float relief = pigment + clamp(.5 * (pigment - soft), -.08, .08);
    // Use the photograph for relief only. Cool reflected light in the folds
    // gives way to soft ivory highlights on the raised marble.
    float value = mix(light, .22 + .83 * relief, .66 * mapping.z);
    value *= .78 + .22 * ambient;
    vec3 marble = mix(vec3(.10,.125,.165), vec3(1.,.997,.956), smoothstep(.02, 1.02, value));
    float line = dot(stone, vec3(24.,16.,-9.)) + .8 * sin(43. * stone.y + 12. * stone.z)
               + .13 * sin(106. * (stone.x + stone.y));
    float vein = (1. - smoothstep(.0,.07,abs(sin(line)))) * .022;
    marble += .014 * grain(floor(stone * 1120.)) - vein;
    color = vec4(marble, 1.);
  }`;

export async function createVictory(photo, signal, phone, schedule) {
  const detail = new Image();
  detail.src = '/home-entrance/victory-nguyen.jpg';
  const response = await fetch('/home-entrance/winged-victory.bin', { signal });
  if (!response.ok) return null;
  const [data, decoded] = await Promise.all([
    response.arrayBuffer(), detail.decode().then(() => true, () => false)
  ]);
  const stride = 16, vertices = 25000, indices = 150000;
  if (!decoded || signal.aborted || data.byteLength !== vertices * stride + indices * 2) return null;

  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { depth: true, antialias: true, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  const points = gl.createBuffer(), faces = gl.createBuffer();
  const texture = gl.createTexture();
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    destroy();
    return null;
  }
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) {
    const limit = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
    gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, limit));
  }
  function upload(image) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  upload(detail);
  const view = gl.getUniformLocation(program, 'view');
  const origin = gl.getUniformLocation(program, 'origin');
  const zoom = gl.getUniformLocation(program, 'zoom');
  gl.bindBuffer(gl.ARRAY_BUFFER, points);
  gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(data, 0, vertices * stride), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 3, gl.SHORT, true, stride, 0);
  gl.vertexAttribPointer(1, 3, gl.BYTE, true, stride, 6);
  gl.vertexAttribPointer(2, 1, gl.UNSIGNED_BYTE, true, stride, 9);
  gl.vertexAttribPointer(3, 2, gl.UNSIGNED_SHORT, true, stride, 10);
  gl.vertexAttribPointer(4, 1, gl.UNSIGNED_BYTE, true, stride, 14);
  for (let i = 0; i < 5; i++) gl.enableVertexAttribArray(i);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, faces);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(data, vertices * stride), gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);
  if (gl.getError() !== gl.NO_ERROR) {
    destroy();
    return null;
  }

  canvas.addEventListener('webglcontextlost', () => canvas.remove());
  // Only the plinth and upper wings determine the framing during this turn.
  const packed = new Int16Array(data, 0, vertices * stride / 2);
  const plinth = [], wings = [];
  for (let i = 0; i < packed.length; i += stride / 2) {
    const y = packed[i + 1] / 32767;
    if (y >= .01 && y < .8) continue;
    const part = y < .01 ? plinth : wings;
    part.push(packed[i] / 32767 + .146, y - .5, packed[i + 2] / 32767 + .235);
  }
  const rotation = new Float32Array(9);
  function projectedTop(part) {
    let top = -Infinity;
    for (let i = 0; i < part.length; i += 3) {
      const y = part[i] * rotation[1] + part[i + 1] * rotation[4] + part[i + 2] * rotation[7];
      top = Math.max(top, y);
    }
    return top;
  }
  let lastTurn;
  // Use identical UVs for the local copy and the original. Never hold up
  // the first frame or request a second texture on phones.
  if (!phone && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 3485) {
    upgradeTexture().catch(() => { /* The local texture remains active. */ });
  }
  async function upgradeTexture() {
    const response = await fetch('/home-entrance/victory-original.jpg', { signal });
    if (response.status !== 200) return;
    const original = await createImageBitmap(await response.blob());
    try {
      if (signal.aborted || gl.isContextLost() || original.width !== 2300 || original.height !== 3485) return;
      upload(original);
      lastTurn = undefined;
      schedule();
    } finally { original.close(); }
  }
  function draw(amount, width, density) {
    if (gl.isContextLost() || signal.aborted) return;
    const pw = Math.round(width * density), ph = Math.round(width * 4 / 3 * density);
    if (canvas.width !== pw || canvas.height !== ph) {
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      gl.viewport(0, 0, pw, ph);
    } else if (amount === lastTurn) return;
    lastTurn = amount;
    const a = (184 - 34 * amount) * Math.PI / 180;
    const c = Math.cos(a), s = Math.sin(a);
    // Lower the viewpoint into the turn to bring both wings into view.
    // Compensate for foreshortening uniformly, without stretching the scan.
    const tilt = (-8.5 - 14.5 * amount * amount) * Math.PI / 180;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    rotation.set([-c, s * st, -s * ct, 0, ct, st, -s, -c * st, c * ct]);
    const rim = projectedTop(plinth);
    const scale = (2 * .885 - .033) / (projectedTop(wings) - rim);
    gl.uniformMatrix3fv(view, false, rotation);
    // Keep the front lip in the short bottom fade, hiding the underside.
    gl.uniform1f(zoom, scale);
    gl.uniform2f(origin, -.28 + .28 * amount * amount, -.967 - scale * rim);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES, indices, gl.UNSIGNED_SHORT, 0);
    if (!canvas.isConnected && !signal.aborted) photo.before(canvas);
  }

  function destroy() {
    canvas.remove();
    gl.deleteBuffer(points);
    gl.deleteBuffer(faces);
    gl.deleteTexture(texture);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return { draw, destroy };
}
