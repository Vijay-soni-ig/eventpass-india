import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError } from "@/lib/apiClient";
import { getStrongPasswordErrors } from "@/lib/passwordRules";

const schema = z
  .object({
    password: z.string().superRefine((password, ctx) => {
      for (const message of getStrongPasswordErrors(password)) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, { message: "Passwords don't match", path: ["confirmPassword"] });
type FormData = z.infer<typeof schema>;

const ResetPassword = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  /** The account was made for them when they bought at a counter; this is their first password. */
  const isNew = searchParams.get("new") === "1";
  const navigate = useNavigate();
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<FormData>({ resolver: zodResolver(schema), defaultValues: { password: "", confirmPassword: "" } });

  const onSubmit = async (data: FormData) => {
    setError(null);
    try {
      await api.post("/api/auth/reset-password", { token, password: data.password });
      toast.success(isNew ? "Password saved. Sign in to see your tickets." : "Password updated. Please sign in with your new password.");
      navigate("/auth", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't reset your password. Please try again.");
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SeoHead title="Choose a new password | ExhibitTix" description="Set a new password for your ExhibitTix account." robots="noindex, nofollow" />
      <Header />
      <main className="flex-1 flex items-center justify-center py-12 px-4">
        <Card className="w-full max-w-md">
          {!token ? (
            <>
              <CardHeader className="text-center">
                <CardTitle className="font-display text-2xl">Reset link not valid</CardTitle>
                <CardDescription>This link is missing its reset code. Please request a new one.</CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild className="w-full"><Link to="/forgot-password">Request a new link</Link></Button>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader className="text-center">
                <CardTitle className="font-display text-2xl">{isNew ? "Set a password" : "Choose a new password"}</CardTitle>
                <CardDescription>{isNew ? "Then sign in with this email address to see your tickets." : "You'll be signed out of all devices once it's changed."}</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
                  <div className="space-y-2">
                    <Label htmlFor="reset-password">{isNew ? "Password" : "New password"}</Label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input id="reset-password" type={show ? "text" : "password"} autoComplete="new-password" className="pl-10 pr-10" {...form.register("password")} />
                      <button
                        type="button"
                        onClick={() => setShow(!show)}
                        aria-label={show ? "Hide password" : "Show password"}
                        aria-pressed={show}
                        className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-foreground"
                      >
                        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {form.formState.errors.password && <p className="text-sm text-destructive">{form.formState.errors.password.message}</p>}
                    <p className="text-xs text-muted-foreground">At least 12 characters with upper and lower case letters, a number and a symbol.</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="reset-confirm">{isNew ? "Confirm password" : "Confirm new password"}</Label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input id="reset-confirm" type={show ? "text" : "password"} autoComplete="new-password" className="pl-10" {...form.register("confirmPassword")} />
                    </div>
                    {form.formState.errors.confirmPassword && <p className="text-sm text-destructive">{form.formState.errors.confirmPassword.message}</p>}
                  </div>
                  {error && (
                    <p role="alert" className="text-sm text-destructive">
                      {error} <Link to="/forgot-password" className="underline">Request a new link</Link>
                    </p>
                  )}
                  <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
                    {form.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                    {isNew ? "Save password" : "Reset password"}
                  </Button>
                  {isNew && (
                    <p className="text-center text-xs text-muted-foreground">
                      By saving you agree to our <Link to="/terms" className="underline">Terms</Link> and <Link to="/privacy" className="underline">Privacy Policy</Link>.
                    </p>
                  )}
                </form>
              </CardContent>
            </>
          )}
        </Card>
      </main>
      <Footer />
    </div>
  );
};

export default ResetPassword;
