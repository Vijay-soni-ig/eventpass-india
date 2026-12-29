import { Link } from "react-router-dom";
import { MessageCircleQuestion } from "lucide-react";
import { useAssistantAvailable } from "@/hooks/useAssistant";

/** The way to the expo assistant from a search page. Nothing shows while the assistant is off. */
export function AssistantLink({ question = "" }: { question?: string }) {
  const { data: available } = useAssistantAvailable();
  if (!available) return null;
  return (
    <Link to={question ? `/assistant?q=${encodeURIComponent(question)}` : "/assistant"} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline">
      <MessageCircleQuestion className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>Ask in your own words: English, <span lang="hi">हिन्दी</span> or <span lang="gu">ગુજરાતી</span></span>
    </Link>
  );
}
