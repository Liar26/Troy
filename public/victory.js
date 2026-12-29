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
  out vec3 stone, surface;
  out vec3 mapping;
  out float ambient;

  void main() {
    vec3 p = view * (position - vec3(-.146, .5, -.235));
    vec2 local = origin + 1.86 * p.xy * vec2(4.0 / 3.0, 1.0);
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
    float light = (.33 + .57 * key + .25 * fill + .13 * edge) * (.24 + .76 * ambient);
    float detail = .065 * grain(floor(stone * 1120.0)) + .025 * grain(floor(stone * 490.0));
    vec3 marble = mix(vec3(.94,.78,.63), vec3(1.0,.95,.88), smoothstep(.2,1.0,light));
    vec3 litStone = marble * light * (1.0 + detail);

    // UVs follow the scan. Keep the folds and feathers crisp while letting
    // the moving light shade the stone, including surfaces behind the wing.
    vec4 sampleColor = texture(photograph, mapping.xy, -.35);
    vec4 soft = texture(photograph, mapping.xy, 1.7);
    float weight = mapping.z * smoothstep(.5, .98, sampleColor.a) * smoothstep(.3, .9, soft.a);
    vec3 pigment = sampleColor.rgb / max(sampleColor.a, .01);
    vec3 fine = pigment - soft.rgb / max(soft.a, .01);
    // Limit sharpening at the silhouette and keep the scan's moving shadows.
    vec3 engraved = pigment + clamp(.65 * fine, -.10, .10);
    color = vec4(mix(litStone, engraved, .84 * weight), 1.0);
  }`;

export async function createVictory(photo, signal) {
  const response = await fetch('/home-entrance/winged-victory.bin', { signal });
  if (!response.ok) return null;
  const [data, decoded] = await Promise.all([
    response.arrayBuffer(), photo.decode().then(() => true, () => false)
  ]);
  const stride = 16, vertices = 25000, indices = 150000;
  if (signal.aborted || data.byteLength !== vertices * stride + indices * 2) return null;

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
  if (decoded) {
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, photo);
  } else {
    // The scan can still render with its stone material if the photo failed.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  gl.generateMipmap(gl.TEXTURE_2D);
  const view = gl.getUniformLocation(program, 'view');
  const origin = gl.getUniformLocation(program, 'origin');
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
  // Only the bottom tenth of the scan can touch the edge at this camera tilt.
  // Use the same pivot and rotation as the shader to follow the lowest corner.
  const packed = new Int16Array(data, 0, vertices * stride / 2);
  const plinth = [];
  for (let i = 0; i < packed.length; i += stride / 2) {
    const y = packed[i + 1] / 32767;
    if (y < .1) plinth.push(packed[i] / 32767 + .146, y - .5, packed[i + 2] / 32767 + .235);
  }
  const tilt = -8.5 * Math.PI / 180;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const rotation = new Float32Array(9);
  let lastTurn;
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
    rotation.set([-c, s * st, -s * ct, 0, ct, st, -s, -c * st, c * ct]);
    let lowest = Infinity;
    for (let i = 0; i < plinth.length; i += 3) {
      const y = plinth[i] * rotation[1] + plinth[i + 1] * rotation[4] + plinth[i + 2] * rotation[7];
      lowest = Math.min(lowest, y);
    }
    gl.uniformMatrix3fv(view, false, rotation);
    // Keep the sloping underside of the plinth below the screen. The lowest
    // corner extends 2.8% past the edge in every pose, independent of DPR.
    gl.uniform2f(origin, -.28 + .28 * amount * amount, -1.056 - 1.86 * lowest);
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
