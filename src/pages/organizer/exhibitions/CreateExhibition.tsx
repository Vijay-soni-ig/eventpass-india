import EventCategorySelector from "@/components/events/EventCategorySelector";
import { useRef, useState } from "react";
import { useDefaultCity } from "@/hooks/organizer/useDefaultCity";
import { CityPicker } from "@/components/ui/city-picker";
import { EventImageField } from "@/components/events/EventImageField";
import { EventSeoSection } from "@/components/events/EventSeoSection";
import { VenuePicker } from "@/components/venue/VenuePicker";
import { PageHeader } from "@/components/ui/page-header";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Calendar, CircleHelp, MapPin, Ticket, Store, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useCreateExhibition } from "@/hooks/exhibitor/useExhibitions";
import { TicketDaysField } from "@/components/organizer/exhibitions/TicketDaysField";
import { PlanFullNotice } from "@/components/organizer/PlanFullNotice";
import { BrochureStart } from "@/components/organizer/exhibitions/BrochureStart";
import { DraftNoteLine, DraftReview } from "@/components/organizer/exhibitions/DraftReview";
import { applyDraft, notesAfterRemoving, type DraftNote, type ExpoDraft } from "@/lib/brochure";

const STEPS = [
  { id: 1, title: "Basics", icon: Calendar },
  { id: 2, title: "Venue", icon: MapPin },
  { id: 3, title: "Tickets", icon: Ticket },
];
/** Only when a brochure listed stalls. Otherwise they are added in the exhibition's own Stalls section. */
const STALLS_STEP = { id: 4, title: "Stalls", icon: Store };
/** Only when a brochure had halls or questions; otherwise both are added later from the exhibition's own page. */
const EXTRAS_STEP = { id: 5, title: "Halls and questions", icon: CircleHelp };

const STALL_SIZES = [
  { value: "3x3m", label: "3x3m (Basic)" },
  { value: "4x4m", label: "4x4m (Standard)" },
  { value: "6x6m", label: "6x6m (Premium)" },
  { value: "9x9m", label: "9x9m (Extra Large)" },
];

interface FieldErrors {
  name?: string;
  category?: string;
  city?: string;
  venue?: string;
  startDate?: string;
  endDate?: string;
}


