import { FormEvent, useEffect, useRef, useState } from "react";
import { siteOrigin } from "@/lib/nativeApp";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, ArrowLeft, Users, Ticket, CalendarPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { usePublicEvent } from "@/hooks/usePublicEvents";
import { api, ApiError } from "@/lib/apiClient";
import { useAuth } from "@/hooks/useAuth";
import { useMyRegistrations } from "@/hooks/useMyRegistrations";
import { downloadEventIcs, googleCalendarUrl } from "@/lib/calendar";

type Registration = {
  id: string;
  status: "PENDING" | "CONFIRMED" | "CANCELLED" | "WAITLISTED";
  fullName: string;
  email: string;
};

export default function EventRegistration() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data, isLoading, isError, refetch } = usePublicEvent(id);
  const idempotencyKey = useRef(crypto.randomUUID());
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", companyName: "", consentAccepted: false });
  const [registration, setRegistration] = useState<Registration | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const { user } = useAuth();
  const already = useMyRegistrations(!!user).data?.registrations.find((row) => row.event.id === id && row.status !== "CANCELLED");

  // A signed-in visitor should not retype who they are; fill only what is still empty.
  useEffect(() => {
    if (!user) return;
    setForm((current) => ({
      ...current,
      fullName: current.fullName || user.fullName || "",
      email: current.email || user.email || "",
      phone: current.phone || user.phone || "",
    }));
  }, [user]);

  if (isLoading) {
    return <div className="min-h-screen"><Header/><main className="container mx-auto px-4 min-h-[calc(100dvh-10rem)] flex flex-col justify-center space-y-5"><Skeleton className="h-8 w-2/3"/><Skeleton className="h-96 w-full max-w-2xl"/></main><Footer/></div>;
  }

  if (isError || !data) {
    return <div className="min-h-screen"><Header/><main className="container mx-auto px-4 py-20"><ErrorState centered title="Event not found" description="This event may no longer be public." onRetry={() => refetch()}/></main><Footer/></div>;
  }

  const { event } = data;
  const registrationEnabled = event.moduleEnablements.some((module) => module.moduleType === "REGISTRATION");
  const ticketingEnabled = event.moduleEnablements.some((module) => module.moduleType === "TICKETING");

  if (!registrationEnabled) {
    return <div className="min-h-screen"><Header/><main className="container mx-auto px-4 py-20"><ErrorState centered title="Registration is unavailable" description="This event is not currently accepting registrations." onRetry={() => navigate(`/event/${event.id}`)}/></main><Footer/></div>;
  }

  if (already && !registration) {
    return <div className="min-h-screen"><Header/><main className="container mx-auto px-4 py-20 text-center"><h1 className="text-2xl font-semibold">{already.status === "CONFIRMED" ? "You are already registered" : already.status === "WAITLISTED" ? "You are on the waitlist" : "Your registration is waiting for approval"}</h1><p className="mx-auto mt-2 max-w-md text-muted-foreground">{event.title}</p><div className="mt-6 flex flex-wrap justify-center gap-3"><Button asChild><Link to="/my-tickets">See my registration</Link></Button><Button asChild variant="outline"><Link to={`/event/${event.id}`}>Back to event</Link></Button></div></main><Footer/></div>;
  }

  async function submit(eventForm: FormEvent) {
    eventForm.preventDefault();
    setSubmitting(true);
    setError("");

    try {
      const response = await api.post<{ registration: Registration }>("/api/registrations", {
        eventId: event.id,
        fullName: form.fullName,
        email: form.email,
        phone: form.phone || undefined,
        companyName: form.companyName || undefined,
        consentAccepted: form.consentAccepted,
      }, { "Idempotency-Key": idempotencyKey.current });
      setRegistration(response.registration);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Registration failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (registration) {
    const pending = registration.status === "PENDING";
    const waitlisted = registration.status === "WAITLISTED";
    const confirmed = registration.status === "CONFIRMED";
    const calendarEvent = {
      id: `registration-${registration.id}`,
      title: event.title,
      venue: event.venue,
      city: event.city,
      startDate: event.startDate,
      endDate: event.endDate,
      url: `${siteOrigin()}/event/${event.id}`,
    };
    const googleUrl = googleCalendarUrl(calendarEvent);
    return <div className="min-h-screen bg-background"><Header/><main className="container mx-auto px-4 py-12">
      <Card className="mx-auto max-w-2xl">
        <CardContent className="p-8 text-center space-y-5">
          <CheckCircle2 className="mx-auto h-14 w-14 text-primary"/>
          <div>
            <h1 className="text-2xl font-semibold">{waitlisted ? "You're on the waitlist" : pending ? "Registration submitted" : "You're registered"}</h1>
            <p className="mt-2 text-muted-foreground">{waitlisted ? "This event is full right now. If a seat opens up you'll be moved up automatically, in the order people joined." : pending ? "Your registration is pending organizer approval." : "Your registration has been confirmed."}</p>
          </div>
          <div className="rounded-lg border bg-muted/30 p-4 text-left text-sm">
            <p><span className="font-medium">Event:</span> {event.title}</p>
            <p><span className="font-medium">Name:</span> {registration.fullName}</p>
            <p><span className="font-medium">Email:</span> {registration.email}</p>
            <p><span className="font-medium">Reference:</span> <span className="font-mono">{registration.id.slice(0, 8).toUpperCase()}</span></p>
          </div>
          <div className="flex flex-col sm:flex-row flex-wrap gap-3 justify-center">
            {user
              ? <Button asChild><Link to="/my-tickets">View my registrations</Link></Button>
              : <Button asChild><Link to={`/event/${event.id}`}>Back to event</Link></Button>}
            {confirmed && event.startDate && (
              <Button type="button" variant="outline" className="gap-2" onClick={() => downloadEventIcs(calendarEvent)}>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" /> Add to calendar
              </Button>
            )}
            {confirmed && googleUrl && <Button asChild variant="ghost"><a href={googleUrl} target="_blank" rel="noopener noreferrer">Google Calendar</a></Button>}
            {registration.status === "CONFIRMED" && ticketingEnabled && (
              <Button asChild variant="outline" className="gap-2">
                <Link to={`/event/${event.id}/tickets?registration=${encodeURIComponent(registration.id)}`}>
                  <Ticket className="h-4 w-4" /> Continue to tickets
                </Link>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </main><Footer/></div>;
  }

  return <div className="min-h-screen bg-background"><Header/>
    <main className="container mx-auto px-4 py-8">
      <Link to={`/event/${event.id}`} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-6"><ArrowLeft className="h-4 w-4"/>Back to event</Link>
      <div className="grid lg:grid-cols-[1fr_420px] gap-8 items-start">
        <section>
          <p className="text-sm text-primary font-medium flex items-center gap-2"><Users className="h-4 w-4"/>Event registration</p>
          <h1 className="mt-2 text-3xl font-semibold">{event.title}</h1>
          <p className="mt-3 text-muted-foreground">Register to attend this event. Your details are used only to manage your event registration.</p>
        </section>
        <Card>
          <CardHeader><CardTitle>Registration details</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              <div><Label htmlFor="registration-name">Full name</Label><Input id="registration-name" autoComplete="name" required minLength={2} maxLength={120} value={form.fullName} onChange={(e) => setForm({...form, fullName: e.target.value})}/></div>
              <div><Label htmlFor="registration-email">Email</Label><Input id="registration-email" type="email" autoComplete="email" inputMode="email" required maxLength={254} value={form.email} onChange={(e) => setForm({...form, email: e.target.value})}/></div>
              <div><Label htmlFor="registration-phone">Phone <span className="text-muted-foreground">(optional)</span></Label><Input id="registration-phone" type="tel" autoComplete="tel" inputMode="tel" maxLength={30} value={form.phone} onChange={(e) => setForm({...form, phone: e.target.value})}/></div>
              <div><Label htmlFor="registration-company">Company <span className="text-muted-foreground">(optional)</span></Label><Input id="registration-company" autoComplete="organization" maxLength={160} value={form.companyName} onChange={(e) => setForm({...form, companyName: e.target.value})}/></div>
              <div className="flex items-start gap-3"><Checkbox id="registration-consent" checked={form.consentAccepted} onCheckedChange={(checked) => setForm({...form, consentAccepted: checked === true})}/><Label htmlFor="registration-consent" className="text-sm leading-5 font-normal">I agree to the event registration terms and consent to the organizer using these details to manage my attendance.</Label></div>
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
              <Button type="submit" className="w-full" disabled={submitting || !form.consentAccepted}>{submitting ? "Submitting…" : "Complete registration"}</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main><Footer/></div>;
}
