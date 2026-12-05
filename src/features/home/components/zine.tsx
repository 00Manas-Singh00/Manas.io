"use client";

import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import type { CaseStudy, Project } from "../data";
import { play } from "../lib/sound";
import { InkLink } from "./ink-link";
import { Misregister } from "./misregister";
import { ProjectVisual } from "./project-visual";

/**
 * The case study as a folded zine, for desktops with a fine pointer (CSS decides; see
 * .cs-zine in globals.css). Phones, tablets and reduced motion keep the long page.
 *
 * The book is a stack of leaves hinged on the spine. Each leaf has a front (a right-hand
 * page) and a back (a left-hand page) and turns with one registered custom property,
 * --a (0 = lying on the right, 1 = turned onto the left), so CSS can transition it and
 * the page shading can follow it. The cover folds back to open it, pages turn by click,
 * drag or arrow keys, and the last spread has a flap that folds out into a wide plate.
 */

type Face = { key: string; node: React.ReactNode };

const TURN_MS = 900;

export function Zine({
  project,
  study,
  index,
  next,
}: {
  project: Project;
  study: CaseStudy;
  index: number;
  next: Project;
}) {
  const faces = useMemo(
    () => buildFaces(project, study, index, next),
    [project, study, index, next],
  );
  const leaves = faces.length / 2;
  const figSpread = leaves - 1; // turned === leaves - 1 shows the fold-out spread

  const [turned, setTurned] = useState(0);
  const [moving, setMoving] = useState<number | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  const [scale, setScale] = useState(1);
  const [peek, setPeek] = useState(false);
  const book = useRef<HTMLDivElement>(null);
  const leafEls = useRef<(HTMLDivElement | null)[]>([]);
  const movingTimer = useRef<number | undefined>(undefined);

  const go = useCallback(
    (target: number) => {
      const t = Math.max(0, Math.min(leaves, target));
      if (t === turned) return;
      setUnfolded(false);
      // The leaf that moves sits above both stacks while it turns.
      setMoving(t > turned ? turned : t);
      window.clearTimeout(movingTimer.current);
      movingTimer.current = window.setTimeout(() => setMoving(null), TURN_MS);
      setTurned(t);
      play("turn");
    },
    [leaves, turned],
  );

  // Arrow keys turn pages; Home and End close the book at either cover.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, [contenteditable]")) return;
      if (!book.current || book.current.offsetParent === null) return; // hidden
      if (e.key === "ArrowRight") go(turned + 1);
      else if (e.key === "ArrowLeft") go(turned - 1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(leaves);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, turned, leaves]);

  // Lift the cover's corner once, so it reads as something that opens.
  useEffect(() => {
    const t = window.setTimeout(() => setPeek(true), 1100);
    const u = window.setTimeout(() => setPeek(false), 2300);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(u);
    };
  }, []);

  // Unfolded, the book is three pages wide: scale it to fit the window.
  useEffect(() => {
    if (!unfolded) return setScale(1);
    const fit = () => {
      const pw = leafEls.current[0]?.offsetWidth ?? 1;
      setScale(Math.min(1, (window.innerWidth - 96) / (pw * 3)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [unfolded]);

  // Drag a page to turn it. A tap without movement turns it too.
  const drag = useRef<{
    leaf: number;
    dir: 1 | -1;
    x: number;
    p: number;
    moved: boolean;
    pw: number;
  } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || moving !== null) return;
    const target = e.target as HTMLElement;
    if (target.closest("a, button, [data-no-turn]")) return;
    // Which page is from which side of the spine the press lands on, not from the
    // element under the pointer: Safari's hit-testing in 3D can't be relied on.
    const r = book.current?.getBoundingClientRect();
    if (!r || e.clientX < r.left || e.clientX > r.right) return;
    if (e.clientY < r.top || e.clientY > r.bottom) return;
    const dir: 1 | -1 = e.clientX >= r.left + r.width / 2 ? 1 : -1;
    const leaf = dir === 1 ? turned : turned - 1;
    if (leaf < 0 || leaf >= leaves) return;
    const pw = leafEls.current[leaf]?.offsetWidth ?? 500;
    drag.current = { leaf, dir, x: e.clientX, p: 0, moved: false, pw };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 6) d.moved = true;
    if (!d.moved) return;
    d.p = Math.max(0, Math.min(1, (-dx * d.dir) / (d.pw * 1.3)));
    const el = leafEls.current[d.leaf];
    if (!el) return;
    if (d.leaf === turned && d.dir === 1) setUnfolded(false);
    el.style.transition = "none";
    el.style.zIndex = String(leaves + 2);
    el.style.setProperty("--z", String(leaves + 2));
    el.style.setProperty("--a", String(d.dir === 1 ? d.p : 1 - d.p));
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const commit = !d.moved || d.p > 0.3;
    const final = commit ? turned + d.dir : turned;
    const el = leafEls.current[d.leaf];
    if (el) {
      // Write the resting value straight away with the transition back on, so the
      // leaf glides on from wherever the drag left it, either way.
      el.style.transition = "";
      el.style.setProperty("--a", d.leaf < final ? "1" : "0");
    }
    if (commit) return go(final);
    // Dropped back: keep it above both stacks while it settles.
    setMoving(d.leaf);
    window.clearTimeout(movingTimer.current);
    movingTimer.current = window.setTimeout(() => setMoving(null), TURN_MS);
  };

  const shift =
    turned === 0 ? -0.5 : turned === leaves ? 0.5 : unfolded ? -0.5 : 0;
  const first = turned === 0;
  const last = turned === leaves;
  const pages =
    first || last
      ? first
        ? "Cover"
        : "Back cover"
      : `pp. ${turned * 2 - 1}–${turned * 2}`;

  return (
    <div className="cs-zine flex-col items-center" data-lenis-prevent>
      <div
        className="zine-stage relative flex w-full flex-1 items-center justify-center"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          ref={book}
          className="zine-book"
          style={
            {
              "--shift": shift,
              "--zs": scale,
            } as React.CSSProperties
          }
        >
          {Array.from({ length: leaves }, (_, i) => {
            const isTurned = i < turned;
            // Stacking order. z-index for Chrome; --z (a real depth, see .zine-leaf)
            // for Safari and Firefox, which ignore z-index inside a 3D scene.
            const z = moving === i ? leaves + 1 : isTurned ? i + 1 : leaves - i;
            const front = faces[i * 2];
            const back = faces[i * 2 + 1];
            const showsFront = i === turned;
            const showsBack = i === turned - 1;
            return (
              <div
                key={front.key}
                ref={(el) => {
                  leafEls.current[i] = el;
                }}
                className={cn(
                  "zine-leaf",
                  i === 0 && peek && !turned && "peek",
                )}
                style={
                  {
                    "--a": isTurned ? 1 : 0,
                    "--z": z,
                    zIndex: z,
                  } as React.CSSProperties
                }
              >
                <div
                  className="zine-face front"
                  data-face="right"
                  inert={!showsFront}
                  aria-hidden={!showsFront}
                >
                  {front.node}
                  <Folio n={i * 2} side="right" title={project.title} />
                  <span aria-hidden className="zine-shade" />
                </div>
                <div
                  className="zine-face back"
                  data-face="left"
                  inert={!showsBack}
                  aria-hidden={!showsBack}
                >
                  {back.node}
                  <Folio
                    n={i * 2 + 1}
                    side="left"
                    title={project.title}
                    last={i === leaves - 1}
                  />
                  <span aria-hidden className="zine-shade" />
                </div>
              </div>
            );
          })}

          <Flap
            project={project}
            visible={turned === figSpread && moving === null}
            unfolded={unfolded}
            onToggle={() => {
              setUnfolded((u) => !u);
              play("turn");
            }}
          />
        </div>
      </div>

      <nav
        aria-label="Turn the pages"
        className="mt-4 flex w-full max-w-[720px] items-center justify-between gap-6 border-t border-ink pt-2 text-xs uppercase md:text-sm"
      >
        <button
          type="button"
          onClick={() => go(turned - 1)}
          disabled={first}
          className="flex cursor-pointer items-center gap-2 disabled:cursor-default disabled:opacity-30"
        >
          <ArrowLeft className="size-4" strokeWidth={1.5} />
          Back
        </button>
        <span aria-live="polite" className="tabular-nums">
          {pages}
          <span className="text-ink-soft"> / {faces.length - 2} pp.</span>
        </span>
        <span className="hidden text-ink-soft lg:inline">
          Drag a page, or use ← →
        </span>
        <button
          type="button"
          onClick={() => go(turned + 1)}
          disabled={last}
          className="flex cursor-pointer items-center gap-2 disabled:cursor-default disabled:opacity-30"
        >
          {first ? "Open" : "Turn"}
          <ArrowRight className="size-4" strokeWidth={1.5} />
        </button>
      </nav>
    </div>
  );
}

