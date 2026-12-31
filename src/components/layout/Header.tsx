import { useState, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Search, Menu, X, User, ChevronDown, LogOut, MapPin, Building2, Bookmark, Sun, Moon } from "lucide-react";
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
import { Check } from "lucide-react";
import { useTheme } from "next-themes";
import { CategoryStrip } from "@/components/layout/CategoryStrip";

// UI-02A: this was a locally-defined array duplicating (and, for
// "Bangalore" vs the real seeded "Bengaluru", actually diverging from) the
// canonical list — now the shared `PRIMARY_CITIES` from lib/discovery.ts.
// Deliberately still static, not derived from a fetch: see that file's own
// comment for why the header (rendered on every public page, including ones
// with no other reason to fetch exhibition data) shouldn't trigger one just
// to populate this menu.
// v2: earlier versions saved the system setting automatically, which left many visitors stuck on dark.
const PUBLIC_THEME_KEY = "exhibittix-public-theme-v2";

const EVENT_PATH = /^\/(events?|exhibitions?)(\/|$)/;

const cities = PRIMARY_CITIES;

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

  const togglePublicTheme = () => setPublicTheme(current => current === "light" ? "dark" : "light");
  const { city: selectedCity, setCity: setSelectedCity } = useCity();
  const cityLabel = selectedCity ?? "All cities";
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

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    // UI-03A: write the trimmed term — see Index.tsx's own handleSearch for
    // why raw whitespace should never reach the URL.
    const trimmed = searchQuery.trim();
    if (trimmed) {
      const params = new URLSearchParams();
      params.set("search", trimmed);
      // Carries the header's own location context into the search, so a
      // search from any page never silently drops the city the visitor
      // already chose (see useCityContext.tsx).
      if (selectedCity) params.set("city", selectedCity);
      navigate(`/exhibitions?${params.toString()}`);
      setIsMenuOpen(false);
    }
  };

  const isActive = (href: string) => {
    return location.pathname === href;
  };

  return (
    <>
      {/* Utility Bar */}
      <div className="bg-foreground text-background/70 text-xs hidden md:block">
        <div className="container mx-auto flex items-center justify-between h-8 px-4">
          <div className="flex items-center gap-4">
            <Link to="/help" className="hover:text-background transition-colors">Help center</Link>
            <Link to="/about" className="hover:text-background transition-colors">About us</Link>
          </div>
          <div className="flex items-center gap-4">
            <Link to="/pricing" className="hover:text-background transition-colors">Pricing</Link>
            <Link to="/organizers" className="hover:text-background transition-colors flex items-center gap-1">
              <Building2 className="w-3 h-3" />
              For organizers
            </Link>
            <Link to={getListExhibitionHref(user)} className="hover:text-background transition-colors font-medium text-[hsl(212_98%_70%)] dark:text-background">
              List your event
            </Link>
          </div>
        </div>
      </div>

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
            {/* Logo + City */}
            <div className="flex items-center gap-3 shrink-0">
              <Link to="/" className="flex min-h-11 items-center gap-2">
                <img src="/brand/logo-horizontal.svg" alt="ExhibitTix" width={144} height={32} className="h-8 w-auto dark:hidden lg:h-9" />
                <img src="/brand/logo-horizontal-reversed.svg" alt="ExhibitTix" width={144} height={32} className="hidden h-8 w-auto dark:block lg:h-9" />
              </Link>

              {/* City Indicator — the single primary location control for
                  the whole app (see useCityContext.tsx); every other
                  city-related UI on the homepage reads this same value. */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    className="hidden sm:flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded-md hover:bg-muted"
                    aria-label={`Location: ${cityLabel}. Change location`}
                  >
                    <MapPin className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    <span className="font-medium text-foreground max-w-24 truncate">{cityLabel}</span>
                    <ChevronDown className="w-3 h-3" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-52 max-h-80 overflow-y-auto">
                  <DropdownMenuItem
                    onClick={() => chooseCity(null)}
                    className={cn("flex items-center justify-between", selectedCity === null && "bg-primary/10 text-primary")}
                  >
                    All cities
                    {selectedCity === null && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <p className="px-2 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    Popular
                  </p>
                  {cities.map((city) => (
                    <DropdownMenuItem
                      key={city}
                      onClick={() => chooseCity(city)}
                      className={cn("flex items-center justify-between", city === selectedCity && "bg-primary/10 text-primary")}
                    >
                      {city}
                      {city === selectedCity && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* Search Bar - Desktop (prominent) */}
            {/* Left out on the home page, whose own large search is the first thing under the header. */}
            <form onSubmit={handleSearch} className={cn("hidden flex-1 max-w-lg mx-4", location.pathname !== "/" && "md:block")}>
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  type="text"
                  placeholder="Search events, cities, venues"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search all events"
                  maxLength={200}
                  className="pl-10 h-10 bg-muted/50 border-border/50 focus:border-primary focus:bg-card text-sm w-full"
                />
              </div>
            </form>

            {/* Desktop Navigation */}
            <nav className={cn("hidden lg:flex items-center gap-1 shrink-0", location.pathname === "/" && "ml-auto")}>
              <Link
                to="/events"
                className={cn(
                  "px-3 py-2 rounded-lg text-sm font-medium transition-colors",
                  EVENT_PATH.test(location.pathname)
                    ? "text-primary bg-primary/5 dark:text-info-ink"
                    : "text-foreground/70 hover:text-foreground hover:bg-muted"
                )}
              >
                Events
              </Link>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="px-3 py-2 rounded-lg text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-muted transition-colors flex items-center gap-1">
                    Cities
                    <ChevronDown className="w-3 h-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-52">
                  {cities.map((city) => (
                    <DropdownMenuItem key={city} asChild>
                      <Link to={landingPath(citySlugFromName(city), null)}>Events in {city}</Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </nav>

            {/* Right Actions */}
            <div className="flex items-center gap-2 shrink-0">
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
              <form onSubmit={handleSearch} className="mb-4 md:hidden">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    type="text"
                    placeholder="Search events, cities"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search all events"
                    maxLength={200}
                    className="pl-10"
                  />
                </div>
              </form>

              {/* City selector mobile */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    className="flex sm:hidden items-center gap-1.5 text-sm text-foreground font-medium px-3 py-2.5 rounded-lg hover:bg-muted w-full mb-2"
                    aria-label={`Location: ${cityLabel}. Change location`}
                  >
                    <MapPin className="w-4 h-4 text-primary" aria-hidden="true" />
                    {cityLabel}
                    <ChevronDown className="w-3 h-3 ml-auto" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-52 max-h-80 overflow-y-auto">
                  <DropdownMenuItem
                    onClick={() => chooseCity(null)}
                    className={cn("flex items-center justify-between", selectedCity === null && "bg-primary/10 text-primary")}
                  >
                    All cities
                    {selectedCity === null && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {cities.map((city) => (
                    <DropdownMenuItem
                      key={city}
                      onClick={() => chooseCity(city)}
                      className={cn("flex items-center justify-between", city === selectedCity && "bg-primary/10 text-primary")}
                    >
                      {city}
                      {city === selectedCity && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              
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
                {/* UI-02A fix: this previously linked to `/exhibitions?view=cities`,
                    a query param ExhibitionListing.tsx never reads (its own
                    `view` state is an unrelated grid/list toggle) — a dead
                    link that never actually showed a "browse by city" UI.
                    Replaced with the same real per-city links the desktop
                    Cities dropdown already uses. */}
                <p className="pt-1 pb-1.5 px-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Browse by City
                </p>
                <div className="flex flex-wrap gap-2 px-3 pb-2">
                  {cities.map((city) => (
                    <Link
                      key={city}
                      to={landingPath(citySlugFromName(city), null)}
                      className="px-3 py-1.5 rounded-full border border-border text-sm hover:bg-muted hover:border-primary transition-colors"
                      onClick={() => setIsMenuOpen(false)}
                    >
                      {city}
                    </Link>
                  ))}
                </div>
                <Link to="/exhibitors" className="flex min-h-11 items-center py-2.5 px-3 rounded-lg hover:bg-muted text-foreground font-medium" onClick={() => setIsMenuOpen(false)}>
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
        <CategoryStrip />
      </header>
    </>
  );
};

export default Header;
