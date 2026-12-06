/**
 * Page-fold physics for the case-study zine (components/zine.tsx).
 *
 * A page turns the way paper does: you hold a corner and the sheet creases along a
 * straight fold line. The fold line is the perpendicular bisector between where the
 * corner rests (C) and where it is now (P). Everything on C's side of it is folded
 * over, so it is drawn mirrored across the line, showing the back of the sheet, and
 * the page underneath shows through where it lifted away.
 *
 * The corner is a point mass on a spring. While you drag, it chases the pointer; let go
 * and it swings to the far side (or back) on a softer spring, so it overshoots a little
 * and settles. Paper doesn't stretch, so after every step the corner is held within
 * reach of the spine: no further from the spine corner on its own edge than the page's
 * width, and no further from the opposite spine corner than the page's diagonal. That
 * constraint is what makes a released page swing along an arc instead of sliding.
 *
 * Geometry is worked in "turn space": the spine is x = 0 and the turning page lies on
 * x in [0, W]. A page turning back from the left is the same problem mirrored.
 */

type V2 = { x: number; y: number };
/** CSS matrix(a, b, c, d, e, f): x' = a x + c y + e, y' = b x + d y + f. */
type M = [number, number, number, number, number, number];

const I: M = [1, 0, 0, 1, 0, 0];
const mul = (p: M, q: M): M => [
  p[0] * q[0] + p[2] * q[1],
  p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3],
  p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4],
  p[1] * q[4] + p[3] * q[5] + p[5],
];
const apply = (m: M, v: V2): V2 => ({
  x: m[0] * v.x + m[2] * v.y + m[4],
  y: m[1] * v.x + m[3] * v.y + m[5],
});
const css = (m: M) => `matrix(${m.map((n) => n.toFixed(4)).join(",")})`;
const poly = (pts: V2[]) =>
  pts.length < 3
    ? "polygon(0 0, 0 0, 0 0)"
    : `polygon(${pts.map((p) => `${p.x.toFixed(2)}px ${p.y.toFixed(2)}px`).join(",")})`;
const len = (v: V2) => Math.hypot(v.x, v.y);
const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: V2, b: V2) => a.x * b.x + a.y * b.y;

/** Clip a convex polygon to the half-plane where side(p) >= 0. */
function clip(pts: V2[], side: (p: V2) => number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0) out.push(a);
    if (sa >= 0 !== sb >= 0) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/** A linear-gradient running along `dir` from the line through `at`, in px. */
function gradient(
  box: { w: number; h: number },
  dir: V2,
  at: V2,
  stops: [number, string][],
) {
  const deg = (Math.atan2(dir.x, -dir.y) * 180) / Math.PI;
  const span = Math.abs(box.w * dir.x) + Math.abs(box.h * dir.y);
  const start = {
    x: box.w / 2 - (dir.x * span) / 2,
    y: box.h / 2 - (dir.y * span) / 2,
  };
  const s0 = dot(sub(at, start), dir);
  return `linear-gradient(${deg.toFixed(2)}deg, ${stops
    .map(([o, c]) => `${c} ${(s0 + o).toFixed(1)}px`)
    .join(", ")})`;
}

export type FoldSide = "right" | "left";
type Mode = "drag" | "turn" | "return" | "auto" | "peek";

export class PageFold {
  private W: number;
  private H: number;
  private side: FoldSide;
  private C: V2; // the corner at rest
  private D: V2; // the corner once turned
  private P: V2;
  private V: V2 = { x: 0, y: 0 };
  private mode: Mode = "drag";
  private grabAt: V2 = { x: 0, y: 0 };
  private pointer: V2 = { x: 0, y: 0 };
  private t = 0;
  private raf = 0;
  private last = 0;
  private done = false;

  private host: HTMLElement;
  private layer: HTMLDivElement;
  private vis: HTMLDivElement;
  private flapWrap: HTMLDivElement;
  private flap: HTMLDivElement;
  private flapShade: HTMLDivElement;
  private underShade: HTMLDivElement;
  private T: M; // turn space -> book
  private Avis: M; // visible side's own px -> turn space
  private Arev: M; // reverse side's own px -> paper position in turn space

