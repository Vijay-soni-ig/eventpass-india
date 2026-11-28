import { Link } from "react-router-dom";
import { Ticket, Mail, Phone, MapPin, Building2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getListExhibitionHref } from "@/components/layout/profileMenuItems";

const Footer = () => {
  const { user } = useAuth();
  const listExhibitionHref = getListExhibitionHref(user);
  return (
    <footer className="bg-foreground text-background">
      <div className="container mx-auto py-16 px-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-12">
          {/* Brand */}
          <div className="lg:col-span-2">
            <Link to="/" className="flex items-center gap-2.5 mb-5">
              <div className="w-10 h-10 rounded-xl gradient-hero flex items-center justify-center">
                <Ticket className="w-5 h-5 text-primary-foreground" />
              </div>
              <span className="font-display text-2xl font-bold text-background">
                Exhibit<span className="text-primary">Tix</span>
              </span>
            </Link>
            <p className="text-background/60 mb-6 max-w-sm">
              India's premier platform for discovering, booking, and organizing exhibitions, trade fairs, and cultural events.
            </p>
            {/* Social links are intentionally omitted until real official profiles exist. */}
          </div>

          {/* Quick Links */}
          <div>
            <h4 className="font-display font-semibold mb-4">For Visitors</h4>
            <ul className="space-y-0 md:space-y-3">
              <li><Link to="/exhibitions" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Browse Exhibitions</Link></li>
              <li><Link to="/how-booking-works" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">How Booking Works</Link></li>
              <li><Link to="/dashboard" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">My Tickets</Link></li>
              <li><Link to="/refund-policy" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Refund Policy</Link></li>
            </ul>
          </div>

          {/* For Exhibitors */}
          <div>
            <h4 className="font-display font-semibold mb-4">For Exhibitors</h4>
            <ul className="space-y-0 md:space-y-3">
              <li><Link to="/exhibitors" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Why List With Us</Link></li>
              <li><Link to="/how-exhibitions-work" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">How It Works</Link></li>
              <li><Link to={listExhibitionHref} className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Create Exhibition</Link></li>
              {/* Only for accounts that can open it; ExhibitorRoute denies everyone else. */}
              {(user?.userType === "exhibitor" || (user?.roles?.exhibitor.length ?? 0) > 0) && (
                <li><Link to="/exhibitor-dashboard" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Exhibitor Dashboard</Link></li>
              )}
            </ul>
          </div>

          {/* Support */}
          <div>
            <h4 className="font-display font-semibold mb-4">Support</h4>
            <ul className="space-y-0 md:space-y-3">
              <li><Link to="/help" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Help Center</Link></li>
              <li><Link to="/contact" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Contact Us</Link></li>
              <li><Link to="/about" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">About Us</Link></li>
              <li><Link to="/terms" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Terms of Service</Link></li>
              <li><Link to="/privacy" className="inline-block py-3 text-background/60 hover:text-background transition-colors text-sm md:py-0">Privacy Policy</Link></li>
            </ul>
          </div>
        </div>

        {/* Contact Info */}
        <div className="border-t border-background/10 mt-12 pt-8">
          <div className="flex flex-col lg:flex-row justify-between gap-6">
            <div className="flex flex-wrap gap-6 text-sm">
              <a href="mailto:support@exhibittix.com" className="flex min-h-11 items-center gap-2 text-background/60 hover:text-background transition-colors md:min-h-0">
                <Mail className="w-4 h-4 text-primary" />
                support@exhibittix.com
              </a>
              <a href="tel:+918001234567" className="flex min-h-11 items-center gap-2 text-background/60 hover:text-background transition-colors md:min-h-0">
                <Phone className="w-4 h-4 text-primary" />
                +91 800-123-4567
              </a>
              <span className="flex items-center gap-2 text-background/60">
                <MapPin className="w-4 h-4 text-primary" />
                Ahmedabad, Gujarat, India
              </span>
            </div>
            
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="border-t border-background/10 mt-8 pt-8 flex flex-col md:flex-row justify-between items-center gap-4">
          <p className="text-background/40 text-sm">
            © 2025 ExhibitTix. All rights reserved.
          </p>
          <div className="flex items-center gap-4 text-sm md:gap-6">
            <Link to="/terms" className="inline-flex min-h-11 items-center text-background/60 hover:text-background transition-colors md:min-h-0">Terms</Link>
            <Link to="/privacy" className="inline-flex min-h-11 items-center text-background/60 hover:text-background transition-colors md:min-h-0">Privacy</Link>
            <Link to="/refund-policy" className="inline-flex min-h-11 items-center text-background/60 hover:text-background transition-colors md:min-h-0">Refunds</Link>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
