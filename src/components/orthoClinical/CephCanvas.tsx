"use client";

/**
 * The film with its points: zoom, pan, tap and drag.
 *
 * The film is one <img> moved and scaled with a CSS transform; the points and planes are an SVG laid
 * over the whole viewing area in SCREEN pixels. That keeps every handle, line and label the same
 * size on screen at any zoom, and the film itself stays as sharp as the stored file allows.
 *
 * Points come in and go out as fractions of the film (0..1), the way the case stores them. This
 * component owns only what is on screen right now (the zoom, a drag in progress); the step owns the
 * points and decides what a tap means through `mode` and `placing`.
 */

import {
  useEffect, useImperativeHandle, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type Ref,
} from "react";
import { Loader2, Maximize, Minus, Plus } from "lucide-react";
import { CEPH_LINES } from "@/lib/orthoClinical/cephMath";
import {
  CEPH_LANDMARK_IDS, type CephImage, type CephLandmarkId, type CephLandmarks, type CephPoint,
} from "@/lib/orthoClinical/types";

export type CephCanvasHandle = {
  /** Bring a spot of the film to the middle, zooming in enough to judge it. */
  centerOn: (point: CephPoint) => void;
  fit: () => void;
};

type CephCanvasProps = {
  ar: boolean;
  image: CephImage;
  landmarks: CephLandmarks;
  moved: CephLandmarkId[];
  /** Points the model was not sure of and nobody has looked at yet: they get a ring. */
  unsure: CephLandmarkId[];
  /** The chosen point. Under a finger it is the only one a drag can move; a mouse may drag any. */
  selected: CephLandmarkId | null;
  /** False: look only. Taps still select a point so its name shows; nothing moves. */
  canEdit: boolean;
  showLines: boolean;
  showLabels: boolean;
  /** "points": taps select or place landmarks. "scale": taps mark the two ends of the ruler length. */
  mode: "points" | "scale";
  /** The landmark the next tap on the film puts down; null when a tap only selects. */
  placing: CephLandmarkId | null;
  scalePoints: CephPoint[];
  /** One short line shown on the film itself, so the instruction stays in sight while zoomed in. */
  hint?: string;
  className?: string;
  onSelect: (id: CephLandmarkId | null) => void;
  onPlace: (id: CephLandmarkId, point: CephPoint) => void;
  /** Called once, when a drag (or an arrow-key nudge) ends: never on every pointer move. */
  onMovePoint: (id: CephLandmarkId, point: CephPoint) => void;
  onScaleTap: (point: CephPoint) => void;
  onScaleMove: (index: number, point: CephPoint) => void;
  ref?: Ref<CephCanvasHandle>;
};

/** `k` is the zoom (1 = the whole film fits); `cx, cy` is the spot of the film at the middle of the view. */
export type View = { k: number; cx: number; cy: number };
/** The viewing area and the size the film has in it at zoom 1, all in screen pixels. */
export type Geo = { vw: number; vh: number; bw: number; bh: number; maxK: number };
type Xy = { x: number; y: number };
export type Target = { kind: "lm"; id: CephLandmarkId } | { kind: "scale"; index: number };
type Gesture =
  | { kind: "pan"; pointerId: number; x0: number; y0: number; view0: View; moved: boolean; slop: number; touch: boolean }
  | {
      kind: "point"; pointerId: number; target: Target; x0: number; y0: number; offX: number; offY: number;
      moved: boolean; slop: number; touch: boolean; last: CephPoint;
    }
  | { kind: "pinch"; a: number; b: number; d0: number; mx0: number; my0: number; view0: View };
type Drag = { target: Target; point: CephPoint; px: number; py: number; loupe: boolean };

const FIT: View = { k: 1, cx: 0.5, cy: 0.5 };
/** A finger needs a 44px target; a mouse is exact and close points (the incisor tips) must stay separable. */
const HIT_TOUCH = 24;
const HIT_MOUSE = 12;
const LOUPE_RADIUS = 58;
const LOUPE_ZOOM = 2.2;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const dist = (a: Xy, b: Xy) => Math.hypot(a.x - b.x, a.y - b.y);

