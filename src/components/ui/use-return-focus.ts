import { useRef } from "react";

interface Handlers { onOpenAutoFocus?: (event: Event) => void; onCloseAutoFocus?: (event: Event) => void }

/**
 * Gives the keyboard back to what opened a dialog. Radix only does this for its own Trigger; a dialog opened from state
 * (a seat on a map, a row in a table) would otherwise leave the focus at the top of the page.
 */
export function useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus }: Handlers): Required<Handlers> {
  const opener = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: (event) => {
      opener.current = document.activeElement;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus: (event) => {
      onCloseAutoFocus?.(event);
      const from = opener.current as (Element & { focus?: () => void }) | null;
      if (event.defaultPrevented || !from?.isConnected || from === document.body || !from.focus) return;
      event.preventDefault();
      from.focus();
    },
  };
}
