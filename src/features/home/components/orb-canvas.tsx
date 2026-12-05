"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";

import { scroller } from "../lib/lenis";
import { orb, orbScreen, VIEW_H } from "../lib/orb";
import { useRiso } from "./riso";

/**
 * Liquid ink. A full-screen metaball field: one main body that follows the `orb` store
 * (so every section's moveOrb still lands), and droplets on springs around it. At rest
 * the droplets circle inside the body and it reads as one wobbling drop of ink. A fast
 * scroll flings them against the scroll direction, they string out into a trail, then
 * the springs pull them back and the ink re-merges.
 *
 * Everything is in CSS pixels with y pointing down, matching orbScreen.
 *
 * Drawn with plain WebGL2: it is one full-screen quad and one shader, so three.js and
 * React Three Fiber (about 230 kB gzipped) are not needed for it. The setup mirrors what
 * they did, so the pixels are the same: colours go in as linear values (three converts
 * sRGB hex), the canvas is premultiplied with three's normal blending, the pixel ratio
 * is clamped to 1..1.5, and the pointer is read from document.body as -1..1.
 */

const DROPS = 4;
const BLOBS = DROPS + 1;
// Droplet size as a fraction of the main radius, and how stiff each one's spring is.
// Small, loose droplets travel furthest on a flick, which is what makes the trail.
const SIZE = [0.46, 0.38, 0.3, 0.24];
const STIFF = [26, 18, 12, 8];
const DAMP = [7, 6, 5, 4.2];

const vertexShader = /* glsl */ `#version 300 es
in vec2 position;
void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const fragmentShader = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform vec2 uRes;      // canvas size in CSS px
uniform float uDpr;
uniform vec3 uBlobs[${BLOBS}]; // x, y (CSS px, y down), radius
uniform vec3 uColor; uniform vec3 uCore;
uniform float uOpacity; uniform float uTime; uniform float uAmp;
uniform vec2 uLight;    // pointer, CSS px
uniform float uDark;    // 0 light theme .. 1 dark theme

void main(){
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uDpr - gl_FragCoord.y) / uDpr;
  float field = 0.0;
  vec2 grad = vec2(0.0); // d(field)/dp, for the wet-ink highlight
  for (int i = 0; i < ${BLOBS}; i++) {
    vec3 b = uBlobs[i];
    vec2 d = p - b.xy;
    // A slow wobble on the outline, so the body never reads as a perfect circle.
    float a = atan(d.y, d.x);
    float wob = 1.0 + uAmp * 0.35 * (sin(a * 3.0 + uTime * 0.9 + float(i)) * 0.6
                                   + sin(a * 5.0 - uTime * 1.3) * 0.4);
    float r = b.z * wob;
    float dd = max(dot(d, d), 1.0);
    field += (r * r) / dd;
    grad += -2.0 * r * r * d / (dd * dd);
  }
  // Surface at field = 1, soft enough for the CSS blur to finish the edge.
  float ink = smoothstep(0.55, 1.15, field);
  vec3 col = mix(uColor, uCore, smoothstep(1.0, 3.0, field));

  // Dark theme: the ink is wet and catches the lamp that follows the pointer. Treat
  // the ink as a surface whose height rises with the field; its slope gives a normal,
  // and a Blinn-Phong glint slides over the rim facing the light.
  if (uDark > 0.001) {
    float R = max(uBlobs[0].z, 1.0);
    float hs = smoothstep(0.6, 2.6, field);
    float dh = hs * (1.0 - hs) * 6.0 / 2.0; // d(height)/d(field), roughly
    vec3 N = normalize(vec3(-grad * dh * R * 0.9, 1.0));
    vec3 L = normalize(vec3(uLight - p, 240.0));
    vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
    // Only curved rims glint; a flat pool would mirror the lamp as a big white disc.
    float slope = smoothstep(0.05, 0.3, length(N.xy));
    float spec = pow(max(dot(N, H), 0.0), 14.0) * slope;
    vec2 toLamp = uLight - p;
    float lamp = exp(-dot(toLamp, toLamp) / (2.0 * 320.0 * 320.0));
    col = mix(col, vec3(0.92, 0.94, 1.0), clamp(spec * 1.6 * lamp, 0.0, 0.85) * uDark);
    col += uColor * 0.25 * lamp * uDark;
  }

  fragColor = vec4(col, ink * uOpacity);
}`;