/** Past this the film counts as zoomed in. A hair above 1, so a pinch that ends a touch off "fit" still reads as fit. */
const ZOOMED_FROM = 1.02;
export const isZoomedIn = (k: number) => k > ZOOMED_FROM;

/**
 * What a press on the film takes hold of: a ruler mark, a landmark, or nothing (then it is a pan,
 * and a tap if it never moves).
 *
 * A mouse is exact, so it may pick up any point it lands on. A finger is not: on a phone the 29
 * points cover much of the film, and a swipe meant to scroll or pan used to carry whichever point
 * it started near, and save it. So a finger may only pick up the point already chosen; any other
 * point has to be tapped first.
 */
export function pressTarget(press: {
  touch: boolean;
  canEdit: boolean;
  mode: "points" | "scale";
  /** The ruler mark under the press, or -1. */
  scaleHit: number;
  /** The landmark under the press, or null. */
  landmarkHit: CephLandmarkId | null;
  selected: CephLandmarkId | null;
}): Target | null {
  if (!press.canEdit) return null;
  if (press.mode === "scale") return press.scaleHit >= 0 ? { kind: "scale", index: press.scaleHit } : null;
  if (!press.landmarkHit) return null;
  if (press.touch && press.landmarkHit !== press.selected) return null;
  return { kind: "lm", id: press.landmarkHit };
}

/**
 * Does a drag that just ended move its point? Not when a finger's drag was cut short (the browser
 * took the gesture, a call came in): half a move nobody finished must not reach the case. A mouse
 * drag that loses its pointer keeps where it got to, as it always has.
 */
export function dragLands(moved: boolean, touch: boolean, cancelled: boolean): boolean {
  return moved && !(touch && cancelled);
}

/**
 * Which finger moves the film keeps from the browser. At its normal size the film lets one finger
 * scroll the page past it; a pinch, a drag of the chosen point, and a pan of a zoomed film are its own.
 */
export function keepsTouch(gesture: "pan" | "point" | "pinch" | null, zoomedIn: boolean): boolean {
  return gesture === "pinch" || gesture === "point" || (gesture === "pan" && zoomedIn);
}

export function clampView(v: View, g: Geo): View {
  const k = Math.min(g.maxK, Math.max(1, v.k));
  // Zoomed in, the film may slide a little past the edge so a point at the border can sit away from
  // the finger. At "fit" it stays dead centre: a film that wobbles when nothing is zoomed feels broken.
  const slack = isZoomedIn(k) ? Math.min(g.vw, g.vh) * 0.35 : 0;
  const axis = (c: number, viewport: number, base: number) => {
    const size = base * k;
    const half = viewport / (2 * size);
    const lo = half - slack / size;
    const hi = 1 - half + slack / size;
    return lo > hi ? 0.5 : Math.min(hi, Math.max(lo, c));
  };
  return { k, cx: axis(v.cx, g.vw, g.bw), cy: axis(v.cy, g.vh, g.bh) };
}

function toScreen(p: CephPoint, v: View, g: Geo): Xy {
  return { x: g.vw / 2 + (p.x - v.cx) * g.bw * v.k, y: g.vh / 2 + (p.y - v.cy) * g.bh * v.k };
}

function toFilm(x: number, y: number, v: View, g: Geo): CephPoint {
  return { x: v.cx + (x - g.vw / 2) / (g.bw * v.k), y: v.cy + (y - g.vh / 2) / (g.bh * v.k) };
}

