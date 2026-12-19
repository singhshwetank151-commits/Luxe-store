import { useCallback, useRef, useState } from 'react';

const SWIPE_THRESHOLD_PX = 40;
const LOCK_SLOP_PX = 8;

/**
 * Provides smooth horizontal touch and mouse-drag swipe handlers with live pixel drag feedback.
 */
export function useHorizontalSwipe({ enabled = true, onNext, onPrev }) {
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const gestureRef = useRef({
    active: false,
    mode: null,
    startX: 0,
    startY: 0,
    lastDx: 0,
    axis: null,
  });
  const wasSwipedRef = useRef(false);

  const resetGesture = useCallback(() => {
    gestureRef.current.active = false;
    gestureRef.current.mode = null;
    gestureRef.current.axis = null;
    gestureRef.current.lastDx = 0;
    setIsDragging(false);
    setDragOffsetX(0);
  }, []);

  const finishGesture = useCallback(() => {
    const dx = gestureRef.current.lastDx;
    const wasHorizontal = gestureRef.current.axis === 'x';
    resetGesture();
    if (!wasHorizontal) return;

    if (Math.abs(dx) > LOCK_SLOP_PX) {
      wasSwipedRef.current = true;
      window.setTimeout(() => {
        wasSwipedRef.current = false;
      }, 250);
    }

    if (dx <= -SWIPE_THRESHOLD_PX) {
      onNext?.();
    } else if (dx >= SWIPE_THRESHOLD_PX) {
      onPrev?.();
    }
  }, [onNext, onPrev, resetGesture]);

  const onTouchStart = useCallback(
    (e) => {
      if (!enabled || e.touches.length !== 1) return;
      if (e.target.closest?.('button, a, input, select')) return;
      const t = e.touches[0];
      gestureRef.current = {
        active: true,
        mode: 'touch',
        startX: t.clientX,
        startY: t.clientY,
        lastDx: 0,
        axis: null,
      };
      wasSwipedRef.current = false;
    },
    [enabled]
  );

  const onTouchMove = useCallback((e) => {
    const g = gestureRef.current;
    if (!g.active || g.mode !== 'touch' || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;

    if (!g.axis) {
      if (Math.abs(dx) < LOCK_SLOP_PX && Math.abs(dy) < LOCK_SLOP_PX) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        g.axis = 'y';
        return;
      }
      g.axis = 'x';
      setIsDragging(true);
    }

    if (g.axis === 'x') {
      g.lastDx = dx;
      setDragOffsetX(dx);
    }
  }, []);

  const onTouchEnd = useCallback(() => {
    if (gestureRef.current.active && gestureRef.current.mode === 'touch') {
      finishGesture();
    }
  }, [finishGesture]);

  const onPointerDown = useCallback(
    (e) => {
      if (!enabled || e.pointerType !== 'mouse' || e.button !== 0) return;
      if (e.target.closest?.('button, a, input, select, video')) return;
      gestureRef.current = {
        active: true,
        mode: 'mouse',
        startX: e.clientX,
        startY: e.clientY,
        lastDx: 0,
        axis: null,
      };
      wasSwipedRef.current = false;
    },
    [enabled]
  );

  const onPointerMove = useCallback((e) => {
    const g = gestureRef.current;
    if (!g.active || g.mode !== 'mouse') return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;

    if (!g.axis) {
      if (Math.abs(dx) < LOCK_SLOP_PX && Math.abs(dy) < LOCK_SLOP_PX) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        g.axis = 'y';
        return;
      }
      g.axis = 'x';
      setIsDragging(true);
    }

    if (g.axis === 'x') {
      g.lastDx = dx;
      setDragOffsetX(dx);
    }
  }, []);

  const onPointerUp = useCallback(() => {
    if (gestureRef.current.active && gestureRef.current.mode === 'mouse') {
      finishGesture();
    }
  }, [finishGesture]);

  return {
    dragOffsetX,
    isDragging,
    wasSwipedRef,
    handlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: resetGesture,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: resetGesture,
    },
  };
}
