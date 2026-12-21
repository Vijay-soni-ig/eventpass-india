import { useState } from "react";
import { MarketingHero } from "@/components/layout/MarketingHero";
import { Link } from "react-router-dom";
import { 
  Search, Ticket, CreditCard, Calendar, Shield, Building2, 
  HelpCircle, ChevronRight, Phone, Mail, BookOpen
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { buildFaqJsonLd } from "@/lib/faqSchema";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { telHref, useSiteContact } from "@/hooks/useSiteContact";
import { HELP_ARTICLES, helpArticlePath } from "@/content/help";

// In-page anchors ("#faqs") need a plain <a>; everything else is a router link.
const CategoryLink = ({ to, children }: { to: string; children: React.ReactNode }) =>
  to.startsWith("#") ? <a href={to} className="block h-full">{children}</a> : <Link to={to} className="block h-full">{children}</Link>;

const HelpCenter = () => {
  const contact = useSiteContact();
  const [searchQuery, setSearchQuery] = useState("");

  const categories = [
    {
      icon: Ticket,
      title: "Booking tickets",
      description: "Learn how to book, manage, and cancel tickets",
      link: "/how-booking-works",
    },
    {
      icon: CreditCard,
      title: "Payments & refunds",
      description: "Payment methods, refund policies, and invoices",
      link: "/refund-policy",
    },
    {
      icon: Calendar,
      title: "Event information",
      description: "Event timings, venue details, and what to expect",
      link: "/events",
    },
    {
      icon: Shield,
      title: "Account & security",
      description: "Manage your account, password, and privacy",
      link: "/account/settings",
    },
    {
      icon: Building2,
      title: "For exhibitors",
      description: "Listing events, managing bookings, and analytics",
      link: "/how-exhibitions-work",
    },
    {
      icon: BookOpen,
      title: "Step-by-step help",
      description: "How to create, publish, reuse and cancel events, and book a stall",
      link: "#how-to",
    },
    {
      icon: HelpCircle,
      title: "General FAQs",
      description: "Common questions and troubleshooting",
      link: "#faqs",
    },
  ];

  const allFaqs = [
    {
      question: "How do I book tickets for an exhibition?",
      answer: "Booking tickets is simple: 1) Search for your exhibition 2) Select your ticket type and quantity 3) Choose your visit date 4) Enter your details 5) Pay securely. You'll receive instant confirmation with a QR code via email.",
    },
    {
      question: "Can I cancel or reschedule my booking?",
      answer: "Refunds follow the refund policy shown on the event page and at checkout, which each organizer sets. Open My Tickets to find your booking ID, then contact the organizer or our support team with it. If an event is postponed, your ticket stays valid for the new date. See the Refund Policy page for the full steps.",
    },
    {
      question: "What payment methods are accepted?",
      answer: "Payment is taken on the Razorpay checkout, which shows the methods available for your payment, such as UPI, cards and net banking. We do not see or store your card details. Your booking is confirmed only after the payment is verified on our server.",
    },
    {
      question: "How do I get my tickets after booking?",
      answer: "Immediately after payment, you'll receive an email with your e-tickets containing a QR code. You can also view and download tickets from your Dashboard. Simply show the QR code at the venue entrance for contactless entry.",
    },
    {
      question: "What if the exhibition is cancelled?",
      answer: "If an exhibition is cancelled by the organizer, refunds for all paid orders start automatically and you do not need to ask. Refunds go to the original payment method, and bank times vary: UPI is usually fastest, and cards can take up to 7 working days. Free tickets and tickets already checked in are not refunded. We tell you by email.",
    },
    {
      question: "How do I list my exhibition on ExhibitTix?",
      answer: "Create an exhibitor account, go to 'Create Exhibition', fill in your event details, upload images, set up ticket types and pricing, configure stall options if applicable, and publish once the checklist on your dashboard is complete. Your exhibition goes live as soon as you publish it.",
    },
    {
      question: "As an exhibitor, what do I need before I can book a stall?",
      answer: "You can apply to an exhibition as soon as your company profile is saved. Reserving a stall and paying need your business verification (KYC) to be approved first, so submit it early. After the organizer approves your application, open the exhibition, pick your stall and pay.",
    },
    {
      question: "Can an organizer approve exhibitors automatically?",
      answer: "Yes. In an exhibition's Applications tab, turn on \"Approve verified exhibitors automatically\". Exhibitors whose business verification is already approved can then pick a stall straight away. Everyone else still waits for your review. It is off by default.",
    },
    {
      question: "How do I reuse an event I ran before?",
      answer: "For an exhibition, open the ⋯ menu on the Exhibitions list and choose Duplicate. For any other event, use Copy on the Events list. You get a new draft with the same details and ticket types. Dates, ticket sales and attendees are not copied, so choose new dates before you publish.",
    },
  ];

  // The markup always lists every FAQ, not the search-filtered subset on screen.
  const faqJsonLd = buildFaqJsonLd(allFaqs);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const popularFaqs = normalizedQuery
    ? allFaqs.filter((faq) => (faq.question + " " + faq.answer).toLowerCase().includes(normalizedQuery))
    : allFaqs;

  const articleText = (a: (typeof HELP_ARTICLES)[number]) =>
    (a.title + " " + a.description + " " + a.blocks.map((b) => ("items" in b ? b.items.join(" ") : b.text)).join(" ")).toLowerCase();
  const matchingArticles = normalizedQuery
    ? HELP_ARTICLES.filter((a) => articleText(a).includes(normalizedQuery))
    : HELP_ARTICLES;

  return (
    <div className="min-h-screen bg-background">
      <SeoHead title="Help Centre | ExhibitTix" description="Answers to common questions about booking tickets, exhibiting and organizing events on ExhibitTix." canonicalUrl="/help" />
      {faqJsonLd && <StructuredData id="faq-page" data={faqJsonLd} />}
      <Header />
      <main>

      {/* Hero Section */}
      <MarketingHero eyebrow="Help center" title="How can we help?" description={"Find answers to common questions or get in touch with our support team."}>

          {/* Search Bar */}
          <div className="max-w-xl mx-auto">
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
              <Input
                type="text"
                aria-label="Search help articles"
                placeholder="Search for help..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-12 h-14 text-base bg-background rounded-xl"
              />
            </div>
          </div>
      </MarketingHero>

      {/* Help Categories */}
      <section className="section-padding">
        <div className="container mx-auto">
          <h2 className="section-title text-center mb-10">Browse by topic</h2>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {categories.map((category, index) => (
              <CategoryLink key={index} to={category.link}>
                <Card className="card-premium h-full group">
                  <CardContent className="p-6">
                    <div className="flex items-start gap-4">
                      <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0 group-hover:bg-primary/20 transition-colors">
                        <category.icon className="w-6 h-6 text-primary" />
                      </div>
                      <div className="flex-1">
                        <h3 className="font-semibold mb-1 group-hover:text-primary transition-colors">
                          {category.title}
                        </h3>
                        <p className="text-sm text-muted-foreground">{category.description}</p>
                      </div>
                      <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:text-primary group-hover:translate-x-1 transition-all" />
                    </div>
                  </CardContent>
                </Card>
              </CategoryLink>
            ))}
          </div>
        </div>
      </section>

      {/* How-to articles */}
      {matchingArticles.length > 0 && (
        <section id="how-to" className="section-padding bg-muted/30 scroll-mt-20" aria-labelledby="how-to-heading">
          <div className="container mx-auto">
            <h2 id="how-to-heading" className="section-title text-center mb-10">Step-by-step help</h2>
            <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {matchingArticles.map((article) => (
                <li key={article.slug}>
                  <Link to={helpArticlePath(article.slug)} className="block h-full">
                    <Card className="card-premium group h-full">
                      <CardContent className="p-6">
                        <p className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                          {article.audience === "organizers" ? "Organizers" : "Exhibitors"}
                        </p>
                        <h3 className="font-semibold group-hover:text-primary">{article.title}</h3>
                        <p className="mt-1 text-sm text-muted-foreground">{article.description}</p>
                      </CardContent>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Popular FAQs */}
      <section id="faqs" className="section-padding bg-muted/30 scroll-mt-20">
        <div className="container mx-auto">
          <div className="section-header">
            <h2 className="section-title">Frequently asked questions</h2>
            <p className="section-subtitle">Quick answers to common questions</p>
          </div>

          <div className="max-w-3xl mx-auto">
            {popularFaqs.length === 0 && matchingArticles.length === 0 && (
              <p className="text-center text-muted-foreground" role="status">
                No answers match "{searchQuery.trim()}". Try different words, or{" "}
                <Link to="/contact" className="text-primary hover:underline">contact our support team</Link>.
              </p>
            )}
            <Accordion type="single" collapsible className="space-y-4">
              {popularFaqs.map((faq, index) => (
                <AccordionItem 
                  key={index} 
                  value={`faq-${index}`}
                  className="bg-card rounded-xl border px-6 shadow-sm"
                >
                  <AccordionTrigger className="hover:no-underline text-left">
                    <span className="font-medium">{faq.question}</span>
                  </AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">
                    {faq.answer}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </div>
      </section>

      {/* Contact Support */}
      <section className="section-padding">
        <div className="container mx-auto">
          <div className="text-center mb-10">
            <h2 className="section-title">Still need help?</h2>
            <p className="section-subtitle">Our support team is here for you</p>
          </div>

          <div className={contact.supportPhone ? "grid md:grid-cols-2 gap-6 max-w-2xl mx-auto" : "grid gap-6 max-w-md mx-auto"}>
            <Card className="card-premium text-center">
              <CardContent className="p-6">
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mx-auto mb-4">
                  <Mail className="w-6 h-6 text-primary" />
                </div>
                <h3 className="font-semibold mb-2">Email support</h3>
                <p className="text-sm text-muted-foreground mb-1">We reply by email</p>
                <p className="text-sm font-medium mb-4 break-all">{contact.supportEmail}</p>
                <Button asChild variant="outline" className="w-full"><Link to="/contact">Send us a message</Link></Button>
              </CardContent>
            </Card>

            {contact.supportPhone && (
              <Card className="card-premium text-center">
                <CardContent className="p-6">
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mx-auto mb-4">
                    <Phone className="w-6 h-6 text-primary" />
                  </div>
                  <h3 className="font-semibold mb-2">Phone support</h3>
                  {contact.supportHours && <p className="text-sm text-muted-foreground mb-4">{contact.supportHours}</p>}
                  <Button asChild variant="outline" className="w-full"><a href={telHref(contact.supportPhone)}>{contact.supportPhone}</a></Button>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </section>

      </main>
      <Footer />
    </div>
  );
};

export default HelpCenter;
