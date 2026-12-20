"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { moveRoundLineAction } from "@/app/jobs/requirements-actions";

/*
 * Drag to reorder the lines of a round. The lines themselves are drawn on the
 * server: each is an element with `data-line` (its words) holding a handle
 * with `data-grip`. This wrapper listens for drags and key presses on those
 * handles and saves each move; the page then refreshes in place, so the order
 * on screen is always the saved one.
 *
 * Keyboard: Space or Enter on a handle picks the line up, the arrow keys move
 * it one place (each move is saved), Enter or Space drops it and Escape puts
 * it back where it started.
 */

/** The line being dragged, shared so a section header can take a drop too. */
export interface LineDrag {
  stepId: string;
  list: string;
  /** Lists with the same group can trade lines. */
  group: string | null;
  text: string;
}
let dragging: LineDrag | null = null;
export const currentLineDrag = (): LineDrag | null => dragging;

/** Fired when a line is dropped on another list, or on the header of its section. */
export const LINE_TO_LIST = "round-line-to-list";
export interface LineToList {
  drag: LineDrag;
  toList: string;
  /** The place in that list; left out, the line goes to its end. */
  toIndex?: number;
}
/** Tells every list that the drag is over, wherever it ended. */
export const endLineDrag = (): void => {
  dragging = null;
};

const END = 9999;

const lineOf = (el: EventTarget | null): HTMLElement | null =>
  el instanceof Element ? el.closest<HTMLElement>("[data-line]") : null;
const gripOf = (el: EventTarget | null): HTMLElement | null =>
  el instanceof Element ? el.closest<HTMLElement>("[data-grip]") : null;

