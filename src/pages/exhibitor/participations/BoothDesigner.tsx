import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DashboardBreadcrumb } from "@/components/dashboard/DashboardBreadcrumb";
import { BoothPreview, type PreviewStall } from "@/components/floorplan/BoothPreview";
import { stallFits } from "@/components/floorplan/three/oneStallPlan";
import { createThemeReader, mix, parseHex, toHex } from "@/components/floorplan/three/themeColours";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { StatusBadge } from "@/components/ui/status-badge";
import { useBoothDesign, useSaveBoothDesign, type BoothCompany } from "@/hooks/exhibitor/useBoothDesign";
import { useParticipations } from "@/hooks/exhibitor/useParticipations";
import { useAuth } from "@/hooks/useAuth";
import { BOOTH_STATUS, BOOTH_TEXT_LIMIT, colourName, drawnDesign, sameDesign, stallsLabel, type BoothDesign, type BoothDesignForm } from "@/lib/boothDesign";
import { isPastBooking } from "@/lib/exhibitorBookings";
import { businessDisplayName } from "@/lib/exhibitorBusinessName";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { sortByStallCode } from "@/lib/stallCodes";

/** Where a new design starts: the company's own colours, or the site's when it has none. */
function startingDesign(company: BoothCompany): BoothDesignForm {
  const theme = createThemeReader();
  const [card, ink] = [theme.token("--card"), theme.token("--foreground")];
  const main = parseHex(company.brandPrimaryColor) ?? theme.token("--primary");
  const second = parseHex(company.brandSecondaryColor) ?? main;
  theme.dispose();
  return {
    wallColor: toHex(mix(card, second, 0.3)),
    counter: "back",
    counterColor: toHex(main),
    screen: false,
    screenColor: toHex(ink),
    screenText: null,
    banner: "none",
    bannerColor: toHex(main),
    bannerText: null,
  };
}

/** What the exhibitor has to know about the design they sent. */
function statusLine(saved: BoothDesign | null): string {
  if (!saved) return "Choose how your stall looks, then send it to the organizer. Visitors see it in the 3D hall once it is approved.";
  if (saved.status === "approved") return "Visitors see this design in the 3D hall. You can change it and send it again at any time.";
  if (saved.status === "pending") return saved.inHall ? "The organizer has your new design. Until they approve it, visitors see the one before it." : "The organizer has your design. Visitors see it once it is approved.";
  return saved.inHall ? "The organizer asked for changes. Until a new design is approved, visitors see the one before it." : "The organizer asked for changes. Change your design and send it again.";
}

export default function BoothDesigner() {
  const { id } = useParams();
  const { user } = useAuth();
  const bookings = useParticipations();
  const booking = bookings.data?.find((item) => item.id === id);
  const design = useBoothDesign(booking ? id : undefined);

  if (bookings.isLoading || design.isLoading) return <LoadingState label="Loading your booth design..." />;
  // A failed reload keeps the page, and with it a design that was not sent yet.
  if (bookings.isError && !bookings.data) return <ErrorState description="Couldn't load this booking." onRetry={() => bookings.refetch()} />;
  if (!booking) return <EmptyState title="Booking not found" description="This booking isn't available for your exhibitor businesses." />;
  if (!design.data) return <ErrorState description="Couldn't load your booth design." onRetry={() => design.refetch()} />;

  const past = isPastBooking(booking);
  const closed =
    booking.status !== "confirmed"
      ? "You can design your booth once your stall booking is confirmed."
      : past
        ? "This exhibition is over, so its hall can no longer be changed."
        : !hasExhibitorPermissionForBusiness(user?.roles, booking.exhibitorBusinessId, "exhibitionExhibitor:manage")
          ? design.data.boothDesign
            ? "You can look at the design. Only team members who manage bookings can change it."
            : "Only team members who manage bookings can design the booth."
          : null;

  return (
    <div className="space-y-6">
      <DashboardBreadcrumb items={[{ label: "My bookings", to: "/exhibitor-dashboard/participations" }]} page="Booth design" />
      <PageHeader
        leading={
          <Button variant="ghost" size="icon" asChild>
            <Link to="/exhibitor-dashboard/participations" aria-label="Back to My bookings">
              <ArrowLeft className="w-5 h-5" />
            </Link>
          </Button>
        }
        title="Booth design"
        description={[booking.exhibition?.name, stallsLabel(booking.stalls ?? [])].filter(Boolean).join(" · ")}
      />
      {closed && !(booking.status === "confirmed" && design.data.boothDesign) ? (
        <EmptyState title="Nothing to design here" description={closed} />
      ) : (
        <Designer key={booking.id} participationId={booking.id} saved={design.data.boothDesign} company={design.data.company} stalls={booking.stalls ?? []} closed={closed} />
      )}
    </div>
  );
}

