import { containRect, type Size } from "~/utils/frameRect";

/**
 * Draws the live preview at the size it has on screen. The camera only streams
 * 1280x720, and letting the browser stretch that over a Retina window is soft.
 * The frame is enlarged along its edges, then sharpened where there is contrast.
 */
export interface PreviewUpscaler {
  /** False when this frame could not be drawn, so the caller must draw it itself. */
  draw(frame: VideoFrame, size: Size): boolean;
  /** The last frame as it came, neither enlarged nor sharpened. */
  snapshot(): HTMLCanvasElement | null;
  dispose(): void;
}

/** 4K. Beyond three times the source there is nothing left to bring out. */
const MAX_PIXELS = 3840 * 2160;

/** A graphics driver that keeps failing is left alone after this many times. */
const MAX_LOSSES = 3;

/**
 * How many pixels to draw for a box on screen: the ones the picture covers, or
 * the frame's own size when it is not enlarged at all.
 */
export function outputSize(frame: Size, box: Size, pixelRatio: number): Size {
  const stage = {
    width: Math.round(box.width * pixelRatio),
    height: Math.round(box.height * pixelRatio),
  };
  const shown = containRect(stage, frame);
  if (!shown || shown.width <= frame.width) return frame;
  const cap = Math.min(1, Math.sqrt(MAX_PIXELS / (shown.width * shown.height)));
  const size =
    cap < 1
      ? { width: Math.round(shown.width * cap), height: Math.round(shown.height * cap) }
      : {
          width: evenlyInside(shown.width, stage.width),
          height: evenlyInside(shown.height, stage.height),
        };
  return size.width < frame.width || size.height < frame.height ? frame : size;
}

/** Whole pixels, with whole pixels on both sides, or centring blurs the picture by half a one. */
function evenlyInside(length: number, stage: number) {
  return stage - 2 * Math.round((stage - length) / 2);
}

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

const PLAIN = `#version 300 es
precision highp float;
uniform sampler2D source;
uniform vec4 area;
out vec4 color;
void main() {
  vec2 at = (gl_FragCoord.xy - area.xy) / area.zw;
  color = vec4(texture(source, vec2(at.x, 1.0 - at.y)).rgb, 1.0);
}`;

/** Kept inside the shaders, so that it is still there in a minified build. */
const FSR_NOTICE = `
// Ported from AMD FidelityFX Super Resolution 1.0 (ffx_fsr1.h, v1.20210629).
//
// Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.
`;

/** EASU: a 12-tap Lanczos-like kernel, turned and stretched along the local edge. */
const ENLARGE = `#version 300 es
${FSR_NOTICE}
precision highp float;
uniform sampler2D source;
uniform vec2 size;
out vec4 color;

ivec2 last;
vec3 at(ivec2 p) { return texelFetch(source, clamp(p, ivec2(0), last), 0).rgb; }
float luma(vec3 c) { return c.g + 0.5 * (c.r + c.b); }

//    a
//  b c d
//    e
void edge(inout vec2 dir, inout float len, float w, float a, float b, float c, float d, float e) {
  vec2 step = vec2(d - b, e - a);
  vec2 steepest = vec2(max(abs(d - c), abs(c - b)), max(abs(e - c), abs(c - a)));
  dir += step * w;
  vec2 l = clamp(abs(step) / max(steepest, vec2(1e-5)), 0.0, 1.0);
  len += dot(l, l) * w;
}

void tap(inout vec4 sum, vec2 off, vec2 dir, vec2 len, float lobe, float clip, vec3 c) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len;
  float d2 = min(dot(v, v), clip);
  float base = 0.4 * d2 - 1.0;
  float window = lobe * d2 - 1.0;
  float w = (25.0 / 16.0 * base * base - 9.0 / 16.0) * window * window;
  sum += vec4(c * w, w);
}

void main() {
  ivec2 from = textureSize(source, 0);
  last = from - 1;
  vec2 pp = gl_FragCoord.xy * vec2(from) / size - 0.5;
  ivec2 fp = ivec2(floor(pp));
  pp = fract(pp);

  //    b c
  //  e f g h
  //  i j k l
  //    n o
  vec3 b = at(fp + ivec2(0, -1)), c = at(fp + ivec2(1, -1));
  vec3 e = at(fp + ivec2(-1, 0)), f = at(fp), g = at(fp + ivec2(1, 0)), h = at(fp + ivec2(2, 0));
  vec3 i = at(fp + ivec2(-1, 1)), j = at(fp + ivec2(0, 1)), k = at(fp + 1), l = at(fp + ivec2(2, 1));
  vec3 n = at(fp + ivec2(0, 2)), o = at(fp + ivec2(1, 2));
  float fL = luma(f), gL = luma(g), jL = luma(j), kL = luma(k);

  vec2 dir = vec2(0.0);
  float len = 0.0;
  edge(dir, len, (1.0 - pp.x) * (1.0 - pp.y), luma(b), luma(e), fL, gL, jL);
  edge(dir, len, pp.x * (1.0 - pp.y), luma(c), fL, gL, luma(h), kL);
  edge(dir, len, (1.0 - pp.x) * pp.y, fL, luma(i), jL, kL, luma(n));
  edge(dir, len, pp.x * pp.y, gL, jL, kL, luma(l), luma(o));

  float dir2 = dot(dir, dir);
  dir = dir2 < 1.0 / 32768.0 ? vec2(1.0, 0.0) : dir * inversesqrt(dir2);
  len *= 0.5;
  len *= len;
  float stretch = 1.0 / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lobe = 0.5 + (0.25 - 0.04 - 0.5) * len;
  float clip = 1.0 / lobe;

  vec4 sum = vec4(0.0);
  tap(sum, vec2(0.0, -1.0) - pp, dir, len2, lobe, clip, b);
  tap(sum, vec2(1.0, -1.0) - pp, dir, len2, lobe, clip, c);
  tap(sum, vec2(-1.0, 1.0) - pp, dir, len2, lobe, clip, i);
  tap(sum, vec2(0.0, 1.0) - pp, dir, len2, lobe, clip, j);
  tap(sum, -pp, dir, len2, lobe, clip, f);
  tap(sum, vec2(-1.0, 0.0) - pp, dir, len2, lobe, clip, e);
  tap(sum, vec2(1.0, 1.0) - pp, dir, len2, lobe, clip, k);
  tap(sum, vec2(2.0, 1.0) - pp, dir, len2, lobe, clip, l);
  tap(sum, vec2(2.0, 0.0) - pp, dir, len2, lobe, clip, h);
  tap(sum, vec2(1.0, 0.0) - pp, dir, len2, lobe, clip, g);
  tap(sum, vec2(1.0, 2.0) - pp, dir, len2, lobe, clip, o);
  tap(sum, vec2(0.0, 2.0) - pp, dir, len2, lobe, clip, n);

  // Staying within the four nearest pixels is what keeps ringing out.
  color = vec4(clamp(sum.rgb / sum.a, min(min(f, g), min(j, k)), max(max(f, g), max(j, k))), 1.0);
}`;