export default function CreateExhibition() {
  const navigate = useNavigate();
  const createExhibition = useCreateExhibition();
  const [currentStep, setCurrentStep] = useState(1);
  const [errors, setErrors] = useState<FieldErrors>({});
  // Picking a saved venue (Venues screen) links the exhibition to it; typing a venue by hand still works.
  const [venueId, setVenueId] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    name: "",
    category: "",
    description: "",
    coverImageUrl: "",
    seoTitle: "",
    seoDescription: "",
    seoImageUrl: "",
    venue: "",
    city: "",
    startDate: "",
    endDate: "",
    tickets: [{ name: "General Entry", price: "", quantity: "", tax: "0" }] as { name: string; price: string; quantity: string; tax: string; allDays?: boolean }[],
    stallTypes: [] as { name: string; size: string; price: string; quantity: string }[],
    halls: [] as string[],
    faqs: [] as { question: string; answer: string }[],
  });
  // What a brochure left for the organizer to check or fill in; null when no brochure was read.
  const [review, setReview] = useState<{ found: number; notes: DraftNote[] } | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const reviewRef = useRef<HTMLDivElement>(null);
  const steps = [
    ...STEPS,
    ...(formData.stallTypes.length > 0 ? [STALLS_STEP] : []),
    ...(formData.halls.length + formData.faqs.length > 0 ? [EXTRAS_STEP] : []),
  ];
  const position = steps.findIndex((step) => step.id === currentStep);
  const lastStep = position === steps.length - 1;
  // A one-day exhibition has nothing to choose.
  const severalDays = Boolean(formData.startDate && formData.endDate && formData.endDate > formData.startDate);
  const notes = review?.notes ?? [];
  const noteFor = (key: string) => notes.find((n) => n.key === key);
  const setNotes = (change: (notes: DraftNote[]) => DraftNote[]) => setReview((r) => r && { ...r, notes: change(r.notes) });
  const settle = (key: string) => {
    setNotes((all) => all.filter((n) => n.key !== key));
    setRowErrors(({ [key]: _done, ...rest }) => rest);
  };
  const noteLine = (key: string) => <DraftNoteLine note={noteFor(key)} onRight={settle} />;

  const cellNote = (key: string) => (
    <>
      {rowErrors[key] && <p className="text-xs text-destructive">{rowErrors[key]}</p>}
      {!rowErrors[key] && noteLine(key)}
    </>
  );

  const takeDraft = (draft: ExpoDraft) => {
    const result = applyDraft(formData, draft);
    setFormData(result.form);
    if (draft.venue.value) setVenueId(null);
    setErrors({});
    setRowErrors({});
    setReview({ found: result.found, notes: result.notes });
    setCurrentStep(1);
    requestAnimationFrame(() => reviewRef.current?.scrollIntoView({ block: "start" }));
  };

  const openField = (key: string, step: number) => {
    setCurrentStep(step);
    // The step's fields are drawn first; a saved venue has its own box.
    setTimeout(() => {
      const field = document.getElementById(key) ?? document.getElementById("exhibition-saved-venue");
      field?.scrollIntoView({ block: "center" });
      field?.focus({ preventScroll: true });
    }, 50);
  };

  const setTicket = (index: number, field: "name" | "price" | "quantity" | "tax", value: string) => {
    setFormData((f) => ({ ...f, tickets: f.tickets.map((t, i) => (i === index ? { ...t, [field]: value } : t)) }));
    settle(`ticket-${field}-${index}`);
  };
  const setStall = (index: number, field: "name" | "size" | "price" | "quantity", value: string) => {
    setFormData((f) => ({ ...f, stallTypes: f.stallTypes.map((t, i) => (i === index ? { ...t, [field]: value } : t)) }));
    settle(`stall-${field === "name" ? "type" : field}-${index}`);
  };
  const removeRow = (list: "tickets" | "stallTypes" | "halls" | "faqs", index: number) => {
    setFormData((f) => ({ ...f, [list]: (f[list] as unknown[]).filter((_, i) => i !== index) }));
    setRowErrors({});
    setNotes((all) => notesAfterRemoving(all, { tickets: "ticket", stallTypes: "stall", halls: "hall", faqs: "faq" }[list], index));
    // The last row of a step takes the step with it.
    const emptied = currentStep === STALLS_STEP.id ? formData.stallTypes.length === 1 : currentStep === EXTRAS_STEP.id && formData.halls.length + formData.faqs.length === 1;
    if (emptied) setCurrentStep(steps[position - 1].id);
  };

  useDefaultCity(formData.city, (city) => setFormData((f) => (f.city ? f : { ...f, city })));

  const validateStep = (step: number): boolean => {
    const next: FieldErrors = {};
    if (step === 1) {
      if (!formData.name.trim()) next.name = "Exhibition name is required";
      if (!formData.category) next.category = "Category is required";
    }
    if (step === 2) {
      if (!formData.city) next.city = "City is required";
      if (!formData.venue.trim()) next.venue = "Venue is required";
      if (!formData.startDate) next.startDate = "Start date is required";
      if (!formData.endDate) next.endDate = "End date is required";
      if (formData.startDate && formData.endDate && formData.endDate < formData.startDate) {
        next.endDate = "End date must be after the start date";
      }
    }
    // A row someone started and left without a price used to be dropped without a word.
    const rows: Record<string, string> = {};
    if (step === 3) {
      formData.tickets.forEach((t, i) => {
        if (t.price === "" && t.quantity !== "") rows[`ticket-price-${i}`] = "Add the price, or 0 if it is free.";
        if (t.price !== "" && !t.name.trim()) rows[`ticket-name-${i}`] = "Give the ticket a name.";
      });
    }
    if (step === 4) {
      formData.stallTypes.forEach((t, i) => {
        if (t.price === "" && (t.quantity !== "" || noteFor(`stall-price-${i}`))) rows[`stall-price-${i}`] = "Add the price, or 0 if it is free.";
      });
    }
    if (step === 5) {
      formData.halls.forEach((h, i) => { if (!h.trim()) rows[`hall-name-${i}`] = "Give the hall a name, or remove it."; });
      formData.faqs.forEach((f, i) => { if (!f.question.trim() || !f.answer.trim()) rows[`faq-answer-${i}`] = "Fill in both, or remove this question."; });
    }
    setRowErrors(rows);
    setErrors(next);
    return Object.keys(next).length + Object.keys(rows).length === 0;
  };

  const buildPayload = (status: "draft" | "live") => ({
    name: formData.name,
    category: formData.category || undefined,
    description: formData.description || undefined,
    coverImageUrl: formData.coverImageUrl || undefined,
    seoTitle: formData.seoTitle.trim() || undefined,
    seoDescription: formData.seoDescription.trim() || undefined,
    seoImageUrl: formData.seoImageUrl || undefined,
    venue: formData.venue || undefined,
    venueId: venueId ?? undefined,
    city: formData.city || undefined,
    startDate: formData.startDate || undefined,
    endDate: formData.endDate || undefined,
    status,
    ticketTypes: formData.tickets
      .filter((t) => t.name && t.price)
      .map((t) => ({
        name: t.name,
        price: Number(t.price) || 0,
        quantity: Number(t.quantity) || 0,
        taxPercent: Number(t.tax) || 0,
        allDays: severalDays && Boolean(t.allDays),
        visible: true,
      })),
    stalls: formData.stallTypes
      .filter((s) => s.name && s.price)
      .flatMap((s) =>
        Array.from({ length: Math.max(1, Number(s.quantity) || 1) }, () => ({
          stallType: s.name,
          size: s.size || undefined,
          price: Number(s.price) || 0,
        }))
      ),
    halls: formData.halls.map((h) => h.trim()).filter(Boolean),
    faqs: formData.faqs.map((f) => ({ question: f.question.trim(), answer: f.answer.trim() })),
  });

  const handleCreate = () => {
    // Stops at the first step with something wrong, and leaves its messages showing.
    const wrong = steps.find((step) => !validateStep(step.id));
    if (wrong) {
      setCurrentStep(wrong.id);
      return;
    }
    const unchecked = notes.find((n) => n.status === "check");
    if (unchecked) {
      // At the top: at the bottom of a phone it would cover the Next button.
      toast.error("Check the details from your brochure first. This is the next one.", { position: "top-center" });
      openField(unchecked.key, unchecked.step);
      return;
    }
    createExhibition.mutate(buildPayload("draft"), {
      onSuccess: (exhibition) => {
        toast.success(formData.stallTypes.length > 0 ? "Exhibition created as a draft. Check its floor plan, then publish when ready." : "Exhibition created as a draft. Add your stalls next, then publish when ready.");
        navigate(`/organizer/exhibitions/${exhibition.id}`);
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to create exhibition"),
    });
  };

  const handleNext = () => {
    if (!validateStep(currentStep)) return;
    if (!lastStep) {
      setCurrentStep(steps[position + 1].id);
    } else {
      handleCreate();
    }
  };

  const handleBack = () => {
    if (position > 0) setCurrentStep(steps[position - 1].id);
  };

  const addTicketType = () => {
    setFormData({ ...formData, tickets: [...formData.tickets, { name: "", price: "", quantity: "", tax: "0" }] });
  };

  const addStallType = () => {
    setFormData({
      ...formData,
      stallTypes: [...formData.stallTypes, { name: "standard", size: "4x4m", price: "", quantity: "" }],
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" aria-label="Back to exhibitions" onClick={() => navigate("/organizer/exhibitions")}>
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <PageHeader title="Create exhibition" description="Set up your exhibition in a few simple steps" />
      </div>

      <PlanFullNotice needsStalls={formData.stallTypes.length > 0} />

      {review ? (
        <div ref={reviewRef} className="scroll-mt-20">
          <DraftReview
            found={review.found}
            notes={notes}
            onOpen={(note) => openField(note.key, note.step)}
            onAllRight={() => setNotes((all) => all.filter((n) => n.status !== "check"))}
          />
        </div>
      ) : (
        <BrochureStart onDraft={takeDraft} />
      )}

      {/* Progress Steps */}
      <div className="flex items-center justify-between bg-card border border-border rounded-xl p-4 overflow-x-auto">
        {steps.map((step, index) => (
          <div key={step.id} className="flex items-center">
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  "w-10 h-10 rounded-full flex items-center justify-center transition-colors flex-shrink-0",
                  currentStep > step.id
                    ? "bg-success text-success-ink-foreground"
                    : currentStep === step.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground"
                )}
              >
                {currentStep > step.id ? <Check className="w-5 h-5" /> : <step.icon className="w-5 h-5" />}
              </div>
              <span
                className={cn(
                  "font-medium hidden sm:block whitespace-nowrap",
                  currentStep === step.id ? "text-foreground" : "text-muted-foreground"
                )}
              >
                {step.title}
              </span>
            </div>
            {index < steps.length - 1 && (
              <div className={cn("mx-1.5 h-0.5 w-3 sm:mx-3 sm:w-16", currentStep > step.id ? "bg-success" : "bg-border")} />
            )}
          </div>
        ))}
      </div>

      <div className="bg-card border border-border rounded-xl p-6">
        {currentStep === 1 && (
          <div className="space-y-6">
            <h3 className="font-semibold text-lg">Basic information</h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="exhibition-name">Exhibition name *</Label>
                <Input
                  id="exhibition-name"
                  placeholder="e.g., TechConnect 2026"
                  value={formData.name}
                  onChange={(e) => { setFormData({ ...formData, name: e.target.value }); settle("exhibition-name"); }}
                  aria-invalid={!!errors.name}
                />
                {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
                {noteLine("exhibition-name")}
              </div>

              <div className="space-y-2">
                <Label htmlFor="exhibition-category">Category *</Label>
                <EventCategorySelector
                  id="exhibition-category"
                  valueBy="name"
                  allowNone={false}
                  value={formData.category}
                  onChange={(category) => { setFormData({ ...formData, category }); settle("exhibition-category"); }}
                  invalid={!!errors.category}
                />
                {errors.category && <p className="text-xs text-destructive">{errors.category}</p>}
                {noteLine("exhibition-category")}
              </div>

              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="exhibition-description">Description</Label>
                <Textarea
                  id="exhibition-description"
                  placeholder="Tell visitors and exhibitors about your exhibition..."
                  rows={4}
                  value={formData.description}
                  onChange={(e) => { setFormData({ ...formData, description: e.target.value }); settle("exhibition-description"); }}
                />
                {noteLine("exhibition-description")}
              </div>

              <div className="md:col-span-2">
                <EventImageField
                  id="exhibition-cover"
                  label="Cover image"
                  hint="The main picture on the exhibition page and in listings. Upload one or paste a link."
                  value={formData.coverImageUrl}
                  onChange={(url) => setFormData((f) => ({ ...f, coverImageUrl: url }))}
                />
              </div>

              <div className="md:col-span-2">
                <EventSeoSection
                  idPrefix="exhibition"
                  values={{ seoTitle: formData.seoTitle, seoDescription: formData.seoDescription, seoImageUrl: formData.seoImageUrl }}
                  onChange={(seo) => setFormData((f) => ({ ...f, ...seo }))}
                  fallbackTitle={formData.name}
                  fallbackDescription={formData.description}
                />
              </div>
            </div>
          </div>
        )}

        {currentStep === 2 && (
          <div className="space-y-6">
            <h3 className="font-semibold text-lg">Venue</h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2 md:col-span-2">
                <CityPicker
                  idPrefix="exhibition"
                  required
                  value={formData.city}
                  onChange={(city) => { setFormData({ ...formData, city }); settle("exhibition-city"); }}
                  error={errors.city}
                />
                {noteLine("exhibition-city")}
              </div>

              <div className="space-y-2 md:col-span-2">
              <VenuePicker
                idPrefix="exhibition"
                required
                venueId={venueId}
                venue={formData.venue}
                error={errors.venue}
                onChange={(choice) => {
                  setVenueId(choice.venueId);
                  if (choice.venueId) setErrors((e) => ({ ...e, venue: undefined, city: undefined }));
                  setFormData((f) => ({ ...f, venue: choice.venue, city: choice.city ?? f.city }));
                  settle("exhibition-venue");
                }}
              />
                {noteLine("exhibition-venue")}
              </div>

              <div className="space-y-2">
                <Label htmlFor="exhibition-start-date">Start date *</Label>
                <Input
                  id="exhibition-start-date"
                  type="date"
                  value={formData.startDate}
                  onChange={(e) => { setFormData({ ...formData, startDate: e.target.value }); settle("exhibition-start-date"); }}
                  aria-invalid={!!errors.startDate}
                />
                {errors.startDate && <p className="text-xs text-destructive">{errors.startDate}</p>}
                {noteLine("exhibition-start-date")}
              </div>

              <div className="space-y-2">
                <Label htmlFor="exhibition-end-date">End date *</Label>
                <Input
                  id="exhibition-end-date"
                  type="date"
                  value={formData.endDate}
                  onChange={(e) => { setFormData({ ...formData, endDate: e.target.value }); settle("exhibition-end-date"); }}
                  aria-invalid={!!errors.endDate}
                />
                {errors.endDate && <p className="text-xs text-destructive">{errors.endDate}</p>}
                {noteLine("exhibition-end-date")}
              </div>

              <div className="space-y-2 md:col-span-2">
                <p className="text-xs text-muted-foreground">
                  A floor plan image can be uploaded from the exhibition's page once it's created.
                </p>
              </div>
            </div>
          </div>
        )}

        {currentStep === 3 && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-lg">Ticket types</h3>
              <Button variant="outline" size="sm" onClick={addTicketType}>
                Add ticket type
              </Button>
            </div>

            <div className="space-y-4">
              {formData.tickets.map((ticket, index) => (
                <div key={index} className="bg-secondary/50 rounded-lg p-4 space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor={`ticket-name-${index}`}>Ticket name</Label>
                      <Input
                        id={`ticket-name-${index}`}
                        placeholder="e.g., VIP Pass"
                        value={ticket.name}
                        onChange={(e) => setTicket(index, "name", e.target.value)}
                      />
                      {cellNote(`ticket-name-${index}`)}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`ticket-price-${index}`}>Price (₹)</Label>
                      <Input
                        id={`ticket-price-${index}`}
                        type="number"
                        placeholder="0"
                        value={ticket.price}
                        onChange={(e) => setTicket(index, "price", e.target.value)}
                      />
                      {cellNote(`ticket-price-${index}`)}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`ticket-quantity-${index}`}>Quantity</Label>
                      <Input
                        type="number"
                        placeholder="0"
                        id={`ticket-quantity-${index}`}
                        value={ticket.quantity}
                        onChange={(e) => setTicket(index, "quantity", e.target.value)}
                      />
                      {cellNote(`ticket-quantity-${index}`)}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`ticket-tax-${index}`}>Tax %</Label>
                      <Select
                        value={ticket.tax}
                        onValueChange={(v) => setTicket(index, "tax", v)}
                      >
                        <SelectTrigger id={`ticket-tax-${index}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="0">0%</SelectItem>
                          <SelectItem value="5">5%</SelectItem>
                          <SelectItem value="12">12%</SelectItem>
                          <SelectItem value="18">18%</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {severalDays && (
                      <div className="col-span-2">
                        <TicketDaysField id={`ticket-days-${index}`} allDays={Boolean(ticket.allDays)} onChange={(allDays) => setFormData((f) => ({ ...f, tickets: f.tickets.map((t, i) => (i === index ? { ...t, allDays } : t)) }))} />
                      </div>
                    )}
                  </div>
                  {formData.tickets.length > 1 && (
                    <Button variant="ghost" size="sm" onClick={() => removeRow("tickets", index)} aria-label={`Remove this ticket type, number ${index + 1}`}>
                      <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Remove
                    </Button>
                  )}
                </div>
              ))}
            </div>
            {formData.stallTypes.length === 0 && (
              <p className="text-sm text-muted-foreground">You add stalls after this, in the exhibition's Stalls section.</p>
            )}
          </div>
        )}

        {currentStep === STALLS_STEP.id && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-lg">Stall configuration</h3>
              <Button variant="outline" size="sm" onClick={addStallType}>
                Add stall type
              </Button>
            </div>

            <div className="space-y-4">
              {formData.stallTypes.map((stall, index) => (
                <div key={index} className="bg-secondary/50 rounded-lg p-4 space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor={`stall-type-${index}`}>Stall type</Label>
                      {/* The API accepts exactly premium | standard | basic; a free-text box let
                          organizers type values (e.g. "Standard") the server rejects with a 400. */}
                      <Select
                        value={stall.name}
                        onValueChange={(v) => setStall(index, "name", v)}
                      >
                        <SelectTrigger id={`stall-type-${index}`}>
                          <SelectValue placeholder="Select type" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="premium">Premium</SelectItem>
                          <SelectItem value="standard">Standard</SelectItem>
                          <SelectItem value="basic">Basic</SelectItem>
                          <SelectItem value="corner">Corner</SelectItem>
                          <SelectItem value="island">Island</SelectItem>
                        </SelectContent>
                      </Select>
                      {cellNote(`stall-type-${index}`)}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`stall-size-${index}`}>Size</Label>
                      <Select
                        value={stall.size}
                        onValueChange={(v) => setStall(index, "size", v)}
                      >
                        <SelectTrigger id={`stall-size-${index}`}>
                          <SelectValue placeholder="Select size" />
                        </SelectTrigger>
                        <SelectContent>
                          {[...STALL_SIZES, ...(stall.size && !STALL_SIZES.some((o) => o.value === stall.size) ? [{ value: stall.size, label: stall.size }] : [])].map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {cellNote(`stall-size-${index}`)}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`stall-price-${index}`}>Price (₹)</Label>
                      <Input
                        type="number"
                        placeholder="0"
                        id={`stall-price-${index}`}
                        value={stall.price}
                        onChange={(e) => setStall(index, "price", e.target.value)}
                      />
                      {cellNote(`stall-price-${index}`)}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`stall-quantity-${index}`}>Quantity</Label>
                      <Input
                        type="number"
                        placeholder="0"
                        id={`stall-quantity-${index}`}
                        value={stall.quantity}
                        onChange={(e) => setStall(index, "quantity", e.target.value)}
                      />
                      {cellNote(`stall-quantity-${index}`)}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => removeRow("stallTypes", index)} aria-label={`Remove this stall type, number ${index + 1}`}>
                    <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Remove
                  </Button>
                </div>
              ))}
            </div>

            <p className="text-xs text-muted-foreground">
              Individual stall positions can be arranged afterwards in the Stall Layout Editor, from the exhibition's
              page. Booking add-ons for exhibitors are set up under Stalls once it is created.
            </p>
          </div>
        )}

        {currentStep === EXTRAS_STEP.id && (
          <div className="space-y-6">
            <h3 className="font-semibold text-lg">Halls and questions</h3>
            {formData.halls.length > 0 && (
              <div className="space-y-3">
                <p className="text-sm font-medium">Halls</p>
                {formData.halls.map((hall, index) => (
                  <div key={index}>
                    <div className="flex gap-2">
                      <Input
                        id={`hall-name-${index}`}
                        aria-label={`Hall ${index + 1}`}
                        maxLength={80}
                        value={hall}
                        onChange={(e) => { setFormData((f) => ({ ...f, halls: f.halls.map((h, i) => (i === index ? e.target.value : h)) })); settle(`hall-name-${index}`); }}
                      />
                      <Button variant="ghost" size="icon" aria-label={`Remove hall ${index + 1}`} onClick={() => removeRow("halls", index)}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                    </div>
                    {cellNote(`hall-name-${index}`)}
                  </div>
                ))}
              </div>
            )}
            {formData.faqs.length > 0 && (
              <div className="space-y-3">
                <p className="text-sm font-medium">Questions visitors and exhibitors ask</p>
                {formData.faqs.map((faq, index) => {
                  const change = (field: "question" | "answer", value: string) => {
                    setFormData((f) => ({ ...f, faqs: f.faqs.map((q, i) => (i === index ? { ...q, [field]: value } : q)) }));
                    settle(`faq-answer-${index}`);
                  };
                  return (
                    <div key={index} className="space-y-2 rounded-lg bg-secondary/50 p-4">
                      <div className="flex gap-2">
                        <Input aria-label={`Question ${index + 1}`} maxLength={200} value={faq.question} onChange={(e) => change("question", e.target.value)} />
                        <Button variant="ghost" size="icon" aria-label={`Remove question ${index + 1}`} onClick={() => removeRow("faqs", index)}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                      </div>
                      <Textarea id={`faq-answer-${index}`} aria-label={`Answer ${index + 1}`} rows={2} maxLength={2000} value={faq.answer} onChange={(e) => change("answer", e.target.value)} />
                      {cellNote(`faq-answer-${index}`)}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex justify-between">
        <Button variant="outline" onClick={handleBack} disabled={currentStep === 1}>
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back
        </Button>
        <div className="flex gap-3">
          <Button variant="outline" onClick={() => navigate("/organizer/exhibitions")}>
            Cancel
          </Button>
          <Button onClick={handleNext} disabled={createExhibition.isPending}>
            {lastStep
              ? createExhibition.isPending
                ? "Creating..."
                : "Create exhibition"
              : "Next"}
            {!lastStep && <ArrowRight className="w-4 h-4 ml-2" />}
          </Button>
        </div>
      </div>
    </div>
  );
}
