"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { play } from "@/features/home/lib/sound";
import { fontDisplay } from "@/lib/fonts";
import { cn } from "@/lib/utils";

/**
 * 404 in the home page's language: paper, one ink, hairlines and very large light
 * capitals. It is a misprint, so it can be thrown away: "Crumple it" (or press and hold
 * the sheet) folds it into a ball of paper, which drops onto the desk underneath. Throw
 * it into the bin, or press "Toss it", and a fresh sheet feeds in from the top.
 *
 * The crumple is the sheet itself, cut into tiles (each a clone of the page, clipped)
 * that fold in on the grab point; the ball is a fresh SVG every time; the throw is a few
 * lines of 2D physics against the window edges and the bin's walls.
 */

type Stage = "sheet" | "crumpling" | "ball" | "binned";
type Rect = { x: number; y: number; w: number; h: number };

const BINNED_KEY = "manas-io:misprints";

export function NotFound({ className }: { className?: string }) {
  const sheet = useRef<HTMLDivElement>(null);
  const ballEl = useRef<HTMLDivElement>(null);
  const binEl = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage>("sheet");
  const [ball, setBall] = useState<{ svg: string; d: number } | null>(null);
  const [binned, setBinned] = useState(0);
  const [canPlay, setCanPlay] = useState(false);

  // Ball state for the physics loop, outside React.
  const body = useRef({ x: 0, y: 0, vx: 0, vy: 0, a: 0, r: 40 });
  const grab = useRef<{
    id: number;
    samples: [number, number, number][];
  } | null>(null);
  const raf = useRef(0);
  const stageRef = useRef<Stage>("sheet");
  stageRef.current = stage;

  useEffect(() => {
    setCanPlay(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    try {
      setBinned(Number(sessionStorage.getItem(BINNED_KEY) ?? "0"));
    } catch {}
    return () => cancelAnimationFrame(raf.current);
  }, []);

  const draw = () => {
    const el = ballEl.current;
    if (!el) return;
    const b = body.current;
    el.style.transform = `translate3d(${b.x - b.r}px, ${b.y - b.r}px, 0) rotate(${b.a}rad)`;
  };

  const binRects = (): { walls: Rect[]; inner: Rect } | null => {
    const r = binEl.current?.getBoundingClientRect();
    if (!r) return null;
    const t = Math.max(5, r.width * 0.05);
    return {
      walls: [
        { x: r.left, y: r.top, w: t, h: r.height },
        { x: r.right - t, y: r.top, w: t, h: r.height },
        { x: r.left, y: r.bottom - t, w: r.width, h: t },
      ],
      inner: { x: r.left + t, y: r.top, w: r.width - 2 * t, h: r.height - t },
    };
  };

  const reprint = useCallback(() => {
    const s = sheet.current;
    if (!s) return;
    setStage("binned");
    window.setTimeout(() => {
      s.style.visibility = "";
      s.animate(
        [
          { transform: "translateY(-102%)" },
          { transform: "translateY(1.5%)", offset: 0.8 },
          { transform: "translateY(0)" },
        ],
        { duration: 900, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
      );
      setBall(null);
      setStage("sheet");
    }, 900);
  }, []);

  /** Gravity, the window's edges and the bin's walls. Sleeps once the ball rests. */
  const run = useCallback(() => {
    cancelAnimationFrame(raf.current);
    let last = performance.now();
    let still = 0;
    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      const b = body.current;
      const W = window.innerWidth;
      const H = window.innerHeight;
      const g = H * 3.2;

      if (!grab.current) {
        b.vy += g * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;

        // Window edges; the floor is the bottom of the desk.
        if (b.y + b.r > H) {
          b.y = H - b.r;
          b.vy *= -0.42;
          b.vx *= 0.86;
          if (Math.abs(b.vy) < 60) b.vy = 0;
        }
        if (b.x - b.r < 0) {
          b.x = b.r;
          b.vx *= -0.55;
        }
        if (b.x + b.r > W) {
          b.x = W - b.r;
          b.vx *= -0.55;
        }

        const bin = binRects();
        if (bin) {
          for (const rc of bin.walls) {
            const cx = Math.max(rc.x, Math.min(b.x, rc.x + rc.w));
            const cy = Math.max(rc.y, Math.min(b.y, rc.y + rc.h));
            const dx = b.x - cx;
            const dy = b.y - cy;
            const d2 = dx * dx + dy * dy;
            if (d2 > 0 && d2 < b.r * b.r) {
              const d = Math.sqrt(d2);
              const nx = dx / d;
              const ny = dy / d;
              b.x = cx + nx * b.r;
              b.y = cy + ny * b.r;
              const vn = b.vx * nx + b.vy * ny;
              if (vn < 0) {
                b.vx -= 1.5 * vn * nx;
                b.vy -= 1.5 * vn * ny;
              }
            }
          }
          // In: the centre has dropped below the rim, between the walls.
          const i = bin.inner;
          if (
            b.x > i.x &&
            b.x < i.x + i.w &&
            b.y > i.y + b.r * 0.5 &&
            b.vy >= 0
          ) {
            draw();
            play("click");
            ballEl.current?.animate(
              [
                { opacity: 1 },
                {
                  opacity: 0,
                  transform: `translate3d(${b.x - b.r}px, ${i.y + i.h - b.r}px, 0) rotate(${b.a + 1}rad) scale(0.8)`,
                },
              ],
              { duration: 350, fill: "forwards", easing: "ease-in" },
            );
            binEl.current?.animate(
              [
                { transform: "rotate(0)" },
                { transform: "rotate(-4deg)" },
                { transform: "rotate(2.5deg)" },
                { transform: "rotate(0)" },
              ],
              { duration: 500, easing: "ease-out" },
            );
            setBinned((n) => {
              try {
                sessionStorage.setItem(BINNED_KEY, String(n + 1));
              } catch {}
              return n + 1;
            });
            reprint();
            return;
          }
        }

        b.a += (b.vx / b.r) * dt;
        const moving = Math.abs(b.vx) + Math.abs(b.vy) > 8;
        still = moving ? 0 : still + dt;
        if (still > 0.4) {
          b.vx = 0;
          draw();
          return; // asleep until it is grabbed or tossed
        }
      }
      draw();
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [reprint]);

  /** Fold the sheet in on (cx, cy). */
  const crumple = useCallback(
    (cx: number, cy: number) => {
      const s = sheet.current;
      if (!s || stageRef.current !== "sheet") return;
      setStage("crumpling");
      play("tear");

      const r = s.getBoundingClientRect();
      // Small enough to clear the bin's mouth with room to spare.
      const D = Math.max(56, Math.min(96, Math.min(r.width, r.height) * 0.1));
      const cols = r.width > r.height ? 9 : 6;
      const tw = r.width / cols;
      const rows = Math.ceil(r.height / tw);
      const th = r.height / rows;
      const far = Math.hypot(r.width, r.height);
      const rand = (a: number, b: number) => a + Math.random() * (b - a);

      const layer = document.createElement("div");
      layer.className = "crumple-layer";
      layer.setAttribute("aria-hidden", "true");
      layer.inert = true;
      // Inside the page's wrapper, so the pieces keep its ink and type.
      (s.parentElement ?? document.body).appendChild(layer);

      const DUR = 720;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const tile = document.createElement("div");
          tile.className = "crumple-tile";
          const left = x * tw;
          const top = y * th;
          Object.assign(tile.style, {
            left: `${r.left + left}px`,
            top: `${r.top + top}px`,
            width: `${tw + 0.5}px`,
            height: `${th + 0.5}px`,
          });
          const copy = s.cloneNode(true) as HTMLElement;
          Object.assign(copy.style, {
            position: "absolute",
            left: `${-left}px`,
            top: `${-top}px`,
            width: `${r.width}px`,
            height: `${r.height}px`,
            visibility: "visible",
          });
          const shade = document.createElement("div");
          shade.className = "crumple-shade";
          tile.append(copy, shade);
          layer.appendChild(tile);

          const tx = cx - (r.left + left + tw / 2);
          const ty = cy - (r.top + top + th / 2);
          const s1 = (D * 0.62) / tw;
          const delay = (Math.hypot(tx, ty) / far) * 140;
          tile.animate(
            [
              { transform: "none" },
              {
                transform: `translate3d(${tx * 0.5}px, ${ty * 0.5}px, ${rand(-60, 140)}px) rotateX(${rand(-75, 75)}deg) rotateY(${rand(-75, 75)}deg) rotateZ(${rand(-35, 35)}deg) scale(${0.5 + s1 * 0.5})`,
                offset: 0.45,
              },
              {
                transform: `translate3d(${tx + rand(-D, D) * 0.18}px, ${ty + rand(-D, D) * 0.18}px, 0) rotateX(${rand(-220, 220)}deg) rotateY(${rand(-220, 220)}deg) rotateZ(${rand(-180, 180)}deg) scale(${s1})`,
              },
            ],
            {
              duration: DUR,
              delay,
              easing: "cubic-bezier(0.55, 0, 0.35, 1)",
              fill: "forwards",
            },
          );
          shade.animate([{ opacity: 0 }, { opacity: rand(0.25, 0.6) }], {
            duration: DUR,
            delay,
            fill: "forwards",
          });
        }
      }
      s.style.visibility = "hidden";

      window.setTimeout(() => {
        body.current = {
          x: cx,
          y: cy,
          vx: rand(-80, 80),
          vy: -120,
          a: 0,
          r: D / 2,
        };
        setBall({ svg: crumpledBall(), d: D });
        setStage("ball");
        // Swap the tiles for the ball on the next frame, so neither blinks.
        requestAnimationFrame(() => {
          draw();
          layer.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 120,
          }).onfinish = () => layer.remove();
          run();
        });
      }, DUR + 140);
    },
    [run],
  );

  // Press and hold the sheet (not its links) to crumple it there.
  const hold = useRef<number | undefined>(undefined);
  const onSheetDown = (e: React.PointerEvent) => {
    if (!canPlay || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("a, button")) return;
    const { clientX, clientY } = e;
    hold.current = window.setTimeout(() => crumple(clientX, clientY), 480);
  };
  const cancelHold = () => window.clearTimeout(hold.current);

  // Throwing: drag the ball and let go; the release speed is the throw.
  const onBallDown = (e: React.PointerEvent) => {
    if (stage !== "ball") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { id: e.pointerId, samples: [] };
    body.current.vx = body.current.vy = 0;
    run();
  };
  const onBallMove = (e: React.PointerEvent) => {
    const gr = grab.current;
    if (!gr || gr.id !== e.pointerId) return;
    const b = body.current;
    const now = performance.now();
    gr.samples.push([e.clientX, e.clientY, now]);
    while (gr.samples.length > 1 && now - gr.samples[0][2] > 90)
      gr.samples.shift();
    b.a += (e.clientX - b.x) / b.r;
    b.x = e.clientX;
    b.y = e.clientY;
  };
  const onBallUp = (e: React.PointerEvent) => {
    const gr = grab.current;
    if (!gr || gr.id !== e.pointerId) return;
    grab.current = null;
    const s = gr.samples;
    if (s.length > 1) {
      const [x0, y0, t0] = s[0];
      const [x1, y1, t1] = s[s.length - 1];
      const dt = Math.max((t1 - t0) / 1000, 0.016);
      const cap = 5200;
      body.current.vx = Math.max(-cap, Math.min(cap, (x1 - x0) / dt));
      body.current.vy = Math.max(-cap, Math.min(cap, (y1 - y0) / dt));
      play("flick");
    }
    run();
  };

  /** Aim for the middle of the bin's mouth and throw. */
  const toss = () => {
    const r = binEl.current?.getBoundingClientRect();
    if (!r || stage !== "ball") return;
    const b = body.current;
    const H = window.innerHeight;
    const g = H * 3.2;
    // Cross the middle of the mouth at rim height on a high arc, so the ball comes
    // down almost vertically instead of skimming the near rim.
    const T = 1.15;
    const tx = r.left + r.width / 2;
    const ty = r.top + b.r * 0.3;
    b.vx = (tx - b.x) / T;
    b.vy = (ty - b.y - 0.5 * g * T * T) / T;
    play("flick");
    run();
  };

  return (
    <div
      className={cn(
        fontDisplay.variable,
        "home relative min-h-[100svh] overflow-hidden",
        className,
      )}
    >
      {/* The desk, under the sheet. */}
      <div
        className="crumple-desk absolute inset-0 flex flex-col px-4 py-4 md:px-6 md:py-6"
        inert={stage === "sheet"}
        aria-hidden={stage === "sheet"}
      >
        <div className="flex justify-between border-b border-ink pb-2 text-xs uppercase md:text-sm">
          <span>Manas Singh</span>
          <span>/the desk/</span>
        </div>
        <div className="mt-6 flex flex-wrap items-start justify-between gap-6">
          <p className="max-w-[24ch] text-[clamp(1.6rem,3.4vw,3rem)] leading-[1] font-light uppercase">
            {stage === "binned"
              ? "Filed under misprints."
              : "Toss it in the bin."}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={toss}
              disabled={stage !== "ball"}
              className="cursor-pointer rounded-full border border-ink px-5 py-2 text-sm uppercase transition-colors duration-500 hover:bg-ink hover:text-paper disabled:opacity-40"
            >
              Toss it
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2 text-sm text-paper uppercase"
            >
              Home
              <ArrowUpRight className="size-4" strokeWidth={1.5} />
            </Link>
          </div>
        </div>
        <p className="mt-3 text-xs text-ink-soft uppercase">
          Grab the ball and throw it
          {binned > 0 && (
            <span className="tabular-nums"> · {binned} binned this visit</span>
          )}
        </p>

        <div
          ref={binEl}
          aria-hidden
          className="absolute right-[7vw] bottom-0 origin-bottom"
          style={{ width: "clamp(110px, 13vw, 190px)", aspectRatio: "0.86" }}
        >
          <Bin />
        </div>
      </div>

      {ball && (
        <div
          ref={ballEl}
          role="img"
          aria-label="A crumpled misprint"
          className="crumple-ball fixed top-0 left-0 z-40 cursor-grab touch-none active:cursor-grabbing"
          style={{
            width: ball.d,
            height: ball.d,
            // Placed from the first paint, before the physics loop takes over.
            transform: `translate3d(${body.current.x - body.current.r}px, ${body.current.y - body.current.r}px, 0)`,
          }}
          onPointerDown={onBallDown}
          onPointerMove={onBallMove}
          onPointerUp={onBallUp}
          onPointerCancel={onBallUp}
          dangerouslySetInnerHTML={{ __html: ball.svg }}
        />
      )}

      {/* The sheet: the misprint itself. */}
      <div
        ref={sheet}
        className="crumple-sheet relative z-10 flex min-h-[100svh] flex-col bg-paper px-4 py-4 md:px-6 md:py-6"
        inert={stage !== "sheet"}
        onPointerDown={onSheetDown}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
      >
        <div className="flex justify-between border-b border-ink pb-2 text-xs uppercase md:text-sm">
          <span>Manas Singh</span>
          <span>/page not found/</span>
        </div>

        <div className="flex flex-1 flex-col justify-end">
          <p className="text-[clamp(7rem,32vw,28rem)] leading-[0.78] font-light">
            404
          </p>
          <div className="mt-6 flex flex-wrap items-end justify-between gap-6 border-t border-ink pt-4">
            <p className="max-w-[36ch] text-lg leading-relaxed md:text-xl">
              This page shipped somewhere else, or never shipped at all.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {canPlay && (
                <button
                  type="button"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    crumple(
                      window.innerWidth / 2,
                      r.top - window.innerHeight * 0.2,
                    );
                  }}
                  className="cursor-pointer rounded-full border border-ink px-6 py-3 text-base uppercase transition-colors duration-500 hover:bg-ink hover:text-paper active:scale-[0.97] md:text-lg"
                >
                  Misprint? Crumple it
                </button>
              )}
              <Link
                href="/"
                className="inline-flex items-center gap-2 rounded-full bg-ink px-6 py-3 text-base text-paper uppercase transition-transform active:scale-[0.97] md:text-lg"
              >
                Back to the home page
                <ArrowUpRight className="size-5" strokeWidth={1.5} />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A wire wastepaper basket, drawn in the page's ink. */