/** RCAS, with its noise limiter on: as sharp as fits without clipping, less on grain. */
const SHARPEN = `#version 300 es
${FSR_NOTICE}
precision highp float;
uniform sampler2D source;
const float SHARPNESS = 0.7;
const float LIMIT = 0.25 - 1.0 / 16.0;
out vec4 color;

ivec2 last;
vec3 at(ivec2 p) { return texelFetch(source, clamp(p, ivec2(0), last), 0).rgb; }
float luma(vec3 c) { return c.g + 0.5 * (c.r + c.b); }

void main() {
  last = textureSize(source, 0) - 1;
  ivec2 p = ivec2(gl_FragCoord.xy);
  p.y = last.y - p.y;
  //    b
  //  d e f
  //    h
  vec3 b = at(p + ivec2(0, -1)), d = at(p + ivec2(-1, 0)), e = at(p);
  vec3 f = at(p + ivec2(1, 0)), h = at(p + ivec2(0, 1));
  float bL = luma(b), dL = luma(d), eL = luma(e), fL = luma(f), hL = luma(h);

  float range = max(max(max(bL, dL), max(fL, hL)), eL) - min(min(min(bL, dL), min(fL, hL)), eL);
  float noise = clamp(abs(0.25 * (bL + dL + fL + hL) - eL) / max(range, 1e-5), 0.0, 1.0);

  vec3 low = min(min(b, d), min(f, h));
  vec3 high = max(max(b, d), max(f, h));
  vec3 hitMin = min(low, e) / max(4.0 * high, vec3(1e-5));
  vec3 hitMax = (1.0 - max(high, e)) / min(4.0 * low - 4.0, vec3(-1e-5));
  vec3 lobes = max(-hitMin, hitMax);
  float lobe = clamp(max(lobes.r, max(lobes.g, lobes.b)), -LIMIT, 0.0) * SHARPNESS;
  lobe *= 1.0 - 0.5 * noise;
  color = vec4((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 1.0);
}`;

function compile(gl: WebGL2RenderingContext, fragment: string): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

