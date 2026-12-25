import { useEffect, useRef } from "react";
import { Bell, BellRing } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useSaleAlertState, useToggleSaleAlert } from "@/hooks/useSaleAlert";
import { ApiError } from "@/lib/apiClient";

/** The address a signed-out visitor comes back to: the event page turns the alert on when it sees it. */
export const SALE_ALERT_RETURN_PARAM = "notify";

/**
 * "Notify me when sales open", for an event whose tickets have a sale date ahead. One email, the moment tickets go
 * on sale. Signed-out visitors sign in and come back with the alert on; tapping again turns it off.
 */
export function SaleAlertButton({ eventId, returnTo, className = "", size, compact = false, variant = "default" }: {
  eventId: string;
  returnTo: string;
  className?: string;
  size?: ButtonProps["size"];
  /** "Notify me", for tight spots where the sale date is shown right beside the button. */
  compact?: boolean;
  /** Look before it is turned on; outline where something else on the card leads (a ticket holder's tickets). */
  variant?: "default" | "outline";
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: on = false } = useSaleAlertState(eventId, !!user);
  const { turnOn, turnOff } = useToggleSaleAlert(eventId);
  const pending = turnOn.isPending || turnOff.isPending;
  const active = !!user && on;

  const onClick = () => {
    if (!user) {
      toast.error("Please sign in to get the email when sales open");
      navigate(`/auth?redirect=${encodeURIComponent(`${returnTo}?${SALE_ALERT_RETURN_PARAM}=1`)}`);
      return;
    }
    if (active) {
      turnOff.mutate(undefined, { onError: () => toast.error("Couldn't turn off the email. Please try again.") });
      return;
    }
    turnOn.mutate(undefined, {
      onSuccess: () => toast.success("We'll email you when sales open"),
      onError: (error) => toast.error(error instanceof ApiError && error.status === 409 ? error.message : "Couldn't set up the email. Please try again."),
    });
  };

  return (
    <Button
      type="button"
      size={size}
      variant={active ? "secondary" : variant}
      className={`gap-2 ${className}`}
      onClick={onClick}
      disabled={pending}
      aria-pressed={active}
      aria-label={active ? "We'll email you when sales open. Turn off the email" : "Notify me when sales open"}
      data-testid="sale-alert-button"
    >
      {active ? <BellRing className="h-4 w-4" aria-hidden="true" /> : <Bell className="h-4 w-4" aria-hidden="true" />}
      {active ? "We'll email you" : compact ? "Notify me" : "Notify me when sales open"}
    </Button>
  );
}

/**
 * Back from signing in with ?notify=1: turn the alert on once, say so, and tidy the address. Rendered once by the
 * event page, only while sales are still ahead (otherwise it just tidies the address).
 */
export function SaleAlertReturn({ eventId, salesAhead }: { eventId: string; salesAhead: boolean }) {
  const { user, loading } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: on, isLoading } = useSaleAlertState(eventId, !!user && salesAhead);
  const { turnOn } = useToggleSaleAlert(eventId);
  const handled = useRef(false);
  const requested = searchParams.get(SALE_ALERT_RETURN_PARAM) === "1";

  useEffect(() => {
    if (!requested || handled.current || loading) return;
    if (user && salesAhead && isLoading) return;
    handled.current = true;
    const next = new URLSearchParams(searchParams);
    next.delete(SALE_ALERT_RETURN_PARAM);
    setSearchParams(next, { replace: true });
    if (!user || !salesAhead || on) return;
    turnOn.mutate(undefined, {
      onSuccess: () => toast.success("We'll email you when sales open"),
      onError: () => toast.error("Couldn't set up the email. Please tap Notify me again."),
    });
  }, [requested, loading, user, salesAhead, isLoading, on, searchParams, setSearchParams, turnOn]);

  return null;
}
