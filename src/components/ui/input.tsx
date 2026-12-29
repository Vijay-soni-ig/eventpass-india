import * as React from "react";

import { cn } from "@/lib/utils";
import { DATE_INPUT_TYPES, dateInputPlaceholder, formatDateInputValue } from "@/lib/dateInputText";

const FIELD =
  "flex h-11 w-full rounded-lg border border-input bg-background px-4 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:border-transparent disabled:cursor-not-allowed disabled:opacity-50 transition-all duration-200 md:text-sm";

/**
 * A date or time box that reads the same for everyone ("8 Mar 2027", "Choose a date"), instead of the browser's
 * own "mm/dd/yyyy". It is still the browser's date field underneath, so the phone's date wheel, the calendar, the
 * keyboard, min and max and screen readers all work. As soon as someone types, the browser's own day, month and
 * year parts show, so they can see what they are changing.
 */
const DateInput = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, onClick, onKeyDown, onBlur, ...props }, ref) => {
    const [typing, setTyping] = React.useState(false);
    const value = typeof props.value === "string" ? props.value : "";
    return (
      <span
        className={cn(
          FIELD,
          "relative items-center p-0 focus-within:border-transparent focus-within:outline-none focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50",
          className,
        )}
      >
        <input
          {...props}
          ref={ref}
          type={type}
          className={cn("date-input h-full w-full min-w-0 rounded-[inherit] bg-transparent px-3 outline-none disabled:cursor-not-allowed", !typing && "date-input-quiet")}
          onClick={(event) => {
            onClick?.(event);
            if (event.defaultPrevented || props.readOnly) return;
            // A click anywhere in the box opens the calendar, not only one on the small icon.
            try {
              event.currentTarget.showPicker?.();
            } catch {
              /* Not allowed here, inside a frame for example: the icon still opens it. */
            }
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (/^[0-9]$/.test(event.key) || event.key.startsWith("Arrow") || event.key === "Backspace" || event.key === "Delete") setTyping(true);
          }}
          onBlur={(event) => {
            setTyping(false);
            onBlur?.(event);
          }}
        />
        {!typing && (
          <span aria-hidden="true" className={cn("pointer-events-none absolute left-3 right-9 truncate", !value && "text-muted-foreground")}>
            {value ? formatDateInputValue(type, value) : dateInputPlaceholder(type)}
          </span>
        )}
      </span>
    );
  },
);
DateInput.displayName = "DateInput";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    // Only a box whose value React holds can be written out; any other keeps the browser's own text.
    if (type && DATE_INPUT_TYPES.has(type) && props.value !== undefined) return <DateInput ref={ref} type={type} className={className} {...props} />;
    return <input type={type} className={cn(FIELD, className)} ref={ref} {...props} />;
  }
);
Input.displayName = "Input";

export { Input };
