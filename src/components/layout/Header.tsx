import { useState, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Search, Menu, X, User, ChevronDown, LogOut, MapPin, Building2, Check, Sun, Moon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { inApp } from "@/lib/nativeApp";
import { useAuth } from "@/hooks/useAuth";
import { useCity } from "@/hooks/useCityContext";
import { ProfileMenu } from "@/components/layout/ProfileMenu";
import { getProfileMenu, getListExhibitionHref, getRoleLabel, userDisplayName } from "@/components/layout/profileMenuItems";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { PRIMARY_CITIES } from "@/lib/discovery";
import { citySlugFromName, landingPath } from "@/lib/landingPaths";
import { useTheme } from "next-themes";
import { CategoryStrip } from "@/components/layout/CategoryStrip";
import { showsCategoryStrip } from "@/lib/categoryStrip";
import { eventSearchPath } from "@/lib/eventSearch";

// UI-02A: this was a locally-defined array duplicating (and, for
// "Bangalore" vs the real seeded "Bengaluru", actually diverging from) the
// canonical list — now the shared `PRIMARY_CITIES` from lib/discovery.ts.
// Deliberately still static, not derived from a fetch: see that file's own
// comment for why the header (rendered on every public page, including ones
// with no other reason to fetch exhibition data) shouldn't trigger one just
// to populate this menu.
// v2: earlier versions saved the system setting automatically, which left many visitors stuck on dark.
const PUBLIC_THEME_KEY = "exhibittix-public-theme-v2";

const cities = PRIMARY_CITIES;

const SIDE_LINK = "flex min-h-9 items-center whitespace-nowrap rounded-md px-2.5 font-medium text-foreground/70 transition-colors hover:text-foreground";

/** The city the whole site is showing: "All cities" or one of the popular ones. */
function CityMenu({ city, onChoose, className }: { city: string | null; onChoose: (city: string | null) => void; className?: string }) {
  const label = city ?? "All cities";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn("items-center gap-1 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", className)}
          aria-label={`Location: ${label}. Change location`}
        >
          <MapPin className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="max-w-24 truncate font-medium text-foreground">{label}</span>
          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-52 overflow-y-auto">
        <DropdownMenuItem onClick={() => onChoose(null)} className={cn("flex items-center justify-between", city === null && "bg-primary/10 text-primary")}>
          All cities
          {city === null && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <p className="px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">Popular cities</p>
        {cities.map((name) => (
          <DropdownMenuItem key={name} onClick={() => onChoose(name)} className={cn("flex items-center justify-between", name === city && "bg-primary/10 text-primary")}>
            {name}
            {name === city && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The site's one event search: beside the logo on a wide screen, in its own row under it on a phone. */
function EventSearch({ value, onChange, onSubmit, className }: { value: string; onChange: (value: string) => void; onSubmit: (e: React.FormEvent) => void; className?: string }) {
  return (
    <form role="search" aria-label="Search events" onSubmit={onSubmit} className={cn("relative", className)}>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 hidden h-4 w-4 md:block -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input
        type="text"
        enterKeyHint="search"
        placeholder="Search events, venues or cities"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Search events"
        maxLength={200}
        className="h-11 w-full rounded-lg pl-3.5 pr-12 text-base placeholder:text-ellipsis md:pl-10 md:pr-24 md:text-sm"
      />
      <Button type="submit" size="sm" className="absolute right-1 top-1 h-9 w-9 p-0 md:w-auto md:px-4">
        <Search className="h-4 w-4 md:hidden" aria-hidden="true" />
        <span className="sr-only md:not-sr-only">Search</span>
        {/* Pages with their own Search button need this one to say what it searches. */}
        <span className="sr-only"> events</span>
      </Button>
    </form>
  );
}

const Header = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isScrolled, setIsScrolled] = useState(false);
  const { resolvedTheme } = useTheme();
  const [publicTheme, setPublicTheme] = useState<"light" | "dark">(() => {
    // The public site opens in light mode. Only a choice the visitor made themselves (the toggle) is remembered.
    try {
      return window.localStorage.getItem(PUBLIC_THEME_KEY) === "dark" ? "dark" : "light";
    } catch { return "light"; }
  });

  // Public-site theme is intentionally isolated from the shared dashboard theme.
  // On leaving the public shell, restore the platform theme managed by next-themes.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", publicTheme === "dark");
    root.style.colorScheme = publicTheme;
    try { window.localStorage.setItem(PUBLIC_THEME_KEY, publicTheme); } catch { /* storage may be unavailable */ }
    return () => {
      root.classList.toggle("dark", resolvedTheme === "dark");
      root.style.colorScheme = resolvedTheme === "dark" ? "dark" : "light";
    };
  }, [publicTheme, resolvedTheme]);

  const { city: selectedCity, setCity: setSelectedCity } = useCity();
  const { user, signOut, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // On a city landing page the header's city control moves to that city's page, so the page and the control never disagree.
  const chooseCity = (next: string | null) => {
    setSelectedCity(next);
    const [, first, second] = location.pathname.split("/");
    if (first === "events" && second === "in") navigate(next ? landingPath(citySlugFromName(next), null) : "/events");
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/');
  };

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 10);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // On the events list the box shows what is being searched for, so it can be changed or cleared there.
  const onEventList = /^\/(events|exhibitions)\/?$/.test(location.pathname);
  const searchedFor = onEventList ? new URLSearchParams(location.search).get("q") ?? new URLSearchParams(location.search).get("search") ?? "" : "";
  useEffect(() => setSearchQuery(searchedFor), [searchedFor]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    navigate(eventSearchPath(searchQuery, selectedCity, onEventList ? location.search : null));
    setIsMenuOpen(false);
  };

  // Not while someone signs in, pays or manages their account: there is nothing to browse there.
  const browsing = showsCategoryStrip(location.pathname);

  return (
    <>
      <header
        className={cn(
          "sticky short:relative top-0 z-50 transition-all duration-300",
          isScrolled
            ? "bg-card/95 backdrop-blur-md border-b border-border shadow-xs"
            : "bg-card border-b border-border/50"
        )}
      >
        <div className="container mx-auto px-4">
          <div className="flex items-center justify-between h-16 lg:h-[68px] gap-3">
            <Link to="/" className="flex min-h-11 shrink-0 items-center gap-2">
              <img src="/brand/logo-horizontal.svg" alt="ExhibitTix" width={144} height={32} className="h-8 w-auto dark:hidden lg:h-9" />
              <img src="/brand/logo-horizontal-reversed.svg" alt="ExhibitTix" width={144} height={32} className="hidden h-8 w-auto dark:block lg:h-9" />
            </Link>

            <EventSearch value={searchQuery} onChange={setSearchQuery} onSubmit={handleSearch} className="hidden max-w-2xl flex-1 md:block lg:ml-4" />

            {/* Right Actions */}
            <div className="flex items-center gap-2 shrink-0">
              {/* The single location control for the whole app (see useCityContext.tsx). */}
              <CityMenu city={selectedCity} onChoose={chooseCity} className="hidden min-h-11 md:flex" />
              {/* Login/Account */}
              {!loading && (
                user ? (
                  <>
                  <NotificationBell />
                  <ProfileMenu user={user} onSignOut={handleSignOut} />
                  </>
                ) : (
                  <Button asChild size="sm" className="gap-1.5 min-h-[40px] px-4">
                    <Link to="/auth" className="hidden sm:inline-flex">
                      <User className="w-4 h-4" />
                      Log in / Sign up
                    </Link>
                  </Button>
                )
              )}

              {/* Mobile Menu Toggle */}
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                aria-label={isMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={isMenuOpen}
              >
                {isMenuOpen ? <X className="w-5 h-5" aria-hidden="true" /> : <Menu className="w-5 h-5" aria-hidden="true" />}
              </Button>
            </div>
          </div>

          {/* Mobile Menu */}
          {isMenuOpen && (
            <div data-testid="mobile-menu-panel" className="lg:hidden pb-[calc(1.5rem+env(safe-area-inset-bottom))] animate-slide-down border-t border-border/50 pt-4 max-h-[calc(100dvh-4.5rem)] overflow-y-auto overscroll-contain">
              <div className="flex items-center justify-between px-3 py-2 mb-2 rounded-lg bg-muted/60">
                <span className="text-sm font-medium">Website appearance</span>
                <div className="flex items-center gap-1">
                  <Button type="button" size="sm" variant={publicTheme === "light" ? "default" : "outline"} onClick={() => setPublicTheme("light")} className="h-11 gap-1 md:h-8"><Sun className="w-3.5 h-3.5" />Light</Button>
                  <Button type="button" size="sm" variant={publicTheme === "dark" ? "default" : "outline"} onClick={() => setPublicTheme("dark")} className="h-11 gap-1 md:h-8"><Moon className="w-3.5 h-3.5" />Dark</Button>
                </div>
              </div>
              <nav className="flex flex-col gap-1">
                <Link to="/events" className="flex min-h-11 items-center py-2.5 px-3 rounded-lg hover:bg-muted text-foreground font-medium" onClick={() => setIsMenuOpen(false)}>
                  Events
                </Link>
                {!inApp && <Link to="/pricing" className="flex min-h-11 items-center py-2.5 px-3 rounded-lg hover:bg-muted text-foreground font-medium" onClick={() => setIsMenuOpen(false)}>
                  Pricing
                </Link>}
                <Link to="/organizers" className="flex min-h-11 items-center py-2.5 px-3 rounded-lg hover:bg-muted text-foreground font-medium" onClick={() => setIsMenuOpen(false)}>
                  For organizers
                </Link>
                
                <div className="border-t border-border my-3" />
                
                <Link
                  to={getListExhibitionHref(user)}
                  className="py-2.5 px-3 rounded-lg bg-primary/10 text-primary font-medium flex items-center gap-2"
                  onClick={() => setIsMenuOpen(false)}
                >
                  <Building2 className="w-4 h-4" />
                  List your event
                </Link>
                {user ? (
                  <>
                    <div className="px-3 py-2 flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-semibold" aria-hidden="true">
                        {userDisplayName(user).charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{userDisplayName(user)}</p>
                        <p className="text-xs text-muted-foreground truncate">{user.email}</p>
                        {getRoleLabel(user) && <p className="text-xs font-medium text-primary truncate">{getRoleLabel(user)}</p>}
                      </div>
                    </div>
                    {(({ account, host, footer }) => [...account, ...(host.length ? [null, ...host] : []), null, ...footer])(getProfileMenu(user)).map((item, i) =>
                      item ? (
                        <Link key={item.to} to={item.to} className="py-2.5 px-3 rounded-lg hover:bg-muted text-foreground font-medium flex items-center gap-2" onClick={() => setIsMenuOpen(false)}>
                          <item.icon className="w-4 h-4" aria-hidden="true" />
                          {item.label}
                        </Link>
                      ) : (
                        <div key={`sep-${i}`} className="border-t border-border my-2" />
                      )
                    )}
                    <button
                      onClick={() => { handleSignOut(); setIsMenuOpen(false); }}
                      className="py-2.5 px-3 rounded-lg hover:bg-muted text-destructive font-medium flex items-center gap-2 w-full text-left"
                    >
                      <LogOut className="w-4 h-4" />
                      Log out
                    </button>
                  </>
                ) : (
                  <Link to="/auth" className="py-2.5 px-3 rounded-lg bg-primary text-primary-foreground font-medium flex items-center justify-center gap-2 min-h-[48px]" onClick={() => setIsMenuOpen(false)}>
                    <User className="w-4 h-4" />
                    Log in / Sign up
                  </Link>
                )}
              </nav>
            </div>
          )}
        </div>
        {browsing && (
          <div className="hidden border-t border-border/50 bg-muted/40 md:block">
            <div className="container mx-auto flex items-center justify-between gap-6 px-4">
              <CategoryStrip />
              <ul className="hidden shrink-0 items-center gap-1 text-sm lg:flex">
                <li className="hidden xl:block"><Link to="/pricing" className={SIDE_LINK}>Pricing</Link></li>
                <li className="hidden xl:block"><Link to="/organizers" className={SIDE_LINK}>For organizers</Link></li>
                <li><Link to={getListExhibitionHref(user)} className={cn(SIDE_LINK, "text-primary hover:text-primary dark:text-info-ink")}>List your event</Link></li>
              </ul>
            </div>
          </div>
        )}
      </header>
      {/* On a phone the search and the categories scroll away with the page, so only the logo row stays on screen. */}
      {browsing && (
        <div className="border-b border-border/50 bg-card md:hidden">
          <div className="container mx-auto flex items-center gap-1 px-4 pt-3">
            <EventSearch value={searchQuery} onChange={setSearchQuery} onSubmit={handleSearch} className="min-w-0 flex-1" />
            <CityMenu city={selectedCity} onChoose={chooseCity} className="-mr-2 flex min-h-11 shrink-0" />
          </div>
          <div className="px-4">
            <CategoryStrip />
          </div>
        </div>
      )}
    </>
  );
};

export default Header;