type Drop = { x: number; y: number; vx: number; vy: number };
type RGB = [number, number, number];

/** Hex to linear RGB, exactly as THREE.Color does under colour management. */
function linear(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => {
    const s = v / 255;
    return s < 0.04045
      ? s * 0.0773993808
      : Math.pow(s * 0.9478672986 + 0.0521327014, 2.4);
  };
  return [c((n >> 16) & 255), c((n >> 8) & 255), c(n & 255)];
}

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
    console.error(gl.getShaderInfoLog(sh));
  return sh;
}

function Ink({
  ink,
  core,
  dark,
}: {
  ink: string;
  core: string;
  dark: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  // Latest props for the render loop, which runs outside React.
  const props = useRef({ color: linear(ink), core: linear(core), dark });
  props.current = { color: linear(ink), core: linear(core), dark };

  useEffect(() => {
    const box = host.current!;
    // A fresh canvas per mount: a canvas keeps its first context for life, so after
    // the cleanup below loses it (and StrictMode remounts in dev), reusing the same
    // element would hand back a dead context.
    const canvas = document.createElement("canvas");
    canvas.style.display = "block";
    box.appendChild(canvas);
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "low-power",
    });
    if (!gl) {
      canvas.remove();
      return;
    }

    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, vertexShader));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fragmentShader));
    gl.bindAttribLocation(prog, 0, "position");
    gl.linkProgram(prog);
    gl.useProgram(prog);

    // The full-screen plane (a 2x2 PlaneGeometry: two triangles).
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, 1, -1, -1, 1, 1, -1, -1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const loc = (n: string) => gl.getUniformLocation(prog, n);
    const U = {
      res: loc("uRes"),
      dpr: loc("uDpr"),
      blobs: loc("uBlobs"),
      color: loc("uColor"),
      core: loc("uCore"),
      opacity: loc("uOpacity"),
      time: loc("uTime"),
      amp: loc("uAmp"),
      light: loc("uLight"),
      dark: loc("uDark"),
    };

    // three's NormalBlending for a transparent material, depth off.
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );
    gl.clearColor(0, 0, 0, 0);

    // Size: CSS px of the host, drawing buffer at dpr clamped to 1..1.5.
    let w = 1;
    let h = 1;
    let dpr = 1;
    const resize = () => {
      const r = box.getBoundingClientRect();
      w = r.width || 1;
      h = r.height || 1;
      dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    window.addEventListener("resize", resize);

    // Pointer as -1..1 with y up, read from document.body like R3F's eventSource.
    const pointer = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => {
      pointer.x = (e.clientX / w) * 2 - 1;
      pointer.y = -(e.clientY / h) * 2 + 1;
    };
    document.body.addEventListener("pointermove", onMove, { passive: true });

    // Simulation state, as before.
    const body = { x: NaN, y: NaN, r: 0 };
    let drops: Drop[] = [];
    const blobs = new Float32Array(BLOBS * 3);
    let time = 0;
    let amp = orb.amp;
    let opacity = 0;
    let darkMix = 0;

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const d = Math.min(Math.max((now - last) / 1000, 0), 1 / 30);
      last = now;
      const t = (time += d);
      const k = (rate: number) => 1 - Math.exp(-rate * d);

      // Main body: section target plus a gentle lean toward the pointer.
      const tx = w / 2 + orb.x * (w / 2) + pointer.x * 24;
      const ty = h / 2 - orb.y * (h / 2) - pointer.y * 16;
      const tr = (orb.scale * (1 + Math.sin(t * 0.6) * 0.025) * h) / VIEW_H;
      const b = body;
      if (Number.isNaN(b.x)) Object.assign(b, { x: tx, y: ty, r: tr });
      b.x += (tx - b.x) * k(2.4);
      b.y += (ty - b.y) * k(2.4);
      b.r += (tr - b.r) * k(2.2);

      if (!drops.length)
        drops = SIZE.map(() => ({ x: b.x, y: b.y, vx: 0, vy: 0 }));

      // Lenis velocity is px per frame at 60fps. Content moves up when scrolling down,
      // so the ink is flung the other way, like liquid left behind.
      const flick = (scroller.lenis?.velocity ?? 0) * 60;

      drops.forEach((p, i) => {
        // Rest position: a slow orbit inside the body.
        const a = t * (0.35 + i * 0.11) + i * 1.9;
        const ox = b.x + Math.cos(a) * b.r * 0.42;
        const oy = b.y + Math.sin(a * 1.3) * b.r * 0.34;
        p.vx += ((ox - p.x) * STIFF[i] - p.vx * DAMP[i]) * d;
        p.vy += ((oy - p.y) * STIFF[i] - p.vy * DAMP[i]) * d;
        // Scroll flick, stronger for the loose droplets, plus a slight drip.
        p.vy += flick * (0.9 + i * 0.35) * d;
        p.vy += 40 * d;
        p.x += p.vx * d;
        p.y += p.vy * d;
        // Never let a hard flick throw ink off into the page: cap the stretch.
        const dx = p.x - b.x;
        const dy = p.y - b.y;
        const dist = Math.hypot(dx, dy);
        const max = b.r * 2.6;
        if (dist > max) {
          p.x = b.x + (dx / dist) * max;
          p.y = b.y + (dy / dist) * max;
        }
      });

      blobs.set([b.x, b.y, b.r * 0.78], 0);
      drops.forEach((p, i) =>
        blobs.set([p.x, p.y, b.r * SIZE[i] * 0.78], (i + 1) * 3),
      );
      amp += (orb.amp - amp) * k(2);
      opacity += (orb.opacity - opacity) * k(1.6);
      const { color, core: coreRGB, dark: isDark } = props.current;
      darkMix += ((isDark ? 1 : 0) - darkMix) * k(3);

      gl.uniform2f(U.res, w, h);
      gl.uniform1f(U.dpr, dpr);
      gl.uniform3fv(U.blobs, blobs);
      gl.uniform3fv(U.color, color);
      gl.uniform3fv(U.core, coreRGB);
      gl.uniform1f(U.opacity, opacity);
      gl.uniform1f(U.time, t);
      gl.uniform1f(U.amp, amp);
      // The lamp: pointer in CSS px, faded in with the theme.
      gl.uniform2f(
        U.light,
        ((pointer.x + 1) / 2) * w,
        ((1 - pointer.y) / 2) * h,
      );
      gl.uniform1f(U.dark, darkMix);

      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // Publish the main body for the ink-through-type effect.
      orbScreen.cx = b.x;
      orbScreen.cy = b.y;
      orbScreen.r = b.r;
      orbScreen.opacity = opacity;
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", resize);
      document.body.removeEventListener("pointermove", onMove);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    };
  }, []);

  return (
    <div
      ref={host}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        overflow: "hidden",
      }}
    />
  );
}

export default function OrbCanvas() {
  const riso = useRiso();
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";

  return (
    <>
      <Lamp on={dark} />
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-0"
        // Lighter than the old orb's blur, so the liquid edge and droplets still read.
        style={{ filter: "blur(clamp(6px, 0.9vw, 14px))" }}
      >
        <Ink
          ink={riso ? "#ff48b0" : dark ? "#4a5ef0" : "#1d3bd1"}
          core={riso ? "#ff2a9d" : dark ? "#1c2fc9" : "#1530c4"}
          dark={dark}
        />
      </div>
    </>
  );
}

/**
 * Dark theme only: a soft pool of light that follows the pointer across the page, like
 * a desk lamp over a dark sheet. The ink catches the same lamp in the shader above.
 */
function Lamp({ on }: { on: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onMove = (e: PointerEvent) => {
      el.style.setProperty("--lx", `${e.clientX}px`);
      el.style.setProperty("--ly", `${e.clientY}px`);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-0 transition-opacity duration-700"
      style={{
        opacity: on ? 1 : 0,
        background:
          "radial-gradient(circle 420px at var(--lx, 50%) var(--ly, 40%), rgba(255, 255, 255, 0.07), transparent 70%)",
      }}
    />
  );
}
