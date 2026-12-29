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
  out vec3 feather;
  out float ambient;

  void main() {
    vec3 p = view * (position - vec3(-.146, .5, -.235));
    vec2 local = origin + zoom * p.xy * vec2(4.0 / 3.0, 1.0);
    gl_Position = vec4(local, -p.z, 1.0);
    surface = view * normal;
    stone = position;
    ambient = occlusion;
    mapping = vec3(photoUV, coverage);
    // The two wings run along different axes. Align the feather rows with
    // the still photo in a 540 x 720 reference frame, before camera rotation.
    vec2 nearWing = vec2(282. + 645. * stone.x, 53. + 590. * (.975 - stone.y) + 32. * (stone.z + .185));
    vec2 farWing = vec2(311. + 515. * stone.z, 59. + 465. * (1. - stone.y));
    float farSide = 1. - smoothstep(-.11, -.07, stone.x);
    float wing = mix(smoothstep(-.095, -.02, stone.x), smoothstep(-.19, -.09, stone.z), farSide);
    feather = vec3(mix(nearWing, farWing, farSide) / vec2(540.,720.), wing * smoothstep(.64,.76,stone.y));
  }`;

const fragment = `#version 300 es
  precision highp float;
  in vec3 stone, surface;
  in vec3 mapping;
  in vec3 feather;
  in float ambient;
  uniform sampler2D photograph;
  uniform sampler2D stoneDetail;
  uniform float mipOffset;
  out vec4 color;

  const vec3 luminance = vec3(.299, .587, .114);

  // Separate fine chisel marks from wider folds. Use the same area of the
  // photograph for comparison at both resolutions and taper strong edges.
  float drapery() {
    float pigment = dot(texture(photograph, mapping.xy, -.45).rgb, luminance);
    float soft = dot(textureLod(photograph, mapping.xy, mipOffset + 2.35).rgb, luminance);
    float broad = dot(textureLod(photograph, mapping.xy, mipOffset + 4.7).rgb, luminance);
    float detail = (1.1 * (pigment - soft) + .35 * (soft - broad)) / (.32 + soft);
    return pigment + detail / (1. + 8. * abs(detail));
  }

  // Reuse the still photo's feather grooves and the pitted surface of its
  // plinth. Subtract the broad lighting and avoid the transparent outline.
  float relief(float base, float up) {
    vec2 rock = vec2(stone.x - .48 * stone.z, stone.y + .08 * (stone.z + .36) + .13 * stone.x * (1. - base));
    vec2 grit = vec2(102.,689.) + abs(fract((rock + vec2(.22,0.)) * vec2(1.23,4.7) + .5) - .5) * vec2(440.,-72.);
    vec2 uv = feather.z > .0 ? feather.xy : grit / vec2(540.,720.);
    vec4 fine = texture(stoneDetail, uv, -.32);
    vec4 local = textureLod(stoneDetail, uv, 3.35);
    float ridges = dot(fine.rgb - local.rgb, luminance);
    if (feather.z == 0.) return (.24 + base * .58) * clamp(ridges, -.18,.18);
    float amount = feather.z * smoothstep(.74,1.,min(fine.a,local.a));
    return amount * (.034 + clamp(1.15 * ridges, -.16, .17) * (1. - .5 * max(up,0.)));
  }

  void main() {
    vec3 n = normalize(surface);
    float key = max(0.0, dot(n, normalize(vec3(-.62, .73, .60))));
    float fill = max(0.0, dot(n, normalize(vec3(.78, .35, .55))));
    float edge = pow(1.0 - abs(n.z), 3.0) * max(n.y, 0.0);
    float light = (.48 + .43 * key + .24 * fill + .10 * edge) * (.34 + .66 * ambient);
    float value = mix(light, .22 + .83 * drapery(), .66 * mapping.z);
    float base = 1. - smoothstep(.074,.115,stone.y);
    value = mix(value, .12 + .74 * light, .78 * base) + relief(base, n.y);
    value *= .78 + .22 * ambient;
    // Warm umber folds and muted stone highlights.
    float tone = pow(clamp(value, 0., 1.), 1.75);
    vec3 marble = mix(vec3(.122,.086,.043), vec3(.635,.598,.546), tone);
    float line = dot(stone, vec3(24.,16.,-9.)) + .8 * sin(43. * stone.y + 12. * stone.z)
               + .13 * sin(106. * (stone.x + stone.y));
    float vein = (1. - smoothstep(.0,.07,abs(sin(line)))) * .022;
    marble -= vein;
    color = vec4(marble, 1.);
  }`;

export async function createVictory(photo, signal, phone, schedule, canUpgrade) {
  const detail = new Image();
  detail.src = '/home-entrance/victory-nguyen.jpg?v=4';
  const response = await fetch('/home-entrance/winged-victory.bin?v=4', { signal });
  if (!response.ok) return null;
  const [data, decoded, hasStill] = await Promise.all([
    response.arrayBuffer(), detail.decode().then(() => true, () => false),
    photo.decode().then(() => true, () => false)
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
  const texture = gl.createTexture(), stoneDetail = gl.createTexture();
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    destroy();
    return null;
  }
  gl.useProgram(program);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const mipOffset = gl.getUniformLocation(program, 'mipOffset');
  function bindMap(unit, name, map) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) {
      const limit = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, limit));
    }
  }
  function upload(image) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  // The fallback is already loaded by Home. A transparent texel leaves
  // the main photograph and lighting intact if the fallback is missing.
  bindMap(1, 'stoneDetail', stoneDetail);
  if (hasStill) upload(photo);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  bindMap(0, 'photograph', texture);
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
    await canUpgrade;
    if (signal.aborted || gl.isContextLost()) return;
    const response = await fetch('/home-entrance/victory-original.jpg?v=4', { signal, priority: 'low' });
    if (response.status !== 200) return;
    const original = await createImageBitmap(await response.blob());
    try {
      if (signal.aborted || gl.isContextLost() || original.width !== 2300 || original.height !== 3485) return;
      upload(original);
      gl.uniform1f(mipOffset, Math.log2(original.height / detail.naturalHeight));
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
    gl.deleteTexture(stoneDetail);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return { draw, destroy };
}
