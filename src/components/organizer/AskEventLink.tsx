import { Link } from "react-router-dom";
import { MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOrganizerAi } from "@/hooks/organizer/useAskEvent";

/** The way to "Ask your event". Nothing shows while AI help is off. */
export function AskEventLink() {
  const { data } = useOrganizerAi();
  if (!data?.ask) return null;
  return (
    <Button asChild variant="outline">
      <Link to="/organizer/ask"><MessageCircleQuestion className="mr-2 h-4 w-4" aria-hidden="true" />Ask a question</Link>
    </Button>
  );
}
