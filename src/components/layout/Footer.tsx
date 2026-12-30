import { Link } from "react-router-dom";
import { openCookieSettings } from "@/lib/analyticsConsent";
import { Mail, Phone, MapPin, Building2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { inApp } from "@/lib/nativeApp";
import { getListExhibitionHref } from "@/components/layout/profileMenuItems";
import { telHref, useSiteContact } from "@/hooks/useSiteContact";
import { CurrencyPicker } from "@/components/ui/currency-picker";
import { publishedGuides } from "@/lib/guides";
import { STATUS_PAGE_URL } from "@/lib/statusPage";

/** In the app the tabs and the menu lead everywhere; only the pages a store and the law ask for are listed. */
function AppFooter({ className }: { className?: string }) {
  const links = [["/help", "Help"], ["/contact", "Contact"], ["/terms", "Terms"], ["/privacy", "Privacy"], ["/refund-policy", "Refunds"], ["/grievance", "Grievance"]];
  return (
    <footer className={cn("border-t border-border px-4 py-4 print:hidden", className)}>
      <ul className="flex flex-wrap justify-center gap-x-5 text-sm">
        {links.map(([to, label]) => <li key={to}><Link to={to} className="inline-flex min-h-11 items-center text-muted-foreground">{label}</Link></li>)}
      </ul>
    </footer>
  );
}

/** `className` is for a page with a bar fixed to the bottom of the phone screen: the footer makes room for it, so its last links stay reachable. */
const Footer = ({ className }: { className?: string }) => {
  const { user } = useAuth();
  const listExhibitionHref = getListExhibitionHref(user);
  const contact = useSiteContact();
  if (inApp) return <AppFooter className={className} />;
  return (
    <footer className={cn("bg-brand-navy text-white", className)}>
      <div className="container mx-auto px-4 py-10 md:py-16">
        <div className="grid grid-cols-2 gap-x-6 gap-y-8 md:gap-12 lg:grid-cols-6">
          {/* Brand */}
          <div className="col-span-2">
            <Link to="/" className="flex items-center gap-2.5 mb-3 md:mb-5">
              <img src="/brand/logo-horizontal-reversed.svg" alt="ExhibitTix" width={180} height={40} className="h-10 w-auto" />
            </Link>
            <p className="text-white/60 mb-4 max-w-sm md:mb-6">
              Find events, book stalls and buy tickets across India. One place for visitors, exhibitors and organizers.
            </p>
            <CurrencyPicker className="max-w-xs text-white/60" triggerClassName="h-10 border-white/20 bg-transparent text-white" />
            {/* Social links are intentionally omitted until real official profiles exist. */}
          </div>

          {/* Quick Links */}
          <div>
            <h3 className="font-display font-semibold mb-1 md:mb-4">For visitors</h3>
            <ul className="space-y-0 md:space-y-3">
              <li><Link to="/events" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Browse events</Link></li>
              <li><Link to="/expo-calendar" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Expo calendar</Link></li>
              <li><Link to="/find-organizers" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Find organizers</Link></li>
              <li><Link to="/how-booking-works" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">How booking works</Link></li>
              <li><Link to="/dashboard" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">My tickets</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="font-display font-semibold mb-1 md:mb-4">For organizers</h3>
            <ul className="space-y-0 md:space-y-3">
              <li><Link to="/organizers" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">What you get</Link></li>
              <li><Link to="/pricing" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Pricing</Link></li>
              <li><Link to="/exhibitors" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Why list with us</Link></li>
              <li><Link to="/how-exhibitions-work" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">How to list an event</Link></li>
              {/* Hidden until the first guide is published, so the link never leads to an empty page. */}
              {publishedGuides().length > 0 && (
                <li><Link to="/guides" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Organizer guides</Link></li>
              )}
              <li><Link to="/integrations" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Integrations</Link></li>
              <li><Link to={listExhibitionHref} className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">List your event</Link></li>
            </ul>
          </div>

          <div>
            <h3 className="font-display font-semibold mb-1 md:mb-4">For exhibitors</h3>
            <ul className="space-y-0 md:space-y-3">
              <li><Link to="/events" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Find events to join</Link></li>
              <li><Link to="/exhibitor-directory" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Exhibitor directory</Link></li>
              {/* Only for accounts that can open it; ExhibitorRoute denies everyone else. */}
              {(user?.userType === "exhibitor" || (user?.roles?.exhibitor.length ?? 0) > 0) && (
                <li><Link to="/exhibitor-dashboard" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Exhibitor dashboard</Link></li>
              )}
            </ul>
          </div>

          {/* Support */}
          <div>
            <h3 className="font-display font-semibold mb-1 md:mb-4">Support</h3>
            <ul className="space-y-0 md:space-y-3">
              <li><Link to="/help" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Help center</Link></li>
              <li><Link to="/contact" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Contact us</Link></li>
              <li><Link to="/about" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">About us</Link></li>
              <li><Link to="/changelog" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">What's new</Link></li>
              {STATUS_PAGE_URL && (
                <li><a href={STATUS_PAGE_URL} target="_blank" rel="noreferrer" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Service status<span className="sr-only"> (opens in a new tab)</span></a></li>
              )}
              <li><Link to="/grievance" className="inline-block py-2.5 text-white/60 hover:text-white transition-colors duration-fast ease-standard text-sm md:py-0">Grievance redressal</Link></li>
            </ul>
          </div>
        </div>

        {/* Contact Info */}
        <div className="border-t border-white/10 mt-6 pt-4 md:mt-12 md:pt-8">
          <div className="flex flex-col lg:flex-row justify-between gap-6">
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm md:gap-6">
              <a href={`mailto:${contact.supportEmail}`} className="flex min-h-11 items-center gap-2 text-white/60 hover:text-white transition-colors md:min-h-0">
                <Mail className="w-4 h-4 text-primary" />
                {contact.supportEmail}
              </a>
              {contact.supportPhone && (
                <a href={telHref(contact.supportPhone)} className="flex min-h-11 items-center gap-2 text-white/60 hover:text-white transition-colors md:min-h-0">
                  <Phone className="w-4 h-4 text-primary" />
                  {contact.supportPhone}
                </a>
              )}
              <span className="flex items-center gap-2 text-white/60">
                <MapPin className="w-4 h-4 text-primary" />
                Ahmedabad, Gujarat, India
              </span>
            </div>
            
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="border-t border-white/10 mt-4 pt-4 flex flex-col-reverse md:mt-8 md:pt-8 md:flex-row justify-between items-center gap-4">
          <div className="text-center text-sm text-white/65 md:text-left">
            <p>© 2026 ExhibitTix. All rights reserved.</p>
            <p className="mt-1 text-xs text-white/55">
              Place names from the{" "}
              <a href="https://github.com/dr5hn/countries-states-cities-database" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-white">
                countries, states and cities database<span className="sr-only"> (opens in a new tab)</span>
              </a>{" "}
              (ODbL).
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-4 text-sm md:gap-x-6">
            <Link to="/terms" className="inline-flex min-h-11 items-center text-white/60 hover:text-white transition-colors md:min-h-0">Terms of service</Link>
            <Link to="/privacy" className="inline-flex min-h-11 items-center text-white/60 hover:text-white transition-colors md:min-h-0">Privacy policy</Link>
            <Link to="/refund-policy" className="inline-flex min-h-11 items-center text-white/60 hover:text-white transition-colors md:min-h-0">Refund policy</Link>
            <button type="button" onClick={openCookieSettings} className="inline-flex min-h-11 items-center text-white/60 hover:text-white transition-colors md:min-h-0">Cookie settings</button>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