  constructor(
    private opts: {
      /** The book: the layer is drawn inside it, in its px. */
      host: HTMLElement;
      /** The side of the turning sheet that faces up now, and its other side. */
      visible: HTMLElement;
      reverse: HTMLElement;
      side: FoldSide;
      W: number;
      H: number;
      corner: "top" | "bottom";
      /** Called once: true if the page went over, false if it fell back. */
      onDone: (turned: boolean) => void;
    },
  ) {
    const { host, W, H, side } = opts;
    this.host = host;
    this.W = W;
    this.H = H;
    this.side = side;
    const cy = opts.corner === "top" ? 0 : H;
    this.C = { x: W, y: cy };
    this.D = { x: -W, y: cy };
    this.P = { ...this.C };

    const mirror: M = [-1, 0, 0, 1, W, 0]; // x -> W - x
    this.T = side === "right" ? [1, 0, 0, 1, W, 0] : mirror;
    this.Avis = side === "right" ? I : mirror;
    this.Arev = side === "right" ? mirror : I;

    const el = (cls: string) => {
      const d = document.createElement("div");
      d.className = cls;
      return d;
    };
    this.layer = el("zine-fold");
    this.layer.setAttribute("aria-hidden", "true");
    this.vis = el("zine-fold-sheet");
    this.vis.append(copyFace(opts.visible));
    this.underShade = el("zine-fold-shade");
    this.flapWrap = el("zine-fold-flapwrap");
    this.flap = el("zine-fold-sheet");
    this.flap.append(copyFace(opts.reverse));
    this.flapShade = el("zine-fold-shade");
    this.flapWrap.append(this.flap, this.flapShade);
    this.layer.append(this.underShade, this.vis, this.flapWrap);
    for (const s of [this.vis, this.flap]) {
      s.style.width = `${W}px`;
      s.style.height = `${H}px`;
    }
    for (const s of [this.underShade, this.flapShade]) {
      s.style.width = `${2 * W}px`;
      s.style.height = `${H}px`;
      // Shades live in turn space shifted by W, so they can reach across the spine.
      s.style.transform = css(mul(this.T, [1, 0, 0, 1, -W, 0]));
    }
    host.append(this.layer);
    this.render();
  }

  /** Book-element px for a pointer, mapped into turn space. */
  toTurn(clientX: number, clientY: number): V2 {
    const r = this.host.getBoundingClientRect();
    const bx = ((clientX - r.left) * (2 * this.W)) / (r.width || 1);
    const by = ((clientY - r.top) * this.H) / (r.height || 1);
    return { x: this.side === "right" ? bx - this.W : this.W - bx, y: by };
  }

  grab(clientX: number, clientY: number) {
    this.mode = "drag";
    this.grabAt = this.toTurn(clientX, clientY);
    this.pointer = { ...this.grabAt };
    this.run();
  }

  move(clientX: number, clientY: number) {
    this.pointer = this.toTurn(clientX, clientY);
  }

  /** Let go: over if it is past the middle or flicked toward the spine. */
  release() {
    const over = this.P.x < this.W * 0.45 || this.V.x < -650;
    this.mode = over ? "turn" : "return";
    this.run();
    return over;
  }

  /** A whole turn on its own, for clicks, buttons and arrow keys. */
  auto() {
    this.mode = "auto";
    this.t = 0;
    this.run();
  }

  /** Lift the corner a little and let it drop back: "this opens". */
  peek() {
    this.mode = "peek";
    this.t = 0;
    this.run();
  }

  /** True while a hand is on the page. */
  get dragging() {
    return this.mode === "drag" && !this.done;
  }

  /** Jump to the end of a turn already under way (a new key press won't wait). */
  finishNow() {
    if (this.done || this.mode === "drag") return;
    cancelAnimationFrame(this.raf);
    this.done = true;
    const over = this.mode === "turn" || this.mode === "auto";
    this.P = over ? { ...this.D } : { ...this.C };
    this.render();
    this.opts.onDone(over);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.layer.remove();
  }

  private target(): V2 {
    const { C, D, W, H } = this;
    switch (this.mode) {
      case "drag":
        return {
          x: C.x + this.pointer.x - this.grabAt.x,
          y: C.y + this.pointer.y - this.grabAt.y,
        };
      case "turn":
        return D;
      case "return":
        return C;
      case "auto": {
        // Lift toward the middle of the page first, then lay it down on the far side.
        const u = Math.min(1, this.t / 0.5);
        const k = { x: W * 0.3, y: C.y === 0 ? H * 0.42 : H * 0.58 };
        const a = (1 - u) * (1 - u);
        const b = 2 * u * (1 - u);
        const c = u * u;
        return {
          x: a * C.x + b * k.x + c * D.x,
          y: a * C.y + b * k.y + c * D.y,
        };
      }
      case "peek":
        return this.t < 0.45
          ? { x: C.x - W * 0.16, y: C.y === 0 ? H * 0.07 : H * 0.93 }
          : C;
    }
  }

