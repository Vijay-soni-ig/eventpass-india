import { useEffect, useRef, useState } from "react";
import { FileText, FileUp, Loader2, Sparkles } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/apiClient";
import { BrochureError, readBrochureFile, type ExpoDraft } from "@/lib/brochure";

/** Fills the form from a brochure. Shows nothing at all when AI help is off: the form below works on its own. */
export function BrochureStart({ onDraft }: { onDraft: (draft: ExpoDraft) => void }) {
  const offered = useQuery({ queryKey: ["organizer-ai"], queryFn: () => api.get<{ expoDraft: boolean }>("/api/organizer/ai"), retry: false, staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [reading, setReading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Counts the readings, so an answer that comes after "Stop" or after leaving the page is ignored.
  const run = useRef(0);
  useEffect(() => () => { run.current += 1; }, []);

  if (!offered.data?.expoDraft) return null;

  const read = async (file: File | null) => {
    const own = ++run.current;
    setProblem(null);
    setReading(file ? "Opening the file…" : "Reading your brochure…");
    try {
      const content = file ? await readBrochureFile(file) : { text: text.trim(), pictures: [] };
      if (own !== run.current) return;
      setReading("Reading your brochure… This can take up to a minute.");
      const body = new FormData();
      body.set("text", content.text);
      for (const picture of content.pictures) body.append("pictures", picture);
      const { draft } = await api.post<{ draft: ExpoDraft }>("/api/organizer/ai/expo-draft", body);
      if (own !== run.current) return;
      setOpen(false);
      setText("");
      onDraft(draft);
    } catch (error) {
      if (own !== run.current) return;
      setProblem(error instanceof BrochureError || error instanceof ApiError ? error.message : "We could not reach the server. Check your internet connection and try again.");
    } finally {
      if (own === run.current) setReading(null);
    }
  };

  if (!open) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center">
        <Sparkles className="hidden h-5 w-5 shrink-0 text-primary sm:block" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">Have a brochure?</p>
          <p className="text-sm text-muted-foreground">We fill in the form from it. You check everything before it is saved.</p>
        </div>
        <Button variant="outline" onClick={() => setOpen(true)}>Fill in from a brochure</Button>
      </div>
    );
  }

  return (
    <section aria-label="Fill in from a brochure" className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
      <div>
        <h3 className="text-lg font-semibold">Fill in from a brochure</h3>
        <p className="text-sm text-muted-foreground">An AI service (Anthropic) reads it. We do not keep the file or the text.</p>
      </div>
      {reading ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-secondary/50 p-4">
          <Loader2 className="h-5 w-5 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
          <p role="status" className="min-w-0 flex-1 text-sm">{reading}</p>
          <Button variant="outline" size="sm" onClick={() => { run.current += 1; setReading(null); }}>Stop</Button>
        </div>
      ) : (
        <>
          <input
            ref={picker}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            className="hidden"
            aria-label="Brochure file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void read(file);
            }}
          />
          <Button variant="outline" className="w-full sm:w-auto" onClick={() => picker.current?.click()}>
            <FileUp className="mr-2 h-4 w-4" aria-hidden /> Choose a PDF or a photo
          </Button>
          <div className="space-y-2">
            <Label htmlFor="brochure-text">Or paste the text</Label>
            <Textarea id="brochure-text" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, dates, venue, stall sizes and prices…" />
          </div>
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={() => void read(null)} disabled={text.trim().length < 40}>
              <FileText className="mr-2 h-4 w-4" aria-hidden /> Read this text
            </Button>
            <Button variant="ghost" onClick={() => { setOpen(false); setProblem(null); }}>Cancel</Button>
          </div>
        </>
      )}
    </section>
  );
}