export function DragList({
  stepId,
  list,
  group = null,
  label,
  ordered = false,
  className,
  children,
}: {
  stepId: string;
  /** The list these lines belong to, or "agenda". */
  list: string;
  group?: string | null;
  /** What the list holds, for screen readers: "Prep to do". */
  label: string;
  ordered?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLUListElement & HTMLOListElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  /** The line picked up with the keyboard, and where it started. */
  const [held, setHeld] = useState<{ text: string; from: number } | null>(null);
  const refocus = useRef<string | null>(null);

  const items = useCallback(
    (): HTMLElement[] =>
      root.current
        ? Array.from(root.current.children).filter(
            (c): c is HTMLElement =>
              c instanceof HTMLElement && c.dataset.line !== undefined,
          )
        : [],
    [],
  );
  const indexOf = useCallback(
    (text: string) => items().findIndex((li) => li.dataset.line === text),
    [items],
  );

  const move = useCallback(
    (from: string, text: string, toIndex: number, toList?: string) => {
      setError(null);
      start(async () => {
        const problem = await moveRoundLineAction(
          stepId,
          from,
          text,
          toIndex,
          toList,
        );
        if (problem) setError(problem);
      });
    },
    [stepId],
  );

  const clearMarks = useCallback(() => {
    for (const li of items()) {
      delete li.dataset.drop;
      delete li.dataset.dragging;
    }
  }, [items]);

  // The held line keeps its outline and its focus through each refresh.
  useEffect(() => {
    for (const li of items()) {
      if (held && li.dataset.line === held.text) li.dataset.held = "";
      else delete li.dataset.held;
    }
    if (!pending && refocus.current !== null) {
      const li = items().find((x) => x.dataset.line === refocus.current);
      li?.querySelector<HTMLElement>("[data-grip]")?.focus();
      refocus.current = null;
    }
  });

  // A drop on another list or its header is saved here, by the list the line came from.
  useEffect(() => {
    const onMove = (e: Event) => {
      const d = (e as CustomEvent<LineToList>).detail;
      if (!d || d.drag.stepId !== stepId || d.drag.list !== list) return;
      move(list, d.drag.text, d.toIndex ?? END, d.toList);
    };
    window.addEventListener(LINE_TO_LIST, onMove);
    return () => window.removeEventListener(LINE_TO_LIST, onMove);
  }, [stepId, list, move]);

  const accepts = (d: LineDrag | null): d is LineDrag =>
    !!d &&
    d.stepId === stepId &&
    (d.list === list || (group !== null && d.group === group));

  /** Where a drop at this pointer would put the line: a place among all the lines. */
  const placeAt = (e: DragEvent): number => {
    const all = items();
    const over = lineOf(e.target);
    if (!over || !all.includes(over)) return all.length;
    const box = over.getBoundingClientRect();
    const after = e.clientY > box.top + box.height / 2;
    return all.indexOf(over) + (after ? 1 : 0);
  };

  const onDragStart = (e: DragEvent) => {
    const grip = gripOf(e.target);
    const li = lineOf(grip);
    const text = li?.dataset.line;
    if (!grip || !li || text === undefined || pending) {
      e.preventDefault();
      return;
    }
    dragging = { stepId, list, group, text };
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", text);
    e.dataTransfer.setDragImage(li, 12, 12);
    li.dataset.dragging = "";
    setHeld(null);
  };

  const onDragOver = (e: DragEvent) => {
    if (!accepts(dragging)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const all = items();
    const place = placeAt(e);
    for (const [i, li] of all.entries()) {
      if (i === place) li.dataset.drop = "before";
      else if (i === all.length - 1 && place === all.length)
        li.dataset.drop = "after";
      else delete li.dataset.drop;
    }
  };

  const onDrop = (e: DragEvent) => {
    const d = dragging;
    if (!accepts(d)) return;
    e.preventDefault();
    const place = placeAt(e);
    clearMarks();
    dragging = null;
    if (d.list !== list) {
      window.dispatchEvent(
        new CustomEvent<LineToList>(LINE_TO_LIST, {
          detail: { drag: d, toList: list, toIndex: place },
        }),
      );
      return;
    }
    const from = indexOf(d.text);
    if (from < 0) return;
    const to = place > from ? place - 1 : place;
    if (to === from) return;
    refocus.current = d.text;
    move(list, d.text, to);
    setSaid(`Moved to place ${to + 1} of ${items().length}.`);
  };

  const onDragEnd = () => {
    dragging = null;
    clearMarks();
  };

  const onDragLeave = (e: DragEvent) => {
    if (
      e.relatedTarget instanceof Node &&
      root.current?.contains(e.relatedTarget)
    )
      return;
    for (const li of items()) delete li.dataset.drop;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const grip = gripOf(e.target);
    const text = lineOf(grip)?.dataset.line;
    if (!grip || text === undefined) return;
    const count = items().length;
    const at = indexOf(text);
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (held?.text === text) {
        setHeld(null);
        setSaid(`Dropped at place ${at + 1} of ${count}.`);
      } else {
        setHeld({ text, from: at });
        setSaid(
          `Picked up, place ${at + 1} of ${count}. Arrow keys move it, Enter drops it, Escape puts it back.`,
        );
      }
      return;
    }
    if (held?.text !== text) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setHeld(null);
      if (at !== held.from && !pending) {
        refocus.current = text;
        move(list, text, held.from);
      }
      setSaid("Put back where it started.");
      return;
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    if (pending) return;
    const to = at + (e.key === "ArrowUp" ? -1 : 1);
    if (to < 0 || to >= count) return;
    refocus.current = text;
    move(list, text, to);
    setSaid(`Place ${to + 1} of ${count}.`);
  };

  const props = {
    ref: root,
    "data-drag-list": list,
    "aria-label": label,
    "aria-busy": pending || undefined,
    className: `${className ?? ""} ${pending ? "opacity-60" : ""}`,
    onDragStart,
    onDragOver,
    onDragLeave,
    onDrop,
    onDragEnd,
    onKeyDown,
  };
  return (
    <>
      {ordered ? (
        <ol {...props}>{children}</ol>
      ) : (
        <ul {...props}>{children}</ul>
      )}
      <span className="sr-only" aria-live="assertive">
        {said}
      </span>
      {error ? (
        <p role="alert" className="mt-1 text-xs font-bold text-danger">
          {error}
        </p>
      ) : null}
    </>
  );
}
