import { lazy, Suspense, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import { LoadingState } from '@/components/ui/loading-state';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
// The login form pulls in the form and validation libraries; they load only when someone actually needs to log in.
const AuthPanel = lazy(() => import('@/components/auth/AuthPanel').then((m) => ({ default: m.AuthPanel })));

interface LoginRequiredProps {
  children: ReactNode;
  /** What the person is trying to do, finishing "Log in to ...": e.g. "buy tickets". */
  action: string;
}

/**
 * Booking needs an account. A signed-in visitor sees the page; anyone else gets a login popup
 * over an empty page, and the booking page appears in place the moment they sign in or sign up
 * (no redirect, so the chosen ticket, quantity and registration in the URL are kept).
 * Closing the popup takes them back to the event page.
 */
export function LoginRequired({ children, action }: LoginRequiredProps) {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main><LoadingState label="Checking your account..." centered /></main>
        <Footer />
      </div>
    );
  }

  if (user) return <>{children}</>;

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="min-h-[calc(100dvh-10rem)]"><h1 className="sr-only">Log in to {action}</h1></main>
      <Footer />
      <Dialog open onOpenChange={(open) => { if (!open) navigate(id ? `/event/${id}` : '/events'); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Log in to {action}</DialogTitle>
            <DialogDescription>
              You need an account to continue. Log in, or create one in a minute.
            </DialogDescription>
          </DialogHeader>
          <Suspense fallback={<LoadingState />}>
            <AuthPanel onAuthenticated={() => undefined} />
          </Suspense>
        </DialogContent>
      </Dialog>
    </div>
  );
}
