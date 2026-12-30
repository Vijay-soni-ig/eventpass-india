import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { useLocation, useSearchParams } from "react-router-dom";
import { Bell, Lock, LogOut, Monitor, Moon, Sun, UserRound } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/apiClient";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { NotificationChannelSettings } from "@/components/notifications/NotificationChannelSettings";
import { PushNotificationsPanel } from "@/components/notifications/PushNotificationsPanel";
import { PaymentAccountCard } from "@/components/organizer/PaymentAccountCard";
import { DirectPaymentCard } from "@/components/organizer/DirectPaymentCard";
import { ManagedPaymentsCard } from "@/components/organizer/ManagedPaymentsCard";

const errorMessage = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

type AuthSession = {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
};

const TABS = ["profile", "security", "payments"];

export default function OrganizerSettings() {
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  // Links from checklists point at the payment card itself, so that part opens for them.
  const asked = params.get("tab") ?? (hash === "#field-payment-account" ? "payments" : "profile");
  const tab = TABS.includes(asked) ? asked : "profile";
  const { user, updateProfile, changePassword } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();

  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [sessions, setSessions] = useState<AuthSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [revokingSession, setRevokingSession] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [showAllSessions, setShowAllSessions] = useState(false);

  useEffect(() => {
    let mounted = true;

    api.get<{ sessions: AuthSession[] }>("/api/auth/sessions")
      .then(({ sessions: nextSessions }) => {
        if (mounted) setSessions(nextSessions);
      })
      .catch(() => {
        if (mounted) toast.error("Could not load active sessions");
      })
      .finally(() => {
        if (mounted) setLoadingSessions(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const confirm = useConfirm();
  if (!user) return null;


  const formatSessionDate = (value: string) =>
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));

  const revokeSession = async (id: string) => {
    const ok = await confirm({
      title: "Sign out this session?",
      description: "That device is signed out straight away and has to sign in again.",
      confirmLabel: "Sign out session",
      destructive: true,
    });
    if (!ok) return;

    setRevokingSession(id);
    try {
      await api.delete(`/api/auth/sessions/${encodeURIComponent(id)}`);
      setSessions((current) => current.filter((session) => session.id !== id));
      toast.success("Session signed out");
    } catch (err) {
      toast.error(errorMessage(err, "Could not sign out session"));
    } finally {
      setRevokingSession(null);
    }
  };

  const revokeOthers = async () => {
    const ok = await confirm({
      title: "Sign out all other sessions?",
      description: "Every other device signed in to your account is signed out. This device stays signed in.",
      confirmLabel: "Sign out other sessions",
      destructive: true,
    });
    if (!ok) return;

    setRevokingOthers(true);
    try {
      await api.post<{ revokedCount: number }>("/api/auth/sessions/revoke-others");
      setSessions((current) => current.filter((session) => session.current));
      toast.success("Other active sessions have been signed out");
    } catch (err) {
      toast.error(errorMessage(err, "Could not sign out other sessions"));
    } finally {
      setRevokingOthers(false);
    }
  };

  const handleProfileSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!fullName.trim()) {
      toast.error("Name is required");
      return;
    }

    setSavingProfile(true);
    try {
      await updateProfile({ fullName: fullName.trim(), phone: phone.trim() });
      toast.success("Account profile updated");
    } catch (err) {
      toast.error(errorMessage(err, "Could not update profile"));
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match");
      return;
    }

    setSavingPassword(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password changed. Other active sessions have been signed out.");
    } catch (err) {
      toast.error(errorMessage(err, "Could not change password"));
    } finally {
      setSavingPassword(false);
    }
  };

  const otherSessionCount = sessions.filter((session) => !session.current).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Your account and how you get paid" />

      <Tabs value={tab} onValueChange={(value) => setParams(value === "profile" ? {} : { tab: value }, { replace: true })}>
        <TabsList aria-label="Settings">
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
          <TabsTrigger value="payments">Getting paid</TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="mt-5">
          <div className="grid items-start gap-6 xl:grid-cols-[2fr_3fr]">
          <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserRound className="h-5 w-5 text-primary" />
                Account profile
              </CardTitle>
              <CardDescription>Your own details. Your public page has its own screen, Public profile.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleProfileSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="organizer-settings-email">Email</Label>
                  <Input id="organizer-settings-email" value={user.email} disabled readOnly />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="organizer-settings-name">Full name</Label>
                  <Input
                    id="organizer-settings-name"
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    maxLength={200}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="organizer-settings-phone">Phone</Label>
                  <Input
                    id="organizer-settings-phone"
                    type="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    maxLength={32}
                    placeholder="+91 98765 43210"
                  />
                </div>
                <Button type="submit" disabled={savingProfile}>
                  {savingProfile ? "Saving..." : "Save changes"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {resolvedTheme === "dark" ? <Moon className="h-5 w-5 text-primary" /> : <Sun className="h-5 w-5 text-primary" />}
                Appearance
              </CardTitle>
              <CardDescription>
                Choose the display theme for this browser. Your preference is remembered automatically.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium">Dark mode</p>
                <p className="text-sm text-muted-foreground">
                  {resolvedTheme === "dark" ? "Dark theme is enabled." : "Use the light theme."}
                </p>
              </div>
              <Switch
                checked={resolvedTheme === "dark"}
                onCheckedChange={(enabled) => setTheme(enabled ? "dark" : "light")}
                aria-label="Toggle dark mode"
              />
            </CardContent>
          </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bell className="h-5 w-5 text-primary" />
                Alerts
              </CardTitle>
              <CardDescription>
                What we tell you about, and how. These are your own choices: each team member sets theirs.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <PushNotificationsPanel />
              <NotificationChannelSettings first="organizer" />
            </CardContent>
          </Card>
          </div>
        </TabsContent>

        <TabsContent value="security" className="mt-5">
          <div className="grid items-start gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lock className="h-5 w-5 text-primary" />
                Change password
              </CardTitle>
              <CardDescription>
                Use at least 12 characters with upper and lower case, a number, and a symbol.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="organizer-current-password">Current password</Label>
                  <Input
                    id="organizer-current-password"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="organizer-new-password">New password</Label>
                  <Input
                    id="organizer-new-password"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    minLength={12}
                    maxLength={128}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="organizer-confirm-password">Confirm new password</Label>
                  <Input
                    id="organizer-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    required
                  />
                </div>
                <Button type="submit" disabled={savingPassword}>
                  {savingPassword ? "Updating..." : "Update password"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Monitor className="h-5 w-5 text-primary" />
                Where you are signed in
              </CardTitle>
              <CardDescription>
                Sign out devices you no longer use.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  {loadingSessions
                    ? "Loading sessions..."
                    : `${sessions.length} active session${sessions.length === 1 ? "" : "s"}`}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={revokeOthers}
                  disabled={loadingSessions || revokingOthers || otherSessionCount === 0}
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  {revokingOthers ? "Signing out..." : "Sign out other sessions"}
                </Button>
              </div>

              {!loadingSessions && sessions.length === 0 && (
                <p className="rounded-md border p-4 text-sm text-muted-foreground">
                  No active sessions found.
                </p>
              )}

              {!loadingSessions && sessions.length > 0 && (
                <div className="space-y-2">
                  {(showAllSessions ? sessions : [...sessions].sort((a, b) => Number(b.current) - Number(a.current)).slice(0, 5)).map((session) => (
                    <div
                      key={session.id}
                      className="flex flex-col gap-3 rounded-md border p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="font-medium">
                          {session.current ? "Current session" : "Active session"}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          Last used {formatSessionDate(session.lastUsedAt)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Expires {formatSessionDate(session.expiresAt)}
                        </p>
                      </div>
                      {!session.current && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => revokeSession(session.id)}
                          disabled={revokingSession === session.id}
                        >
                          {revokingSession === session.id ? "Signing out..." : "Sign out"}
                        </Button>
                      )}
                    </div>
                  ))}
                  {sessions.length > 5 && (
                    <Button type="button" variant="ghost" size="sm" aria-expanded={showAllSessions} onClick={() => setShowAllSessions((all) => !all)}>
                      {showAllSessions ? "Show fewer" : `Show all ${sessions.length} sessions`}
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
          </div>
        </TabsContent>

        <TabsContent value="payments" className="mt-5 space-y-6">
          <ManagedPaymentsCard />
          <PaymentAccountCard />
          <DirectPaymentCard />
        </TabsContent>
      </Tabs>
    </div>
  );
}
