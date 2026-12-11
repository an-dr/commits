/**
 * Height animations for content that folds open and shut: tree folders,
 * branch-panel sections, a commit's body. CSS cannot animate to an automatic
 * height, so the measured height is animated here instead, with any minimum
 * height lifted so rows that keep one (the branch panel's) can reach zero.
 * Every animation is skipped when the system asks for reduced motion, and the
 * caller's own show and hide steps run either way, so the end state never
 * depends on motion.
 */

const OPEN_MS = 160;
const CLOSE_MS = 130;

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Grows elements the caller has just shown from nothing to their natural
 * height. Call it after they are visible, so their height can be measured.
 */
export function animateOpen(elements: readonly HTMLElement[]): void {
  if (prefersReducedMotion()) {
    return;
  }
  for (const element of elements) {
    const height = element.offsetHeight;
    element.animate(
      [
        { height: "0px", minHeight: "0px", opacity: 0, overflow: "hidden" },
        { height: `${height}px`, minHeight: "0px", opacity: 1, overflow: "hidden" }
      ],
      { duration: OPEN_MS, easing: "cubic-bezier(0.2, 0, 0, 1)" }
    );
  }
}

/**
 * Shrinks visible elements to nothing, then resolves so the caller can hide or
 * remove them. They hold their final frame until the caller has done so.
 */
export function animateClose(elements: readonly HTMLElement[]): Promise<void> {
  if (prefersReducedMotion() || elements.length === 0) {
    return Promise.resolve();
  }
  const animations = elements.map((element) =>
    element.animate(
      [
        { height: `${element.offsetHeight}px`, minHeight: "0px", opacity: 1, overflow: "hidden" },
        { height: "0px", minHeight: "0px", opacity: 0, overflow: "hidden" }
      ],
      { duration: CLOSE_MS, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" }
    )
  );
  return Promise.all(animations.map((animation) => animation.finished)).then(
    () => {
      // Released on the next frame, after the caller has hidden the elements,
      // so they never flash back to full height in between.
      requestAnimationFrame(() => animations.forEach((animation) => animation.cancel()));
    },
    () => undefined
  );
}

/** Folds one element: shows and grows it, or shrinks it and adds `hidden`. */
export function foldElement(element: HTMLElement, open: boolean): void {
  if (open) {
    element.classList.remove("hidden");
    animateOpen([element]);
  } else {
    void animateClose([element]).then(() => element.classList.add("hidden"));
  }
}
