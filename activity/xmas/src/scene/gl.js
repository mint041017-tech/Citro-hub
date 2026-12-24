// WebGL2 的几个小工具：编译程序、等编译完、收集 uniform、建贴图与帧缓冲

/** 只提交编译，不等结果，多个程序可以并行编译 */
export function compile(gl, [vertex, fragment]) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type);
    if (!shader) continue;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}

/** 等一批程序编译完，期间不卡主线程。有一个失败就返回 false 并把日志打出来 */
export async function compiled(gl, programs, label) {
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const pending = () => programs.some((program) => !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR));
  while (parallel && !gl.isContextLost() && pending()) await new Promise((next) => setTimeout(next, 16));
  const broken = programs.find((program) => !gl.getProgramParameter(program, gl.LINK_STATUS));
  if (!broken) return true;
  const logs = (gl.getAttachedShaders(broken) ?? []).map((shader) => gl.getShaderInfoLog(shader));
  console.error(`${label}着色器编译失败`, gl.getProgramInfoLog(broken), ...logs);
  return false;
}

/** 程序里用到的全部 uniform，按名字取；同时把调色板绑到 0 号槽、烟花绑到 1 号槽 */
export function uniformsOf(gl, program) {
  const uniforms = {};
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(program, i);
    uniforms[name.replace(/\[0\]$/, '')] = gl.getUniformLocation(program, name);
  }
  ['Palette', 'Shells'].forEach((name, slot) => {
    const block = gl.getUniformBlockIndex(program, name);
    if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, block, slot);
  });
  return uniforms;
}

export function staticBuffer(gl, data) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return buffer;
}

/** 几个 float 分量交错排在一个缓冲里。divisor 为 1 时每个实例取一份；capacity 给出时按这个数量分配会变的缓冲；indices 给出时按索引画 */
export function vertexArray(gl, buffer, sizes, { divisor = 0, capacity = 0, indices = null } = {}) {
  const array = gl.createVertexArray();
  const stride = sizes.reduce((sum, size) => sum + size) * 4;
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  if (capacity) gl.bufferData(gl.ARRAY_BUFFER, capacity * stride, gl.DYNAMIC_DRAW);
  if (indices) {
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  }
  let offset = 0;
  sizes.forEach((size, location) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(location, divisor);
    offset += size * 4;
  });
  gl.bindVertexArray(null);
  return array;
}

function clampEdges(gl, target) {
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

/** 照片用的贴图：带 mipmap，斜着看也清楚。layers 大于 0 时是贴图数组 */
export function photoTexture(gl, { width, height }, layers = 0) {
  const target = layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
  const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
  const texture = gl.createTexture();
  gl.bindTexture(target, texture);
  if (layers) gl.texStorage3D(target, levels, gl.SRGB8_ALPHA8, width, height, layers);
  else gl.texStorage2D(target, levels, gl.SRGB8_ALPHA8, width, height);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  clampEdges(gl, target);
  const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic');
  if (anisotropic) gl.texParameterf(target, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  return texture;
}

/** 由画布生成一张不带 mipmap 的贴图 */
export function canvasTexture(gl, canvas) {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  clampEdges(gl, gl.TEXTURE_2D);
  return texture;
}

/** 按格子取数的表，每格四个字节 */
export function tableTexture(gl, data, size) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return texture;
}

/** 画到贴图上的帧缓冲 */
export function renderTarget(gl, width, height, { internal, format, type }) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  clampEdges(gl, gl.TEXTURE_2D);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return { framebuffer, texture, width, height };
}
