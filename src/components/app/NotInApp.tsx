import { useNavigate } from "react-router-dom";
import { Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

/** The app stores do not let an app sell plans and adverts for software its own way, so these stay on the website. */
export function NotInApp({ what }: { what: string }) {
  const navigate = useNavigate();
  const back = <Button variant="outline" onClick={() => navigate(-1)}>Go back</Button>;
  return <div className="container mx-auto max-w-2xl px-4 py-10"><EmptyState icon={Globe} title="Not in the app" description={`${what} cannot be bought or changed in the app. What you already have works here as usual.`} action={back} /></div>;
}