function createTexture(gl: WebGL2RenderingContext, filter: number) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/** Everything that lives on the graphics card, and is gone when the context is. */
function createPipeline(gl: WebGL2RenderingContext) {
  const plain = compile(gl, PLAIN);
  const enlarge = compile(gl, ENLARGE);
  const sharpen = compile(gl, SHARPEN);
  const source = createTexture(gl, gl.LINEAR);
  const enlarged = createTexture(gl, gl.NEAREST);
  const framebuffer = gl.createFramebuffer();

  function release() {
    for (const program of [plain, enlarge, sharpen]) gl.deleteProgram(program);
    gl.deleteTexture(source);
    gl.deleteTexture(enlarged);
    gl.deleteFramebuffer(framebuffer);
  }
  if (!plain || !enlarge || !sharpen) {
    release();
    return null;
  }

  const area = gl.getUniformLocation(plain, "area");
  const size = gl.getUniformLocation(enlarge, "size");
  let width = 0;
  let height = 0;

  function drawPlain(x: number, y: number, w: number, h: number) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(x, y, w, h);
    gl.useProgram(plain);
    gl.uniform4f(area, x, y, w, h);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function drawEnlarged(w: number, h: number) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    if (width !== w || height !== h) {
      width = w;
      height = h;
      gl.bindTexture(gl.TEXTURE_2D, enlarged);
      // Ten bits, so that sharpening does not bring out steps in a smooth sky.
      const type = gl.UNSIGNED_INT_2_10_10_10_REV;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, w, h, 0, gl.RGBA, type, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, enlarged, 0);
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(enlarge);
    gl.uniform2f(size, w, h);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(sharpen);
    gl.bindTexture(gl.TEXTURE_2D, enlarged);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function upload(frame: VideoFrame) {
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
  }

  return { upload, drawPlain, drawEnlarged, release };
}

/** Some systems take a video frame without complaint and leave the texture black. */
function cameOutBlack(
  gl: WebGL2RenderingContext,
  drawPlain: (x: number, y: number, w: number, h: number) => void,
  frame: VideoFrame,
) {
  const [w, h] = [16, 16];
  const probe = document.createElement("canvas");
  probe.width = w;
  probe.height = h;
  const context = probe.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  context.drawImage(frame, 0, 0, w, h);
  const expected = context.getImageData(0, 0, w, h).data;
  const drawn = new Uint8Array(w * h * 4);
  drawPlain(0, 0, w, h);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, drawn);
  const brightest = (pixels: ArrayLike<number>) =>
    Array.from(pixels).reduce((most, value, i) => (i % 4 === 3 ? most : Math.max(most, value)), 0);
  return brightest(drawn) < 4 && brightest(expected) > 40;
}

/** Null when this system can't do it. The canvas is then of no use for 2D either. */
export function createPreviewUpscaler(canvas: HTMLCanvasElement): PreviewUpscaler | null {
  const context = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!context) return null;
  const gl = context;

  let pipeline = createPipeline(gl);
  if (!pipeline) return null;
  let losses = 0;
  /** What was drawn last, or null when there is nothing on the graphics card. */
  let drawn: { frame: Size; output: Size } | null = null;

  function onLost(event: Event) {
    pipeline = null;
    drawn = null;
    // Without this the browser never gives the context back.
    if (++losses < MAX_LOSSES) event.preventDefault();
  }
  function onRestored() {
    pipeline = createPipeline(gl);
  }
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  function render(frame: Size, output: Size) {
    if (output.width === frame.width && output.height === frame.height) {
      pipeline?.drawPlain(0, 0, output.width, output.height);
    } else {
      pipeline?.drawEnlarged(output.width, output.height);
    }
  }

  function draw(frame: VideoFrame, output: Size): boolean {
    if (!pipeline || gl.isContextLost()) return false;
    const first = !drawn;
    const { displayWidth: width, displayHeight: height } = frame;
    const resized = canvas.width !== output.width || canvas.height !== output.height;
    try {
      pipeline.upload(frame);
      if (resized) {
        canvas.width = output.width;
        canvas.height = output.height;
      }
      if (first && cameOutBlack(gl, pipeline.drawPlain, frame)) throw new Error("black frame");
      if (drawn?.frame.width !== width || drawn.frame.height !== height || resized) {
        drawn = { frame: { width, height }, output };
      }
      render(drawn.frame, output);
      // Asking for errors waits for the graphics card, so not on every frame.
      if ((first || resized) && gl.getError() !== gl.NO_ERROR) throw new Error("not drawn");
      return true;
    } catch {
      // Not a passing fault: the same frame would fail the same way next time.
      pipeline?.release();
      pipeline = null;
      drawn = null;
      return false;
    }
  }

  function snapshot(): HTMLCanvasElement | null {
    if (!pipeline || !drawn || gl.isContextLost()) return null;
    const { frame, output } = drawn;
    const copy = document.createElement("canvas");
    copy.width = frame.width;
    copy.height = frame.height;
    // The drawing buffer is only readable in the same task it was drawn in, so the
    // plain frame goes into its top-left corner, and the picture back over it.
    pipeline.drawPlain(0, output.height - frame.height, frame.width, frame.height);
    copy.getContext("2d")?.drawImage(canvas, 0, 0);
    render(frame, output);
    return copy;
  }

  function dispose() {
    canvas.removeEventListener("webglcontextlost", onLost);
    canvas.removeEventListener("webglcontextrestored", onRestored);
    pipeline?.release();
    pipeline = null;
    drawn = null;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  return { draw, snapshot, dispose };
}
