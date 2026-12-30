import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { resolveHomeRoute } from '@/lib/permissions';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import { AuthPanel } from '@/components/auth/AuthPanel';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

const Auth = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Phase 23.4 — FollowButton and SaveButton (Phase 22.1/23.3) already
  // navigate here with `?redirect=/exhibition/:id` etc, but this page never
  // read that param at all — every sign-in/sign-up always landed on
  // resolveHomeRoute() regardless, silently discarding it. That's the exact
  // gap this phase's own auth-clarity requirement needs fixed: a visitor
  // sent here mid-booking must land back where they were, not on a generic
  // dashboard. Only a same-origin relative path is honored (must start with
  // exactly one "/", never "//" or "/\" — both are protocol-relative/host-
  // relative and would send the visitor off-site) to prevent an open
  // redirect via a manipulated query string.
  const postAuthRoute = (authUser: NonNullable<typeof user>) => {
    if (authUser.onboarding?.required && !authUser.onboarding.completed) {
      if (authUser.onboarding.role === "organizer") return "/onboarding";
      // An exhibitor who came from an exhibition goes back to it to apply; the setup steps wait on their dashboard.
      if (authUser.onboarding.role === "exhibitor") return redirectTarget ?? "/exhibitor-dashboard";
    }
    // Platform admins have a dedicated control plane. Do not let a stale or
    // organizer-scoped redirect target send the platform-admin account into
    // the organizer workspace after authentication.
    if (authUser.platformRole) {
      return redirectTarget?.startsWith("/platform") ? redirectTarget : "/platform";
    }
    return redirectTarget ?? resolveHomeRoute(authUser.roles);
  };

  const redirectTarget = (() => {
    const r = searchParams.get('redirect');
    if (!r || !r.startsWith('/') || r.startsWith('//') || r.startsWith('/\\')) return null;
    return r;
  })();

  useEffect(() => {
    if (user) {
      navigate(postAuthRoute(user));
    }
  }, [user, navigate, redirectTarget]);

  // Links from "List your exhibition", pricing and the exhibitor page open sign-up with the
  // right role already chosen (?tab=signup&as=organizer), so a new organizer is not dropped on
  // the login form with "Visitor" selected.
  const initialTab = searchParams.get('tab') === 'signup' ? 'signup' : 'login';
  const asParam = searchParams.get('as');
  const initialUserType = asParam === 'organizer' || asParam === 'exhibitor' ? asParam : 'visitor';

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Header />

      <main className="flex-1 flex items-center justify-center py-12 px-4">
        <Card className="w-full max-w-md rounded-2xl shadow-md animate-fade-up">
          <CardHeader className="text-center">
            <h1 className="text-2xl font-display font-bold leading-none tracking-tight text-foreground">Welcome to ExhibitTix</h1>
            <CardDescription className="text-muted-foreground">
              Buy tickets, book stalls and run your own events.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AuthPanel
              initialTab={initialTab}
              initialUserType={initialUserType}
              onAuthenticated={(authUser) => navigate(postAuthRoute(authUser))}
            />
          </CardContent>
        </Card>
      </main>

      <Footer />
    </div>
  );
};

export default Auth;