  private run() {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (now: number) => {
      // Real elapsed time in small fixed steps: a turn takes as long on a slow machine
      // as on a fast one, and the stiff drag spring stays stable.
      const dt = Math.min((now - this.last) / 1000, 0.2);
      this.last = now;
      const n = Math.max(1, Math.ceil(dt / (1 / 240)));
      for (let i = 0; i < n; i++) this.step(dt / n);
      this.render();
      if (this.finished()) return;
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private step(dt: number) {
    this.t += dt;
    const k = this.mode === "drag" ? 900 : this.mode === "peek" ? 140 : 240;
    const zeta =
      this.mode === "drag" ? 0.85 : this.mode === "peek" ? 0.75 : 0.68;
    const c = 2 * Math.sqrt(k) * zeta;
    const g = this.target();
    this.V.x += (k * (g.x - this.P.x) - c * this.V.x) * dt;
    this.V.y += (k * (g.y - this.P.y) - c * this.V.y) * dt;
    this.P.x += this.V.x * dt;
    this.P.y += this.V.y * dt;
    this.constrain();
  }

  /** Paper doesn't stretch: keep the corner within reach of both spine corners. */
  private constrain() {
    const { W, H, C } = this;
    const near = { x: 0, y: C.y };
    const far = { x: 0, y: H - C.y };
    for (const [o, r] of [
      [near, W],
      [far, Math.hypot(W, H)],
    ] as const) {
      const d = sub(this.P, o);
      const l = len(d);
      if (l > r) {
        const n = { x: d.x / l, y: d.y / l };
        this.P = { x: o.x + n.x * r, y: o.y + n.y * r };
        // Drop the part of the velocity that pulls against the paper.
        const vn = dot(this.V, n);
        if (vn > 0) this.V = { x: this.V.x - vn * n.x, y: this.V.y - vn * n.y };
      }
    }
  }

  private finished() {
    if (this.done) return true;
    // Close enough that the hand-off to the stack cannot be seen.
    const still = len(this.V) < 30;
    let over: boolean | null = null;
    if ((this.mode === "turn" || this.mode === "auto") && this.t > 0.05)
      if (len(sub(this.P, this.D)) < 1.5 && still) over = true;
    if (this.mode === "return" || (this.mode === "peek" && this.t > 0.45))
      if (len(sub(this.P, this.C)) < 1.5 && still) over = false;
    if (over === null) return false;
    this.done = true;
    this.P = over ? { ...this.D } : { ...this.C };
    this.render();
    this.opts.onDone(over);
    return true;
  }

  private render() {
    const { W, H, C, P, D } = this;
    const page = [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: H },
      { x: 0, y: H },
    ];
    const lifted = len(sub(C, P));
    this.vis.style.transform = css(mul(this.T, this.Avis));
    if (lifted < 0.5) {
      this.vis.style.clipPath = "none";
      this.flapWrap.style.display = "none";
      this.underShade.style.display = "none";
      return;
    }
    this.flapWrap.style.display = "";
    this.underShade.style.display = "";

    // Fold line: through the midpoint of C and P, normal n pointing toward C.
    const n = { x: (C.x - P.x) / lifted, y: (C.y - P.y) / lifted };
    const m = { x: (C.x + P.x) / 2, y: (C.y + P.y) / 2 };
    const side = (p: V2) => dot(sub(p, m), n);
    const flat = clip(page, (p) => -side(p)); // still lying on the stack
    const folded = clip(page, side); // lifted and turned over
    // Reflection across the fold line.
    const md = 2 * dot(m, n);
    const F: M = [
      1 - 2 * n.x * n.x,
      -2 * n.x * n.y,
      -2 * n.x * n.y,
      1 - 2 * n.y * n.y,
      md * n.x,
      md * n.y,
    ];

    this.vis.style.clipPath = poly(flat.map((p) => apply(this.Avis, p)));
    this.flap.style.transform = css(mul(this.T, mul(F, this.Arev)));
    this.flap.style.clipPath = poly(folded.map((p) => apply(this.Arev, p)));

    // Light: strongest mid-turn, gone at either end so the swap to the stack is seamless.
    const k = Math.min(1, lifted / 70) * Math.min(1, len(sub(P, D)) / 70);
    const box = { w: 2 * W, h: H };
    const shift = (p: V2) => ({ x: p.x + W, y: p.y });
    const at = shift(m);
    // The crease: a shadow along the fold on the turned-over paper, then a soft sheen.
    this.flapShade.style.clipPath = poly(folded.map((p) => shift(apply(F, p))));
    this.flapShade.style.background = gradient(box, { x: -n.x, y: -n.y }, at, [
      [0, `rgb(0 0 0 / ${0.26 * k})`],
      [Math.min(70, lifted * 0.5), "rgb(0 0 0 / 0)"],
      [Math.min(120, lifted * 0.8), `rgb(255 255 255 / ${0.07 * k})`],
      [Math.min(220, lifted * 1.2), "rgb(255 255 255 / 0)"],
    ]);
    // The lifted sheet's shadow, cast on the page now showing underneath.
    this.underShade.style.clipPath = poly(folded.map(shift));
    this.underShade.style.background = gradient(box, n, at, [
      [0, `rgb(0 0 0 / ${0.34 * k})`],
      [Math.min(60, lifted * 0.4), "rgb(0 0 0 / 0)"],
    ]);
    this.flapWrap.style.filter = `drop-shadow(0 0 ${(14 * k).toFixed(1)}px rgb(0 0 0 / ${(0.32 * k).toFixed(3)}))`;
  }
}

/** A still copy of a page side, live plates included (their pixels, at this moment). */
function copyFace(face: HTMLElement) {
  const copy = face.cloneNode(true) as HTMLElement;
  copy.removeAttribute("inert");
  copy.removeAttribute("aria-hidden");
  const from = face.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((c, i) => {
    const src = from[i];
    if (!src) return;
    try {
      c.width = src.width;
      c.height = src.height;
      c.getContext("2d")?.drawImage(src, 0, 0);
    } catch {}
  });
  return copy;
}
