import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { useAuth, type AppUser } from "@/hooks/useAuth";
import { api } from "@/lib/apiClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";

export default function TeamInvitationAccept() {
  const { user, replaceUser } = useAuth();
  const sent = useRef(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const [state, setState] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Checking your invitation…");

  useEffect(() => {
    if (!token) {
      setState("error");
      setMessage("This invitation link is missing its token.");
      return;
    }
    if (!user) {
      navigate(`/auth?redirect=${encodeURIComponent(`/team-invitations/accept?token=${encodeURIComponent(token)}`)}`, { replace: true });
      return;
    }

    // An invitation works once, so it is sent once, whatever makes this run again.
    if (sent.current) return;
    sent.current = true;
    api.post<{ membership: { role: string; organizerId?: string; exhibitorBusinessId?: string } }>("/api/team-invitations/accept", { token })
      .then(async ({ membership }) => {
        // The signed-in person's access changed on the server: without it the workspace says "Access denied".
        const { user: updated } = await api.get<{ user: AppUser }>("/api/auth/me");
        replaceUser(updated);
        setState("success");
        setMessage("Your team access is now active.");
        toast.success("Invitation accepted");
        if (membership.organizerId) navigate("/organizer", { replace: true });
        else if (membership.exhibitorBusinessId) navigate("/exhibitor-dashboard", { replace: true });
        else navigate("/", { replace: true });
      })
      .catch((err) => {
        setState("error");
        setMessage(err instanceof Error ? err.message : "Unable to accept this invitation.");
      });
  }, [token, user, navigate, replaceUser]);

  return (
    <main className="min-h-screen flex items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          {state === "loading" ? <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" /> : state === "error" ? <AlertTriangle className="mx-auto h-8 w-8 text-destructive" aria-hidden="true" /> : <CheckCircle2 className="mx-auto h-8 w-8 text-primary" aria-hidden="true" />}
          <CardTitle>{state === "success" ? "Invitation accepted" : state === "error" ? "Invitation unavailable" : "Accepting invitation"}</CardTitle>
        </CardHeader>
        <CardContent className="text-center space-y-4">
          <p className="text-sm text-muted-foreground">{message}</p>
          {state === "error" && <Button onClick={() => navigate("/")}>Go to ExhibitTix</Button>}
        </CardContent>
      </Card>
    </main>
  );
}
