import { Heart } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useExhibitorFollow } from "@/hooks/useExhibitorDirectory";

/** Follow an exhibitor: one notice each time it gets a place at an expo. Signed-out people sign in and come back. */
export function FollowExhibitorButton({ id, name, returnTo }: { id: string; name: string; returnTo: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { state, change } = useExhibitorFollow(id, !!user);
  const following = !!user && !!state?.following;
  return (
    <Button
      type="button"
      variant={following ? "outline" : "default"}
      className="gap-2"
      disabled={change.isPending}
      aria-pressed={following}
      aria-label={following ? `Following ${name}` : `Follow ${name}`}
      onClick={() => {
        if (!user) {
          toast.error("Please sign in to follow this exhibitor");
          navigate(`/auth?redirect=${encodeURIComponent(returnTo)}`);
          return;
        }
        change.mutate(!following, {
          onSuccess: (next) => { if (next.following) toast.success(`We'll tell you when ${name} gets a place at an expo`); },
          onError: () => toast.error("Couldn't save that. Please try again."),
        });
      }}
    >
      <Heart className={`h-4 w-4 ${following ? "fill-current" : ""}`} aria-hidden="true" />
      {following ? "Following" : "Follow"}
    </Button>
  );
}
