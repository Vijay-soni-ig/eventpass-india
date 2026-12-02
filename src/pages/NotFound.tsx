import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { Compass } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SeoHead title="Page not found | ExhibitTix" description="The page you were looking for could not be found." robots="noindex,nofollow" />
      <Header />
      <main className="flex flex-1 items-center justify-center px-4 py-16">
        <div className="max-w-md text-center">
          <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Compass className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="font-display text-h1 text-foreground">404</h1>
          <p className="mt-2 text-subhead text-foreground">We couldn't find that page.</p>
          <p className="mt-2 text-sm text-muted-foreground">
            The link may be old or the page may have moved. Try browsing events instead.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild>
              <Link to="/events">Browse events</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/">Go to home</Link>
            </Button>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default NotFound;
