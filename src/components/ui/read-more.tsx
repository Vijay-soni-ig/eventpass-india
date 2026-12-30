import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Long text shown as its first lines, with "Read more" only when there is more. The whole text is always in the page.
 * The first lines run on without blank lines; the paragraphs are back once the text is open.
 */
export function ReadMore({ text, about, className, clampClassName = "line-clamp-5" }: {
  text: string;
  /** What the text is about, for screen readers: "Read more about Opening keynote". */
  about: string;
  className?: string;
  clampClassName?: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => setFits(false), [text]);
  // Measured while cut short. A text that fits is simply shown, and stays so.
  useLayoutEffect(() => {
    const element = ref.current;
    if (element && !open && !fits && element.scrollHeight <= element.clientHeight + 1) setFits(true);
  }, [open, fits, text]);
  const cut = !open && !fits;
  return (
    <div>
      <p ref={ref} className={cn("break-words", className, cut ? clampClassName : "whitespace-pre-line")}>{text}</p>
      {!fits && (
        <Button type="button" variant="link" className="min-h-11 p-0" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Read more"}<span className="sr-only"> about {about}</span>
        </Button>
      )}
    </div>
  );
}