function Bin() {
  const bars = Array.from({ length: 9 }, (_, i) => i);
  return (
    <svg
      viewBox="0 0 172 200"
      className="size-full overflow-visible text-ink"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <ellipse cx="86" cy="10" rx="80" ry="9" />
      {bars.map((i) => {
        const t = i / (bars.length - 1);
        const top = 6 + t * 160;
        const bottom = 22 + t * 128;
        return (
          <line
            key={i}
            x1={top}
            y1={12}
            x2={bottom}
            y2={196}
            strokeWidth="1.2"
            opacity="0.7"
          />
        );
      })}
      <path d="M6 10 L22 196 L150 196 L166 10" />
      <path d="M12 70 Q86 82 160 70" strokeWidth="1.2" opacity="0.6" />
      <path d="M17 135 Q86 146 155 135" strokeWidth="1.2" opacity="0.6" />
    </svg>
  );
}

/** A new crumpled ball each time: a lumpy outline, creases, shaded facets, ink. */
function crumpledBall() {
  const R = 50;
  const n = 15;
  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + rand(-0.12, 0.12);
    const r = R * rand(0.82, 0.98);
    return [R + Math.cos(a) * r, R + Math.sin(a) * r] as const;
  });
  const outline = pts.map((p) => p.join(",")).join(" ");
  const inner = Array.from({ length: 7 }, () => {
    const a = rand(0, Math.PI * 2);
    const r = R * rand(0.15, 0.6);
    return [R + Math.cos(a) * r, R + Math.sin(a) * r] as const;
  });
  const facets: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const c = inner[i % inner.length];
    facets.push(
      `<polygon points="${a.join(",")} ${b.join(",")} ${c.join(",")}" fill="var(--ink)" opacity="${rand(0.02, 0.2).toFixed(2)}"/>`,
    );
  }
  const creases = Array.from({ length: 9 }, () => {
    const a = inner[Math.floor(rand(0, inner.length))];
    const b =
      Math.random() < 0.5
        ? pts[Math.floor(rand(0, n))]
        : inner[Math.floor(rand(0, inner.length))];
    return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="var(--ink)" stroke-width="${rand(0.6, 1.4).toFixed(1)}" opacity="${rand(0.25, 0.6).toFixed(2)}"/>`;
  }).join("");
  const glyph = `<text x="${rand(22, 40)}" y="${rand(52, 70)}" font-size="${rand(26, 34)}" font-weight="300" fill="var(--ink)" opacity="0.55" transform="rotate(${rand(-40, 40)} 50 50) skewX(${rand(-25, 25)})" style="font-family:var(--font-barlow),sans-serif">${["40", "04", "4", "0"][Math.floor(rand(0, 4))]}</text>`;
  return `<svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true" style="overflow:visible;filter:drop-shadow(0 6px 8px rgb(0 0 0 / .25))"><clipPath id="cb"><polygon points="${outline}"/></clipPath><polygon points="${outline}" fill="var(--paper)" stroke="var(--ink)" stroke-width="1.2" stroke-linejoin="round"/><g clip-path="url(#cb)">${facets.join("")}${creases}${glyph}</g></svg>`;
}