function Folio({
  n,
  side,
  title,
  last = false,
}: {
  n: number;
  side: "left" | "right";
  title: string;
  last?: boolean;
}) {
  // No folio on the covers.
  if (n === 0 || last) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "absolute bottom-4 flex gap-3 text-[11px] uppercase text-ink-soft",
        side === "left" ? "left-6" : "right-6",
      )}
    >
      {side === "left" ? (
        <>
          <span className="tabular-nums">{n}</span>
          <span>{title}</span>
        </>
      ) : (
        <>
          <span>Manas Singh</span>
          <span className="tabular-nums">{n}</span>
        </>
      )}
    </span>
  );
}

/** The last spread's fold-out: a flap hinged on the right page's outer edge. */
function Flap({
  project,
  visible,
  unfolded,
  onToggle,
}: {
  project: Project;
  visible: boolean;
  unfolded: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      className={cn("zine-flap", unfolded && "open", visible && "shown")}
      inert={!visible}
      aria-hidden={!visible}
    >
      {/* Inside of the flap: seen once it is unfolded. */}
      <div className="zine-face front" inert={!unfolded}>
        <div className="absolute inset-0">
          <ProjectVisual kind={project.visual} large />
        </div>
        <button
          type="button"
          onClick={onToggle}
          className="group absolute top-4 right-4 z-10 cursor-pointer rounded-full border border-ink bg-paper px-4 py-1 text-xs uppercase transition-colors duration-500 hover:bg-ink hover:text-paper"
        >
          Fold it back
        </button>
        <span aria-hidden className="zine-shade" />
      </div>
      {/* Outside of the flap: lying over the right page while folded. */}
      <div className="zine-face back" inert={unfolded}>
        <button
          type="button"
          onClick={onToggle}
          className="group flex size-full cursor-pointer flex-col justify-between p-8 text-left"
        >
          <span className="text-xs uppercase">Fold-out · Fig. 1</span>
          <span className="text-[clamp(2rem,3.6vw,3.6rem)] leading-[0.9] font-light uppercase">
            Unfold
            <br />
            the plate
            <ArrowRight
              className="mt-4 size-12 transition-transform duration-700 group-hover:translate-x-3"
              strokeWidth={1}
            />
          </span>
          <span className="text-xs text-ink-soft uppercase">
            {project.title} · printed live
          </span>
        </button>
        <span aria-hidden className="zine-shade" />
      </div>
    </div>
  );
}

