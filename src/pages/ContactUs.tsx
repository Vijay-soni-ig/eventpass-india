import { useState } from "react";
import { Mail, Phone, MapPin, Clock, Send, Building2, Ticket, Loader2, Check, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/apiClient";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { telHref, useSiteContact, type SiteContact } from "@/hooks/useSiteContact";

// Same Google "search query" map-link format already established in
// VenueInfo.tsx — no new maps SDK/API key, no invented coordinates.
const mapUrl = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

// Email, phone, hours and address come from Super Admin > Settings (see useSiteContact).
// A phone, hours or address card is shown only when it has been configured — never a placeholder.
function buildContactInfo(contact: SiteContact) {
  return [
    {
      icon: Mail,
      title: "Email Us",
      detail: contact.supportEmail,
      subDetail: "We respond within 24 hours",
      href: `mailto:${contact.supportEmail}`,
      external: false,
    },
    ...(contact.supportPhone
      ? [{ icon: Phone, title: "Call Us", detail: contact.supportPhone, subDetail: contact.supportHours ?? "", href: telHref(contact.supportPhone), external: false }]
      : []),
    ...(contact.supportAddress
      ? [{ icon: MapPin, title: "Visit Us", detail: contact.supportAddress, subDetail: "", href: mapUrl(contact.supportAddress), external: true }]
      : []),
    ...(contact.supportHours
      ? [{ icon: Clock, title: "Business Hours", detail: contact.supportHours, subDetail: "", href: null as string | null, external: false }]
      : []),
  ];
}

const FAQS = [
  { q: "How do I book tickets?", a: "Simply find your exhibition, select tickets, and pay securely online. You'll receive instant confirmation." },
  { q: "Can I cancel my booking?", a: "Yes, you can cancel up to 24 hours before the event for a full refund. Visit your dashboard to manage bookings." },
  { q: "How do I list my exhibition?", a: "Create an exhibitor account, add your exhibition details, set up tickets and pricing, and you're live!" },
  { q: "Is my payment secure?", a: "Absolutely. We use 256-bit SSL encryption and partner with trusted payment gateways like Razorpay." },
  { q: "How do I contact support?", a: "You can email us or fill out this contact form. We respond within 24 hours." },
];

const LIMITS = {
  name: { min: 2, max: 100 },
  email: { max: 254 },
  subject: { min: 3, max: 150 },
  message: { min: 10, max: 2000 },
};

// Loose, international-friendly: digits plus common separators (+, space,
// dash, parens), 7-15 digits total — rejects obvious garbage without
// rejecting legitimate non-Indian formats.
const PHONE_PATTERN = /^[+()\d][\d\s\-()]{6,19}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface FormData {
  name: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
  userType: "visitor" | "exhibitor";
}

type FieldErrors = Partial<Record<keyof Omit<FormData, "userType">, string>>;

const INITIAL_FORM: FormData = { name: "", email: "", phone: "", subject: "", message: "", userType: "visitor" };

function validate(data: FormData): FieldErrors {
  const errors: FieldErrors = {};

  const name = data.name.trim();
  if (!name) errors.name = "Please enter your name.";
  else if (name.length < LIMITS.name.min) errors.name = "Name is too short.";
  else if (name.length > LIMITS.name.max) errors.name = "Name is too long.";

  const email = data.email.trim();
  if (!email) errors.email = "Please enter your email address.";
  else if (email.length > LIMITS.email.max) errors.email = "Email is too long.";
  else if (!EMAIL_PATTERN.test(email)) errors.email = "Enter a valid email address.";

  const phone = data.phone.trim();
  if (phone && !PHONE_PATTERN.test(phone)) errors.phone = "Enter a valid phone number.";

  const subject = data.subject.trim();
  if (!subject) errors.subject = "Please add a subject.";
  else if (subject.length < LIMITS.subject.min) errors.subject = "Subject is too short.";
  else if (subject.length > LIMITS.subject.max) errors.subject = "Subject is too long.";

  const message = data.message.trim();
  if (!message) errors.message = "Please write a message.";
  else if (message.length < LIMITS.message.min) errors.message = `Message should be at least ${LIMITS.message.min} characters.`;
  else if (message.length > LIMITS.message.max) errors.message = "Message is too long.";

  return errors;
}

const SUBJECT_PLACEHOLDER: Record<FormData["userType"], string> = {
  visitor: "How can we help with your ticket or visit?",
  exhibitor: "How can we help with your exhibition or stall?",
};

const ContactUs = () => {
  const contact = useSiteContact();
  const contactInfo = buildContactInfo(contact);
  const [formData, setFormData] = useState<FormData>(INITIAL_FORM);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [honeypot, setHoneypot] = useState("");

  const setField = <K extends keyof FormData>(key: K, value: FormData[K]) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
    if (errors[key as keyof FieldErrors]) {
      setErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return; // guards against a double-click/rapid re-submit

    const fieldErrors = validate(formData);
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      // Success is only shown after the server has stored the message.
      const params = new URLSearchParams(window.location.search);
      await api.post("/api/public/contact-requests", {
        userType: formData.userType,
        name: formData.name.trim(),
        email: formData.email.trim(),
        phone: formData.phone.trim(),
        subject: formData.subject.trim(),
        message: formData.message.trim(),
        website: honeypot,
        utmSource: params.get("utm_source") ?? "",
        utmMedium: params.get("utm_medium") ?? "",
        utmCampaign: params.get("utm_campaign") ?? "",
        utmTerm: params.get("utm_term") ?? "",
        utmContent: params.get("utm_content") ?? "",
      });
      toast.success("Message sent! We'll get back to you within 24 hours.");
      setFormData(INITIAL_FORM);
      setErrors({});
      setJustSubmitted(true);
    } catch (err) {
      const message =
        err instanceof ApiError && err.status && err.status < 500
          ? err.message
          : `We couldn't send your message. Please try again, or email ${contact.supportEmail}.`;
      setSubmitError(message);
      toast.error("Your message was not sent.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <SeoHead title="Contact ExhibitTix | Support & Enquiries" description="Send the ExhibitTix team a message, or reach us by email or phone, for help with tickets, stall bookings and exhibitions." canonicalUrl="/contact" />
      <Header />
      <main>

      {/* Hero */}
      <section className="pt-12 pb-10 md:pt-16 md:pb-12 gradient-hero">
        <div className="container mx-auto text-center px-4">
          <Badge className="mb-3 bg-primary-foreground/20 text-primary-foreground border-0">
            Get in Touch
          </Badge>
          <h1 className="font-display text-3xl md:text-5xl font-bold text-primary-foreground mb-3">
            Contact Us
          </h1>
          <p className="text-primary-foreground text-base md:text-lg max-w-2xl mx-auto">
            Have questions? We're here to help. Send us a message and our team will get back to you as soon as possible.
          </p>
        </div>
      </section>

      {/* Contact Info Cards */}
      <section className="py-10 -mt-6">
        <div className="container mx-auto px-4">
          <div className={"grid grid-cols-1 sm:grid-cols-2 gap-4 " + (contactInfo.length >= 4 ? "lg:grid-cols-4" : contactInfo.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2")}>
            {contactInfo.map((info) => {
              const cardBody = (
                <CardContent className="p-5 text-center h-full flex flex-col items-center">
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-3 shrink-0 transition-colors group-hover:bg-primary/20">
                    <info.icon className="w-6 h-6 text-primary" aria-hidden="true" />
                  </div>
                  <h3 className="font-semibold mb-1">{info.title}</h3>
                  <p className="text-foreground font-medium">{info.detail}</p>
                  {info.subDetail && <p className="text-sm text-muted-foreground">{info.subDetail}</p>}
                </CardContent>
              );

              if (!info.href) {
                return (
                  <Card key={info.title} className="card-premium h-full transition-shadow hover:shadow-md motion-reduce:transition-none">
                    {cardBody}
                  </Card>
                );
              }

              return (
                <a
                  key={info.title}
                  href={info.href}
                  {...(info.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                  className="group block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  aria-label={`${info.title}: ${info.detail}`}
                >
                  <Card className="card-premium h-full cursor-pointer transition-all hover:shadow-md hover:border-primary/40 motion-reduce:transition-none">
                    {cardBody}
                  </Card>
                </a>
              );
            })}
          </div>
        </div>
      </section>

      {/* Contact Form + Quick Help */}
      <section className="pb-16 pt-4 bg-muted/30">
        <div className="container mx-auto px-4">
          <div className="grid lg:grid-cols-2 gap-10 lg:gap-12">
            <div>
              <h2 className="section-title text-left mb-3">Send Us a Message</h2>
              <p className="text-muted-foreground mb-6">
                Fill out the form below and our team will get back to you within 24 hours.
                For urgent queries, please call us directly.
              </p>

              <Card className="border-0 shadow-lg">
                {justSubmitted ? (
                  <CardContent className="p-6 py-12 text-center" role="status" aria-live="polite">
                    <div className="w-16 h-16 rounded-full bg-emerald flex items-center justify-center mx-auto mb-5 animate-scale-in">
                      <Check className="w-8 h-8 text-emerald-foreground" aria-hidden="true" />
                    </div>
                    <h3 className="font-display text-xl font-semibold mb-2">Message sent successfully</h3>
                    <p className="text-muted-foreground max-w-sm mx-auto mb-6">
                      Thanks for contacting ExhibitTix. Our team will get back to you within 24 hours.
                    </p>
                    <Button variant="outline" onClick={() => setJustSubmitted(false)}>
                      Send another message
                    </Button>
                  </CardContent>
                ) : (
                <CardContent className="p-6">
                  <form onSubmit={handleSubmit} noValidate className="space-y-5">
                    <div>
                      <Label className="text-sm font-medium">I am a</Label>
                      <RadioGroup
                        value={formData.userType}
                        onValueChange={(value) => setField("userType", value as FormData["userType"])}
                        className="grid grid-cols-2 gap-2 mt-2 max-w-xs"
                      >
                        <div className="relative">
                          <RadioGroupItem value="visitor" id="userType-visitor" aria-label="Visitor" className="peer sr-only" />
                          <Label
                            htmlFor="userType-visitor"
                            className="flex items-center justify-center gap-2 min-h-[44px] rounded-lg border border-input text-sm font-medium cursor-pointer transition-colors motion-reduce:transition-none hover:bg-muted peer-data-[state=checked]:bg-primary peer-data-[state=checked]:text-primary-foreground peer-data-[state=checked]:border-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2"
                          >
                            <Ticket className="w-4 h-4" aria-hidden="true" />
                            Visitor
                          </Label>
                        </div>
                        <div className="relative">
                          <RadioGroupItem value="exhibitor" id="userType-exhibitor" aria-label="Exhibitor" className="peer sr-only" />
                          <Label
                            htmlFor="userType-exhibitor"
                            className="flex items-center justify-center gap-2 min-h-[44px] rounded-lg border border-input text-sm font-medium cursor-pointer transition-colors motion-reduce:transition-none hover:bg-muted peer-data-[state=checked]:bg-primary peer-data-[state=checked]:text-primary-foreground peer-data-[state=checked]:border-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2"
                          >
                            <Building2 className="w-4 h-4" aria-hidden="true" />
                            Exhibitor
                          </Label>
                        </div>
                      </RadioGroup>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="name">Full Name</Label>
                        <Input
                          id="name"
                          placeholder="Your name"
                          value={formData.name}
                          onChange={(e) => setField("name", e.target.value)}
                          maxLength={LIMITS.name.max}
                          aria-invalid={!!errors.name}
                          aria-describedby={errors.name ? "name-error" : undefined}
                          className="mt-1.5"
                        />
                        {errors.name && <p id="name-error" role="alert" className="text-sm text-destructive mt-1">{errors.name}</p>}
                      </div>
                      <div>
                        <Label htmlFor="email">Email</Label>
                        <Input
                          id="email"
                          type="email"
                          placeholder="your@email.com"
                          value={formData.email}
                          onChange={(e) => setField("email", e.target.value)}
                          maxLength={LIMITS.email.max}
                          aria-invalid={!!errors.email}
                          aria-describedby={errors.email ? "email-error" : undefined}
                          className="mt-1.5"
                        />
                        {errors.email && <p id="email-error" role="alert" className="text-sm text-destructive mt-1">{errors.email}</p>}
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="phone">Phone (Optional)</Label>
                        <Input
                          id="phone"
                          type="tel"
                          placeholder="+91 98765 43210"
                          value={formData.phone}
                          onChange={(e) => setField("phone", e.target.value)}
                          maxLength={20}
                          aria-invalid={!!errors.phone}
                          aria-describedby={errors.phone ? "phone-error" : undefined}
                          className="mt-1.5"
                        />
                        {errors.phone && <p id="phone-error" role="alert" className="text-sm text-destructive mt-1">{errors.phone}</p>}
                      </div>
                      <div>
                        <Label htmlFor="subject">Subject</Label>
                        <Input
                          id="subject"
                          placeholder={SUBJECT_PLACEHOLDER[formData.userType]}
                          value={formData.subject}
                          onChange={(e) => setField("subject", e.target.value)}
                          maxLength={LIMITS.subject.max}
                          aria-invalid={!!errors.subject}
                          aria-describedby={errors.subject ? "subject-error" : undefined}
                          className="mt-1.5"
                        />
                        {errors.subject && <p id="subject-error" role="alert" className="text-sm text-destructive mt-1">{errors.subject}</p>}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <Label htmlFor="message">Message</Label>
                        <span
                          className={
                            "text-xs " +
                            (formData.message.length > LIMITS.message.max * 0.9 ? "text-warning-ink" : "text-muted-foreground")
                          }
                        >
                          {formData.message.length} / {LIMITS.message.max}
                        </span>
                      </div>
                      <Textarea
                        id="message"
                        placeholder="Tell us more about your query..."
                        value={formData.message}
                        onChange={(e) => setField("message", e.target.value)}
                        maxLength={LIMITS.message.max}
                        aria-invalid={!!errors.message}
                        aria-describedby={errors.message ? "message-error" : undefined}
                        className="mt-1.5 min-h-[120px]"
                      />
                      {errors.message && <p id="message-error" role="alert" className="text-sm text-destructive mt-1">{errors.message}</p>}
                    </div>

                    <div className="hidden" aria-hidden="true">
                      <Label htmlFor="contact-website">Website</Label>
                      <Input id="contact-website" tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
                    </div>

                    {submitError && (
                      <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{submitError}</span>
                      </div>
                    )}

                    <Button type="submit" size="lg" className="w-full gap-2" disabled={isSubmitting}>
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          Sending...
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4" aria-hidden="true" />
                          Send Message
                        </>
                      )}
                    </Button>
                  </form>
                </CardContent>
                )}
              </Card>
            </div>

            {/* FAQ Preview */}
            <div>
              <h2 className="section-title text-left mb-3">Quick Help</h2>
              <p className="text-muted-foreground mb-6">
                Find answers to common questions before reaching out.
              </p>

              <Accordion type="single" collapsible className="space-y-3">
                {FAQS.map((faq, index) => (
                  <AccordionItem
                    key={faq.q}
                    value={`faq-${index}`}
                    className="card-premium border rounded-xl px-4 transition-colors motion-reduce:transition-none data-[state=open]:border-primary/40"
                  >
                    <AccordionTrigger className="hover:no-underline text-left py-4 min-h-[44px]">
                      <span className="font-medium">{faq.q}</span>
                    </AccordionTrigger>
                    <AccordionContent className="text-sm text-muted-foreground">
                      {faq.a}
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>

              <div className="mt-6 p-6 rounded-xl bg-primary/10 border border-primary/20">
                <h3 className="font-semibold mb-2">Need Immediate Help?</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  {contact.supportHours ? `Our support team is available ${contact.supportHours}.` : "Send us a message and our support team will get back to you."}
                </p>
                <Button variant="outline" className="gap-2" asChild>
                  <a href={contact.supportPhone ? telHref(contact.supportPhone) : `mailto:${contact.supportEmail}`}>
                    {contact.supportPhone ? <Phone className="w-4 h-4" aria-hidden="true" /> : <Mail className="w-4 h-4" aria-hidden="true" />}
                    {contact.supportPhone ? `Call ${contact.supportPhone}` : `Email ${contact.supportEmail}`}
                  </a>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      </main>
      <Footer />
    </div>
  );
};

export default ContactUs;
