import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A column that stays in view while the page scrolls (the live previews beside a form). CSS `position: sticky` can't do it here:
 * the page's content box is an `overflow: auto` box that does not scroll by itself (the whole page does), and sticky follows
 * the nearest such box, so it never sticks. So once the column's own place scrolls up under the header (`top`), the column
 * is fixed at `top`, at the same left and width, and its place keeps its height so nothing jumps. Only from `minWidth` px
 * of window width up (below that the column sits under the form as usual).
 */
export default function StickyColumn({ children, top = 96, minWidth = 1280, testId }: { children: ReactNode; top?: number; minWidth?: number; testId?: string }) {
  const place = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [fixed, setFixed] = useState<{ left: number; width: number } | null>(null);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const update = () => {
      const el = place.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const wide = window.innerWidth >= minWidth;
      setFixed(wide && rect.top < top ? { left: rect.left, width: rect.width } : null);
    };
    update();
    // capture: a scroll inside any box counts too
    window.addEventListener('scroll', update, { passive: true, capture: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [top, minWidth]);

  // its place keeps the column's height while the column is fixed
  useLayoutEffect(() => {
    if (!fixed && inner.current) setHeight(inner.current.getBoundingClientRect().height);
  });

  return (
    <div ref={place} style={fixed ? { minHeight: height } : undefined}>
      <div
        ref={inner}
        data-testid={testId}
        data-fixed={fixed ? 'true' : 'false'}
        style={fixed ? { position: 'fixed', top, left: fixed.left, width: fixed.width, maxHeight: `calc(100vh - ${top + 16}px)`, overflowY: 'auto', zIndex: 20, borderRadius: 16 } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
