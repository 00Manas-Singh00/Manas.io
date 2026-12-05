/**
 * Phones only: a light you move by tilting the phone. It lights two things:
 *
 *  - `[data-foil]` type is foil-stamped: a bright band runs across the letters, and
 *    where it sits follows the tilt. Each letter is an `.ink-leaf` (lib/ink.ts), which
 *    paints through `--ink-base`; we hand each leaf the band's position in its own px
 *    (`--fx`), so the band is continuous across a word rather than repeated per letter.
 *  - `[data-deboss]` type is pressed into the paper: a shadow and a highlight on
 *    opposite edges, offset by the light's direction (`--lx`/`--ly` on <html>).
 *
 * Android sends orientation straight away; iOS needs a tap (see requestTilt). Until
 * tilt arrives, or if it never does, the light drifts with the scroll instead, so the
 * foil still moves. Reduced motion gets a fixed light.
 */

type Leaf = { el: HTMLElement; root: HTMLElement };

const clamp = (v: number) => Math.max(-1, Math.min(1, v));

let tilt: { x: number; y: number } | null = null;
let base: number | null = null;

function onOrientation(e: DeviceOrientationEvent) {
  if (e.gamma == null || e.beta == null) return;
  // People hold a phone at all sorts of angles: measure tilt from where they hold
  // it, and let that rest point follow slowly, so holding still settles the light.
  base = base == null ? e.beta : base + (e.beta - base) * 0.02;
  tilt = { x: clamp(e.gamma / 28), y: clamp((e.beta - base) / 22) };
}

type PermissionedOrientation = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

/** True where tilt needs a tap first (iOS Safari). */
export function tiltNeedsPermission() {
  return (
    typeof DeviceOrientationEvent !== "undefined" &&
    typeof (DeviceOrientationEvent as PermissionedOrientation)
      .requestPermission === "function"
  );
}

/** Call from a tap. Resolves true once tilt is flowing. */
export async function requestTilt() {
  const D = DeviceOrientationEvent as PermissionedOrientation;
  try {
    const state = await D.requestPermission?.();
    if (state !== "granted") return false;
    window.addEventListener("deviceorientation", onOrientation);
    return true;
  } catch {
    return false;
  }
}

export function startFoil() {
  if (!window.matchMedia("(pointer: coarse)").matches) return () => {};
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const root = document.documentElement;
  root.classList.add("foil");

  if (!reduce && !tiltNeedsPermission())
    window.addEventListener("deviceorientation", onOrientation);

  let leaves: Leaf[] = [];
  const collect = () => {
    leaves = [];
    document.querySelectorAll<HTMLElement>("[data-foil]").forEach((r) => {
      const els = r.classList.contains("ink-leaf")
        ? [r]
        : [...r.querySelectorAll<HTMLElement>(".ink-leaf")];
      els.forEach((el) => leaves.push({ el, root: r }));
    });
  };

  let x = -0.35;
  let y = -0.5;
  let frame = 0;
  let raf = 0;
  let last = { x: NaN, y: NaN };
  const t0 = performance.now();
  let prev = t0;

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    // ink.ts tags the leaves and SplitText re-creates them: re-scan now and then.
    if (frame++ % 30 === 0) collect();

    let tx = -0.35;
    let ty = -0.5;
    if (!reduce) {
      if (tilt) {
        tx = tilt.x;
        ty = tilt.y;
      } else {
        const s = window.scrollY;
        const t = (now - t0) / 1000;
        tx = Math.sin(s / 420 + t * 0.35) * 0.75;
        ty = Math.cos(s / 640 + t * 0.2) * 0.45;
      }
    }
    // Smoothed by time, not frames, so a slow phone settles as fast as a quick one.
    const k = 1 - Math.exp(-Math.min((now - prev) / 1000, 0.1) * 8);
    prev = now;
    x += (tx - x) * k;
    y += (ty - y) * k;

    // Only write when the light has moved enough to show.
    if (
      Math.abs(x - last.x) < 0.004 &&
      Math.abs(y - last.y) < 0.004 &&
      frame % 15
    )
      return;
    last = { x, y };
    root.style.setProperty("--lx", x.toFixed(3));
    root.style.setProperty("--ly", y.toFixed(3));

    // Reads first, then writes. Roots off screen are skipped.
    const H = window.innerHeight;
    const rootBox = new Map<HTMLElement, DOMRect | null>();
    const writes: [HTMLElement, number][] = [];
    for (const { el, root: r } of leaves) {
      let rb = rootBox.get(r);
      if (rb === undefined) {
        const b = r.getBoundingClientRect();
        rb = b.bottom > 0 && b.top < H && b.width > 0 ? b : null;
        rootBox.set(r, rb);
      }
      if (!rb) continue;
      // The band crosses the whole word as the phone tilts from side to side.
      const bandX = rb.left + ((x + 1) / 2) * rb.width;
      const b = el.getBoundingClientRect();
      const scale = el.offsetWidth ? el.offsetWidth / (b.width || 1) : 1;
      writes.push([el, (bandX - b.left) * scale]);
    }
    for (const [el, fx] of writes) el.style.setProperty("--fx", `${fx}px`);
  };
  raf = requestAnimationFrame(tick);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("deviceorientation", onOrientation);
    root.classList.remove("foil");
    root.style.removeProperty("--lx");
    root.style.removeProperty("--ly");
    leaves.forEach(({ el }) => el.style.removeProperty("--fx"));
  };
}