/** Pages in reading order. Even indices are right-hand pages, odd ones left-hand. */
function buildFaces(
  project: Project,
  study: CaseStudy,
  index: number,
  next: Project,
): Face[] {
  const page = (cls?: string) =>
    cn("absolute inset-0 overflow-y-auto px-8 pt-8 pb-14", cls);
  const head = (n: string, label: string) => (
    <p className="mb-6 flex justify-between border-b border-ink pb-2 text-xs uppercase">
      <span>{n}</span>
      <span>{label}</span>
    </p>
  );

  const faces: Face[] = [
    {
      key: "cover",
      node: (
        <div className={page("flex flex-col justify-between bg-paper")}>
          <p className="flex justify-between text-xs uppercase">
            <span>Case study /0{index + 1}</span>
            <span>{project.year}</span>
          </p>
          <div className="relative my-6 min-h-0 flex-1 overflow-hidden border border-ink">
            <ProjectVisual kind={project.visual} />
          </div>
          <div>
            <h2 className="text-[clamp(2.4rem,4.4vw,4.8rem)] leading-[0.85] font-light uppercase">
              <Misregister text={project.title} hover />
            </h2>
            <p className="mt-4 flex justify-between border-t border-ink pt-2 text-xs uppercase">
              <span>Manas Singh</span>
              <span>{project.caption}</span>
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "inside",
      node: (
        <div className={page("flex flex-col justify-between")}>
          <p className="text-[clamp(1.25rem,1.9vw,1.9rem)] leading-[1.2] font-light">
            {study.lede}
          </p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-ink pt-3 text-xs uppercase">
            <div>
              <dt className="text-ink-soft">Year</dt>
              <dd>{project.year}</dd>
            </div>
            <div>
              <dt className="text-ink-soft">Status</dt>
              <dd>{project.status}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-ink-soft">Stack</dt>
              <dd className="normal-case">{project.stack}</dd>
            </div>
          </dl>
        </div>
      ),
    },
    {
      key: "problem",
      node: (
        <div className={page()}>
          {head("/01", "The problem")}
          <p className="text-[clamp(1.1rem,1.55vw,1.55rem)] leading-[1.3] font-light">
            {study.problem}
          </p>
        </div>
      ),
    },
    {
      key: "built",
      node: (
        <div className={page()}>
          {head("/02", "What I built")}
          <ul className="space-y-4">
            {study.built.map((b) => (
              <li key={b} className="text-base leading-relaxed">
                {b}
              </li>
            ))}
          </ul>
        </div>
      ),
    },
    ...study.hardParts.map((h, i) => ({
      key: `hard-${i}`,
      node: (
        <div className={page()}>
          {head(
            "/03",
            `The hard parts · ${i + 1} of ${study.hardParts.length}`,
          )}
          <h3 className="text-[clamp(1.5rem,2.2vw,2.3rem)] leading-[1.02] font-light uppercase">
            {h.title}
          </h3>
          <p className="mt-4 text-base leading-relaxed">{h.body}</p>
        </div>
      ),
    })),
    {
      key: "outcome",
      node: (
        <div className={page()}>
          {head("/04", "Outcome")}
          <ul className="space-y-3">
            {study.outcome.map((o) => (
              <li
                key={o}
                className="text-[clamp(1.1rem,1.55vw,1.55rem)] leading-[1.25] font-light"
              >
                {o}
              </li>
            ))}
          </ul>
          {project.href && (
            <a
              href={project.href}
              target="_blank"
              rel="noreferrer"
              className="mt-8 inline-flex items-center gap-2 rounded-full border border-ink px-4 py-1.5 text-sm uppercase transition-colors duration-500 hover:bg-ink hover:text-paper"
            >
              View source
              <ArrowUpRight className="size-4" strokeWidth={1.5} />
            </a>
          )}
        </div>
      ),
    },
  ];

  // The fold-out has to land on a right-hand page, so the count of pages before it
  // must be even. A printer pads a signature the same way.
  if (faces.length % 2 === 1)
    faces.push({
      key: "blank",
      node: (
        <div className={page("flex items-center justify-center")}>
          <p className="text-xs text-ink-soft uppercase">
            This page intentionally left blank.
          </p>
        </div>
      ),
    });

  faces.push(
    {
      key: "fig",
      node: (
        <div className={page("flex flex-col justify-end")}>
          <p className="text-xs uppercase">Fig. 1</p>
          <p className="mt-2 text-[clamp(1.2rem,1.7vw,1.7rem)] leading-[1.2] font-light">
            {project.title}, printed as a live plate: a small simulation of what
            it does, set as a dot screen in the page&apos;s one ink.
          </p>
          <p className="mt-4 text-xs text-ink-soft uppercase">
            Move the pointer over the plate to push it around.
          </p>
        </div>
      ),
    },
    {
      key: "back",
      node: (
        <div className={page("flex flex-col justify-between")}>
          <div>
            <p className="text-xs uppercase">Colophon</p>
            <p className="mt-2 max-w-[34ch] text-sm leading-relaxed text-ink-soft">
              Set in Barlow, printed in one ink on screen. Pages turn on a
              single custom property. No paper was harmed.
            </p>
          </div>
          <InkLink href={`/projects/${next.id}`} className="group block">
            <span className="flex justify-between border-t border-ink pt-2 text-xs uppercase">
              <span>Next case study</span>
              <span>{next.caption}</span>
            </span>
            <span className="mt-3 flex items-end justify-between gap-4">
              <span className="text-[clamp(2rem,3.4vw,3.6rem)] leading-[0.85] font-light uppercase">
                <Misregister text={next.title} />
              </span>
              <ArrowUpRight
                className="mb-1 size-10 shrink-0 transition-transform duration-500 group-hover:rotate-45"
                strokeWidth={1}
              />
            </span>
          </InkLink>
        </div>
      ),
    },
  );

  return faces;
}
