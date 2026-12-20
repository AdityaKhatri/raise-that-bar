import { useEffect } from 'react';
import type { RefObject } from 'react';

/** Keyboards shorter than this are not counted as open (browser bars change the height too). */
const KEYBOARD_MIN_PX = 120;

/**
 * Keeps a full-screen popup backdrop on the part of the screen the on-screen
 * keyboard leaves visible. The app's viewport meta asks for
 * `interactive-widget=resizes-visual`, so the keyboard covers the page instead
 * of resizing it, and a sheet pinned to the bottom would sit under it.
 *
 * Sets `--vv-top` and `--vv-height` on the element (its CSS places itself with
 * them) and `data-keyboard` while the keyboard is open.
 */
export function useFitVisualViewport(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    const el = ref.current;
    const vv = window.visualViewport;
    if (!active || !el || !vv) return;
    const fit = () => {
      el.style.setProperty('--vv-top', `${vv.offsetTop}px`);
      el.style.setProperty('--vv-height', `${vv.height}px`);
      el.toggleAttribute('data-keyboard', window.innerHeight - vv.height > KEYBOARD_MIN_PX);
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
    };
  }, [ref, active]);
}