const PLAIN_STALL: PreviewStall = { code: null };

function Designer({ participationId, saved, company, stalls, closed }: { participationId: string; saved: BoothDesign | null; company: BoothCompany; stalls: PreviewStall[]; closed: string | null }) {
  const save = useSaveBoothDesign(participationId);
  const confirm = useConfirm();
  const [form, setForm] = useState<BoothDesignForm>(() => saved?.design ?? startingDesign(company));
  // What the form was last filled from. When the design changes elsewhere (a colleague sent or removed one), the form follows
  // only while nothing was changed here, so a design that was not sent yet is never lost.
  const filledFrom = useRef(form);
  useEffect(() => {
    const next = saved?.design ?? startingDesign(company);
    const before = filledFrom.current;
    filledFrom.current = next;
    setForm((now) => (sameDesign(now, before) ? next : now));
  }, [saved, company]);
  const unsent = !closed && !sameDesign(form, filledFrom.current);
  const set = (change: Partial<BoothDesignForm>) => setForm((old) => ({ ...old, ...change }));
  const drawn = useMemo(() => drawnDesign(form), [form]);
  const name = businessDisplayName(company.companyName);
  const stall = useMemo(() => sortByStallCode(stalls)[0] ?? PLAIN_STALL, [stalls]);
  // One design dresses all the stalls of a booking, so a choice is offered when any of them has room for it.
  const fits = stalls.length ? stalls.map(stallFits) : [stallFits(PLAIN_STALL)];
  const [anyWalls, anyCounter] = [fits.some((f) => f.hasWalls), fits.some((f) => f.counterFits)];
  const unchanged = !!saved && saved.status !== "changes_requested" && sameDesign(form, saved.design);

  const send = () =>
    save.mutate(form, {
      onSuccess: (sent) => {
        // As the server tidied it (spaces in the words).
        if (sent) {
          filledFrom.current = sent.design;
          setForm(sent.design);
        }
        toast.success("Design sent. The organizer will review it.");
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't send your design"),
    });
  const remove = async () => {
    const sure = await confirm({
      title: "Remove your booth design?",
      description: saved?.inHall ? "Your stall becomes a plain one in the 3D hall straight away. A new design needs the organizer's approval again." : "The organizer will no longer see it, and your stall stays a plain one in the 3D hall.",
      confirmLabel: "Remove design",
      cancelLabel: "Keep design",
      destructive: true,
    });
    if (!sure) return;
    save.mutate(null, {
      onSuccess: () => {
        filledFrom.current = startingDesign(company);
        setForm(filledFrom.current);
        toast.success("Booth design removed");
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't remove your design"),
    });
  };

  return (
    <div className="flex flex-col gap-6 lg:grid lg:grid-cols-2 lg:items-start">
      <div className="space-y-3 lg:order-1">
        <div className="flex flex-wrap items-center gap-2">
          {saved && <StatusBadge status={BOOTH_STATUS[saved.status].tone} label={BOOTH_STATUS[saved.status].label} />}
          <p className="text-sm text-muted-foreground">{closed ?? statusLine(saved)}</p>
        </div>
        {saved?.reviewNote && (
          <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Organizer's note</p>
            <p className="mt-1 whitespace-pre-line text-muted-foreground">{saved.reviewNote}</p>
          </div>
        )}
        {stalls.length > 1 && <p className="text-sm text-muted-foreground">All your {stalls.length} stalls at this exhibition get the same design.</p>}
      </div>

      {/* Stays in sight while the choices below it change what it shows. */}
      <BoothPreview
        design={drawn}
        name={name}
        logoUrl={company.logoUrl}
        stall={stall}
        className="sticky -top-4 z-10 md:-top-6 lg:top-0 sideways:static lg:row-span-2 lg:order-2"
        pictureClassName="h-48 sm:h-72 lg:h-96"
      />

      <form
        // Tabbing back up stops a control below the picture, not behind it.
        className="space-y-6 lg:order-3 [&_button]:scroll-mt-56 [&_input]:scroll-mt-56 sm:[&_button]:scroll-mt-80 sm:[&_input]:scroll-mt-80 sideways:[&_button]:scroll-mt-4 sideways:[&_input]:scroll-mt-4 lg:[&_button]:scroll-mt-4 lg:[&_input]:scroll-mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <fieldset disabled={!!closed || save.isPending} className="min-w-0 space-y-6">
          {anyWalls && (
            <Part title="Walls">
              <ColourField id="wall-colour" label="Wall colour" value={form.wallColor} onChange={(wallColor) => set({ wallColor })} />
            </Part>
          )}
          <Part title="Counter" note={anyCounter ? undefined : "Your stall is too small for a counter. Stalls from 2 × 2 m have room for one."}>
            {anyCounter && (
              <>
                <Choice label="Counter" name="counter" value={form.counter} onChange={(counter) => set({ counter })} options={[["none", "No counter"], ["front", "At the front"], ["back", "At the back"]]} />
                {form.counter !== "none" && <ColourField id="counter-colour" label="Counter colour" value={form.counterColor} onChange={(counterColor) => set({ counterColor })} />}
              </>
            )}
          </Part>
          <Part title="Screen">
            <Choice label="Screen" name="screen" value={form.screen ? "yes" : "none"} onChange={(value) => set({ screen: value === "yes" })} options={[["none", "No screen"], ["yes", anyWalls ? "On the back wall" : "In the middle"]]} />
            {form.screen && (
              <>
                <WordsField id="screen-words" label="Words on the screen" value={form.screenText} onChange={(screenText) => set({ screenText })} />
                <ColourField id="screen-colour" label="Screen colour" value={form.screenColor} onChange={(screenColor) => set({ screenColor })} />
              </>
            )}
          </Part>
          <Part title="Banner">
            <Choice label="Banner" name="banner" value={form.banner} onChange={(banner) => set({ banner })} options={[["none", "No banner"], ["left", "On the left"], ["right", "On the right"]]} />
            {form.banner !== "none" && (
              <>
                <WordsField id="banner-words" label="Words on the banner" value={form.bannerText} onChange={(bannerText) => set({ bannerText })} />
                <ColourField id="banner-colour" label="Banner colour" value={form.bannerColor} onChange={(bannerColor) => set({ bannerColor })} />
              </>
            )}
          </Part>
        </fieldset>
        {!closed && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-3">
              <Button type="submit" disabled={save.isPending || unchanged}>{save.isPending && save.variables ? "Sending..." : "Send for approval"}</Button>
              {saved && (
                <Button type="button" variant="ghost" className="text-destructive" disabled={save.isPending} onClick={() => void remove()}>
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  {save.isPending && !save.variables ? "Removing..." : "Remove design"}
                </Button>
              )}
            </div>
            {unchanged ? (
              <p className="text-sm text-muted-foreground">Change something to send it again.</p>
            ) : (
              unsent && !save.isPending && <p className="text-sm text-muted-foreground" aria-live="polite">You have changes that are not sent yet</p>
            )}
          </div>
        )}
      </form>
    </div>
  );
}

function Part({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4 md:p-6">
      <h2 className="font-semibold">{title}</h2>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {children}
    </section>
  );
}

function Choice<T extends string>({ label, name, value, onChange, options }: { label: string; name: string; value: T; onChange: (value: T) => void; options: Array<[T, string]> }) {
  return (
    <RadioGroup value={value} onValueChange={(next) => onChange(next as T)} aria-label={label} className="flex flex-wrap gap-x-6 gap-y-1">
      {options.map(([option, text]) => (
        <div key={option} className="flex min-h-11 items-center gap-3 md:min-h-8">
          <RadioGroupItem value={option} id={`${name}-${option}`} aria-label={text} />
          <Label htmlFor={`${name}-${option}`}>{text}</Label>
        </div>
      ))}
    </RadioGroup>
  );
}

function ColourField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-3">
        <Input id={id} type="color" value={value} onChange={(event) => onChange(event.target.value)} className="h-11 w-16 cursor-pointer p-1" />
        <span className="text-sm text-muted-foreground">{colourName(value)}</span>
      </div>
    </div>
  );
}

function WordsField({ id, label, value, onChange }: { id: string; label: string; value: string | null; onChange: (value: string) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value ?? ""} maxLength={BOOTH_TEXT_LIMIT} placeholder="e.g. Free demo at 3 pm" aria-describedby={`${id}-help`} onChange={(event) => onChange(event.target.value)} />
      <p id={`${id}-help`} className="text-xs text-muted-foreground">Leave it empty to show your company name. {(value ?? "").length}/{BOOTH_TEXT_LIMIT}</p>
    </div>
  );
}