/** Zoom by `factor` keeping the spot of the film under (x, y) exactly where it is on screen. */
function zoomedView(v: View, x: number, y: number, factor: number, g: Geo): View {
  const k = Math.min(g.maxK, Math.max(1, v.k * factor));
  const anchor = toFilm(x, y, v, g);
  return clampView({ k, cx: anchor.x - (x - g.vw / 2) / (g.bw * k), cy: anchor.y - (y - g.vh / 2) / (g.bh * k) }, g);
}

function localXy(e: ReactPointerEvent<HTMLDivElement>): Xy {
  const rect = e.currentTarget.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

/** Dark under-stroke: the film is black in places and white in others, so every mark carries its own edge. */
const HALO = "fill-none stroke-ink-slab";

/**
 * One landmark. The model's points are yellow dots; a point the dentist placed or moved is a white
 * diamond, so the two never need colour alone to tell apart. The active one opens into a ring with a
 * pin-point centre, because a solid dot would hide the very spot being judged.
 */
function Mark({ x, y, id, moved, unsure, active, label }: {
  x: number; y: number; id: CephLandmarkId; moved: boolean; unsure: boolean; active: boolean; label: boolean;
}) {
  const tone = moved ? "stroke-surface" : "stroke-accent";
  return (
    <g>
      {unsure && (
        <>
          <circle cx={x} cy={y} r={11} className={HALO} strokeWidth={4.5} />
          <circle cx={x} cy={y} r={11} className="fill-none stroke-warn" strokeWidth={2.25} strokeDasharray="4 3" />
        </>
      )}
      {active ? (
        <>
          <circle cx={x} cy={y} r={9} className={HALO} strokeWidth={4.5} />
          <circle cx={x} cy={y} r={9} className={`fill-none ${tone}`} strokeWidth={2} />
          <circle cx={x} cy={y} r={1.6} className={moved ? "fill-surface stroke-ink-slab" : "fill-accent stroke-ink-slab"} strokeWidth={0.75} />
        </>
      ) : moved ? (
        <rect
          x={x - 4.25} y={y - 4.25} width={8.5} height={8.5} transform={`rotate(45 ${x} ${y})`}
          className="fill-surface stroke-ink-slab" strokeWidth={1.5}
        />
      ) : (
        <circle cx={x} cy={y} r={4.5} className="fill-accent stroke-ink-slab" strokeWidth={1.5} />
      )}
      {label && (
        <text
          x={x + 11} y={y - 9} fontSize={11} fontWeight={800} paintOrder="stroke" strokeWidth={3.5} strokeLinejoin="round"
          className="fill-surface stroke-ink-slab"
        >
          {id}
        </text>
      )}
    </g>
  );
}

export default function CephCanvas({
  ar, image, landmarks, moved, unsure, selected, canEdit, showLines, showLabels, mode, placing, scalePoints,
  hint, className = "", onSelect, onPlace, onMovePoint, onScaleTap, onScaleMove, ref,
}: CephCanvasProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View>(FIT);
  const pointersRef = useRef<Map<number, Xy>>(new Map());
  const gestureRef = useRef<Gesture | null>(null);

  const [vp, setVp] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [load, setLoad] = useState<"loading" | "ok" | "error">("loading");
  const [view, setView] = useState<View>(FIT);
  const [drag, setDrag] = useState<Drag | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setVp((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The stored size is the frame the points were measured in; the file's own size is only a
  // fallback for a case saved without it.
  const filmW = image.width > 0 ? image.width : natural?.w ?? 0;
  const filmH = image.height > 0 ? image.height : natural?.h ?? 0;

  const geo = useMemo<Geo | null>(() => {
    if (!(vp.w > 0 && vp.h > 0 && filmW > 0 && filmH > 0)) return null;
    const fit = Math.min(vp.w / filmW, vp.h / filmH);
    // Up to four screen pixels per film pixel: past that there is nothing more to see.
    return { vw: vp.w, vh: vp.h, bw: filmW * fit, bh: filmH * fit, maxK: Math.max(6, 4 / fit) };
  }, [vp.w, vp.h, filmW, filmH]);

  // The wheel must be stopped from scrolling the page, which React's own (passive) listener cannot do.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !geo) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // A trackpad pinch arrives as ctrl + small wheel steps and needs a stronger hand.
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015));
      const next = zoomedView(clampView(viewRef.current, geo), e.clientX - rect.left, e.clientY - rect.top, factor, geo);
      viewRef.current = next;
      setView(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [geo]);

  // At its normal size the film lets a finger scroll the page (`touch-action: pan-y` below), and
  // once the browser starts a scroll it keeps that finger for good. The moves that are the film's
  // own must be refused to it, which only a listener that is not passive can do. `pointerdown`
  // runs before `touchstart`, so what the press became is already known here; the same check on
  // every `touchmove` covers a browser that orders them the other way round.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const hold = (e: TouchEvent) => {
      if (!e.cancelable) return;
      const kind = gestureRef.current?.kind ?? null;
      if (e.touches.length > 1 || keepsTouch(kind, isZoomedIn(viewRef.current.k))) e.preventDefault();
    };
    el.addEventListener("touchstart", hold, { passive: false });
    el.addEventListener("touchmove", hold, { passive: false });
    return () => {
      el.removeEventListener("touchstart", hold);
      el.removeEventListener("touchmove", hold);
    };
  }, []);

  useImperativeHandle(ref, () => ({
    centerOn(point: CephPoint) {
      if (!geo) return;
      const now = clampView(viewRef.current, geo);
      const next = clampView({ k: Math.max(now.k, Math.min(geo.maxK, 2.5)), cx: point.x, cy: point.y }, geo);
      viewRef.current = next;
      setView(next);
    },
    fit() {
      viewRef.current = FIT;
      setView(FIT);
    },
  }), [geo]);

  const currentView = (g: Geo) => clampView(viewRef.current, g);
  const applyView = (next: View, g: Geo) => {
    const clamped = clampView(next, g);
    viewRef.current = clamped;
    setView(clamped);
  };

  const hitLandmark = (x: number, y: number, radius: number, g: Geo): CephLandmarkId | null => {
    const v = currentView(g);
    let best: CephLandmarkId | null = null;
    let bestD = radius;
    for (const id of CEPH_LANDMARK_IDS) {
      const p = landmarks[id];
      if (!p) continue;
      const d = dist(toScreen(p, v, g), { x, y });
      // The chosen point wins where several sit on top of each other, so "pick it in the list,
      // then drag it" always moves the one that was picked.
      if (id === selected && d <= radius) return id;
      if (d < bestD) {
        best = id;
        bestD = d;
      }
    }
    return best;
  };

  const hitScalePoint = (x: number, y: number, radius: number, g: Geo): number => {
    const v = currentView(g);
    let best = -1;
    let bestD = radius;
    scalePoints.forEach((p, index) => {
      const d = dist(toScreen(p, v, g), { x, y });
      if (d < bestD) {
        best = index;
        bestD = d;
      }
    });
    return best;
  };

  const commit = (target: Target, point: CephPoint) => {
    if (target.kind === "lm") onMovePoint(target.id, point);
    else onScaleMove(target.index, point);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!geo) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const pos = localXy(e);
    const pointers = pointersRef.current;
    // There is only ever one mouse. Anything still remembered is a press whose release never
    // reached us, and it must not turn this click into a pinch.
    if (e.pointerType === "mouse") pointers.clear();
    pointers.set(e.pointerId, pos);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone cannot be captured; the gesture just ends on its own.
    }
    const touch = e.pointerType !== "mouse";

    if (pointers.size === 2) {
      // A second finger turns whatever the first was doing into a pinch. A point the first finger
      // had started to carry goes back where it was: a pinch that happens to begin on a point must
      // never move it.
      setDrag(null);
      const [a, b] = [...pointers.entries()];
      gestureRef.current = {
        kind: "pinch", a: a[0], b: b[0], d0: Math.max(1, dist(a[1], b[1])),
        mx0: (a[1].x + b[1].x) / 2, my0: (a[1].y + b[1].y) / 2, view0: currentView(geo),
      };
      return;
    }
    if (pointers.size > 2) return;

    const radius = touch ? HIT_TOUCH : HIT_MOUSE;
    const slop = touch ? 8 : 3;
    const target = pressTarget({
      touch,
      canEdit,
      mode,
      scaleHit: mode === "scale" ? hitScalePoint(pos.x, pos.y, radius, geo) : -1,
      landmarkHit: mode === "scale" ? null : hitLandmark(pos.x, pos.y, radius, geo),
      selected,
    });
    const at = !target ? undefined : target.kind === "scale" ? scalePoints[target.index] : landmarks[target.id];
    if (target && at) {
      const s = toScreen(at, currentView(geo), geo);
      gestureRef.current = {
        kind: "point", pointerId: e.pointerId, target, x0: pos.x, y0: pos.y, offX: pos.x - s.x, offY: pos.y - s.y,
        moved: false, slop, touch, last: at,
      };
    } else {
      gestureRef.current = { kind: "pan", pointerId: e.pointerId, x0: pos.x, y0: pos.y, view0: currentView(geo), moved: false, slop, touch };
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!geo) return;
    const pointers = pointersRef.current;
    if (!pointers.has(e.pointerId)) return;
    const pos = localXy(e);
    pointers.set(e.pointerId, pos);
    const g = gestureRef.current;
    if (!g) return;

    if (g.kind === "pinch") {
      const a = pointers.get(g.a);
      const b = pointers.get(g.b);
      if (!a || !b) return;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const k = Math.min(geo.maxK, Math.max(1, g.view0.k * (Math.max(1, dist(a, b)) / g.d0)));
      // The spot of the film that was between the fingers stays between them, so a pinch also pans.
      const anchor = toFilm(g.mx0, g.my0, g.view0, geo);
      applyView({ k, cx: anchor.x - (mx - geo.vw / 2) / (geo.bw * k), cy: anchor.y - (my - geo.vh / 2) / (geo.bh * k) }, geo);
      return;
    }
    if (g.pointerId !== e.pointerId) return;

    const dx = pos.x - g.x0;
    const dy = pos.y - g.y0;
    if (!g.moved) {
      if (Math.hypot(dx, dy) < g.slop) return;
      g.moved = true;
      if (g.kind === "point") {
        // Start the drag from where the finger is NOW, so the point does not jump by the few
        // pixels it took to tell a drag from a tap.
        g.offX += dx;
        g.offY += dy;
        if (g.target.kind === "lm" && g.target.id !== selected) onSelect(g.target.id);
      }
    }
    if (g.kind === "pan") {
      applyView({ k: g.view0.k, cx: g.view0.cx - dx / (geo.bw * g.view0.k), cy: g.view0.cy - dy / (geo.bh * g.view0.k) }, geo);
      return;
    }
    const f = toFilm(pos.x - g.offX, pos.y - g.offY, currentView(geo), geo);
    const point = { x: clamp01(f.x), y: clamp01(f.y) };
    g.last = point;
    setDrag({ target: g.target, point, px: pos.x, py: pos.y, loupe: g.touch });
  };

  const tap = (x: number, y: number, touch: boolean, g: Geo) => {
    const f = toFilm(x, y, currentView(g), g);
    const inside = f.x >= 0 && f.x <= 1 && f.y >= 0 && f.y <= 1;
    if (mode === "scale") {
      if (canEdit && inside) onScaleTap(f);
      return;
    }
    if (placing && canEdit) {
      if (inside) onPlace(placing, f);
      return;
    }
    onSelect(hitLandmark(x, y, touch ? HIT_TOUCH : HIT_MOUSE, g));
  };

  const endPointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const pointers = pointersRef.current;
    const known = pointers.get(e.pointerId);
    if (!known) return;
    const pos = cancelled ? known : localXy(e);
    pointers.delete(e.pointerId);
    const g = gestureRef.current;
    if (!g) return;

    if (g.kind === "pinch") {
      if (e.pointerId !== g.a && e.pointerId !== g.b) return;
      const rest = [...pointers.entries()][0];
      // One finger stays down after a pinch: it carries on as a pan, and lifting it is never a tap.
      gestureRef.current = rest && geo
        ? { kind: "pan", pointerId: rest[0], x0: rest[1].x, y0: rest[1].y, view0: currentView(geo), moved: true, slop: 0, touch: true }
        : null;
      return;
    }
    if (g.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    setDrag(null);
    if (g.kind === "point" && dragLands(g.moved, g.touch, cancelled)) {
      commit(g.target, g.last);
      return;
    }
    // No taps on a film that is not on screen yet: a point must never be put down blind.
    if (cancelled || g.moved || !geo || load !== "ok") return;
    tap(pos.x, pos.y, g.touch, geo);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!geo) return;
    const v = currentView(geo);
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      applyView(zoomedView(v, geo.vw / 2, geo.vh / 2, 1.4, geo), geo);
      return;
    }
    if (e.key === "-") {
      e.preventDefault();
      applyView(zoomedView(v, geo.vw / 2, geo.vh / 2, 1 / 1.4, geo), geo);
      return;
    }
    if (e.key === "0") {
      e.preventDefault();
      applyView(FIT, geo);
      return;
    }
    const dir: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = dir[e.key];
    if (!d) return;
    e.preventDefault();
    const at = selected ? landmarks[selected] : undefined;
    if (mode === "points" && canEdit && selected && at) {
      // One screen pixel a press (ten with Shift): finer than any finger, for the last touch-up.
      const step = e.shiftKey ? 10 : 1;
      onMovePoint(selected, {
        x: clamp01(at.x + (d[0] * step) / (geo.bw * v.k)),
        y: clamp01(at.y + (d[1] * step) / (geo.bh * v.k)),
      });
      return;
    }
    applyView({ k: v.k, cx: v.cx + (d[0] * 48) / (geo.bw * v.k), cy: v.cy + (d[1] * 48) / (geo.bh * v.k) }, geo);
  };

  const zoomBy = (factor: number) => {
    if (geo) applyView(zoomedView(currentView(geo), geo.vw / 2, geo.vh / 2, factor, geo), geo);
  };

  // A resize can leave the remembered view outside its limits; what is drawn is always the clamped one.
  const v = geo ? clampView(view, geo) : view;
  const livePoint = (id: CephLandmarkId): CephPoint | undefined =>
    drag && drag.target.kind === "lm" && drag.target.id === id ? drag.point : landmarks[id];
  const liveScale = (index: number): CephPoint =>
    drag && drag.target.kind === "scale" && drag.target.index === index ? drag.point : scalePoints[index];

  const draggedId = drag && drag.target.kind === "lm" ? drag.target.id : null;
  const activeId = draggedId ?? selected;
  // The active point is drawn last so it is never under a neighbour.
  const order = activeId ? [...CEPH_LANDMARK_IDS.filter((id) => id !== activeId), activeId] : [...CEPH_LANDMARK_IDS];

  let loupe: { left: number; top: number } | null = null;
  if (drag && drag.loupe && geo) {
    // Above the finger; when there is no room above (the top of the film), beside it instead.
    let cx = Math.min(geo.vw - LOUPE_RADIUS - 4, Math.max(LOUPE_RADIUS + 4, drag.px));
    let cy = drag.py - LOUPE_RADIUS - 44;
    if (cy < LOUPE_RADIUS + 4) {
      cy = Math.min(geo.vh - LOUPE_RADIUS - 4, Math.max(LOUPE_RADIUS + 4, drag.py));
      cx = drag.px > geo.vw / 2 ? drag.px - LOUPE_RADIUS - 52 : drag.px + LOUPE_RADIUS + 52;
    }
    loupe = { left: cx - LOUPE_RADIUS, top: cy - LOUPE_RADIUS };
  }
  const loupeScale = v.k * LOUPE_ZOOM;

  const cursor = mode === "scale" || (placing && canEdit) ? "cursor-crosshair" : drag ? "cursor-grabbing" : "cursor-grab";
  // Zoomed in, every finger is the film's. At its normal size an up-or-down swipe is left to the
  // page: the film fills most of a phone screen, and a page that will not scroll from there feels stuck.
  const touchAction = isZoomedIn(v.k) ? "touch-none" : "touch-pan-y";
  const zoomButton = "grid h-11 w-11 place-items-center rounded-xl bg-surface/95 text-ink shadow-sm hover:bg-surface disabled:opacity-40";

  return (
    <div dir="ltr" className={`relative overflow-hidden rounded-2xl bg-ink-slab ${className}`}>
      <div
        ref={stageRef}
        role="group"
        tabIndex={0}
        aria-label={ar ? "أشعة Lateral Ceph والنقط عليها" : "The ceph film and its points"}
        className={`absolute inset-0 ${touchAction} select-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${cursor}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endPointer(e, false)}
        onPointerCancel={(e) => endPointer(e, true)}
        onLostPointerCapture={(e) => endPointer(e, true)}
        onKeyDown={onKeyDown}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image.url}
          alt=""
          draggable={false}
          onLoad={(e) => {
            setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight });
            setLoad("ok");
          }}
          onError={() => setLoad("error")}
          className="pointer-events-none absolute left-0 top-0 max-w-none select-none"
          style={
            geo
              ? {
                  width: geo.bw,
                  height: geo.bh,
                  transformOrigin: "0 0",
                  transform: `translate(${geo.vw / 2 - v.cx * geo.bw * v.k}px, ${geo.vh / 2 - v.cy * geo.bh * v.k}px) scale(${v.k})`,
                }
              : { width: 1, height: 1, opacity: 0 }
          }
        />

        {geo && load !== "error" && (
          <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
            {showLines && CEPH_LINES.map((line) => {
              const from = livePoint(line.from);
              const to = livePoint(line.to);
              if (!from || !to) return null;
              const a = toScreen(from, v, geo);
              const b = toScreen(to, v, geo);
              // A plane runs on past its two points; a quarter of its length each way reads as
              // "a plane" without crossing the whole film.
              const ex = line.extend ? (b.x - a.x) * 0.25 : 0;
              const ey = line.extend ? (b.y - a.y) * 0.25 : 0;
              return (
                <g key={line.key}>
                  <line x1={a.x - ex} y1={a.y - ey} x2={b.x + ex} y2={b.y + ey} className="stroke-ink-slab" strokeWidth={3} strokeOpacity={0.45} strokeLinecap="round" />
                  <line x1={a.x - ex} y1={a.y - ey} x2={b.x + ex} y2={b.y + ey} className="stroke-surface" strokeWidth={1.25} strokeOpacity={0.85} strokeLinecap="round" />
                </g>
              );
            })}

            {order.map((id) => {
              const p = livePoint(id);
              if (!p) return null;
              const s = toScreen(p, v, geo);
              const isMoved = moved.includes(id) || id === draggedId;
              return (
                <Mark
                  key={id}
                  x={s.x}
                  y={s.y}
                  id={id}
                  moved={isMoved}
                  unsure={!isMoved && unsure.includes(id)}
                  active={id === activeId}
                  label={showLabels || id === activeId}
                />
              );
            })}

            {mode === "scale" && scalePoints.length > 0 && (() => {
              const ends = scalePoints.map((_, index) => toScreen(liveScale(index), v, geo));
              return (
                <g>
                  {ends.length === 2 && (
                    <>
                      <line x1={ends[0].x} y1={ends[0].y} x2={ends[1].x} y2={ends[1].y} className="stroke-ink-slab" strokeWidth={4.5} strokeLinecap="round" />
                      <line x1={ends[0].x} y1={ends[0].y} x2={ends[1].x} y2={ends[1].y} className="stroke-accent" strokeWidth={2} strokeDasharray="6 4" />
                    </>
                  )}
                  {ends.map((s, index) => (
                    <g key={index}>
                      <circle cx={s.x} cy={s.y} r={8} className={HALO} strokeWidth={4.5} />
                      <circle cx={s.x} cy={s.y} r={8} className="fill-none stroke-accent" strokeWidth={2} />
                      <circle cx={s.x} cy={s.y} r={1.6} className="fill-accent stroke-ink-slab" strokeWidth={0.75} />
                    </g>
                  ))}
                </g>
              );
            })()}
          </svg>
        )}

        {loupe && geo && drag && (
          <div
            className="pointer-events-none absolute overflow-hidden rounded-full border-2 border-surface bg-ink-slab shadow-xl"
            style={{ left: loupe.left, top: loupe.top, width: LOUPE_RADIUS * 2, height: LOUPE_RADIUS * 2 }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image.url}
              alt=""
              draggable={false}
              className="absolute max-w-none select-none"
              style={{
                width: geo.bw * loupeScale,
                height: geo.bh * loupeScale,
                left: LOUPE_RADIUS - 2 - drag.point.x * geo.bw * loupeScale,
                top: LOUPE_RADIUS - 2 - drag.point.y * geo.bh * loupeScale,
              }}
            />
            {/* The cross leaves its middle open: the exact spot must stay visible. */}
            <span className="absolute left-1/2 top-2 h-[calc(50%-14px)] w-px -translate-x-1/2 bg-accent" />
            <span className="absolute bottom-2 left-1/2 h-[calc(50%-14px)] w-px -translate-x-1/2 bg-accent" />
            <span className="absolute left-2 top-1/2 h-px w-[calc(50%-14px)] -translate-y-1/2 bg-accent" />
            <span className="absolute right-2 top-1/2 h-px w-[calc(50%-14px)] -translate-y-1/2 bg-accent" />
            <span className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent" />
          </div>
        )}

        {load === "loading" && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-white">
            <Loader2 size={28} className="animate-spin" />
          </div>
        )}
        {load === "error" && (
          <div dir={ar ? "rtl" : "ltr"} className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-[15px] font-bold text-white">
            {ar ? "الأشعة مش راضية تفتح. اتأكد من النت وافتح الصفحة تاني." : "The film could not be opened. Check the internet and open the page again."}
          </div>
        )}
      </div>

      {hint && load === "ok" && (
        <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center px-14">
          <span dir={ar ? "rtl" : "ltr"} className="max-w-full truncate rounded-full bg-accent px-3.5 py-1.5 text-[13px] font-bold text-ink-on-accent shadow-sm">
            {hint}
          </span>
        </div>
      )}

      {geo && load === "ok" && (
        <div className="absolute bottom-2 right-2 grid gap-1.5">
          {/* Fingers pinch; the plus and minus are for a mouse without a wheel. */}
          <button type="button" onClick={() => zoomBy(1.5)} disabled={v.k >= geo.maxK - 0.001} aria-label={ar ? "كبّر" : "Zoom in"} className={`${zoomButton} max-sm:hidden`}>
            <Plus size={18} />
          </button>
          <button type="button" onClick={() => zoomBy(1 / 1.5)} disabled={v.k <= 1.001} aria-label={ar ? "صغّر" : "Zoom out"} className={`${zoomButton} max-sm:hidden`}>
            <Minus size={18} />
          </button>
          <button type="button" onClick={() => applyView(FIT, geo)} disabled={v.k <= 1.001} aria-label={ar ? "الأشعة كلها" : "Show the whole film"} className={zoomButton}>
            <Maximize size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
