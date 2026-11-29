import { useState } from "react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Mail, MailCheck } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError } from "@/lib/apiClient";

const schema = z.object({
  email: z.string().trim().email({ message: "Please enter a valid email address" }),
});
type FormData = z.infer<typeof schema>;

const ForgotPassword = () => {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<FormData>({ resolver: zodResolver(schema), defaultValues: { email: "" } });

  const onSubmit = async (data: FormData) => {
    setError(null);
    try {
      await api.post("/api/auth/forgot-password", { email: data.email });
      setSentTo(data.email);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't send the reset link. Please try again.");
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SeoHead title="Reset your password | ExhibitTix" description="Request a link to reset your ExhibitTix password." robots="noindex, nofollow" />
      <Header />
      <main className="flex-1 flex items-center justify-center py-12 px-4">
        <Card className="w-full max-w-md">
          {sentTo ? (
            <>
              <CardHeader className="text-center">
                <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
                  <MailCheck className="h-6 w-6 text-primary" aria-hidden="true" />
                </div>
                <CardTitle className="font-display text-2xl">Check your email</CardTitle>
                <CardDescription>
                  If an account exists for <span className="font-medium text-foreground">{sentTo}</span>, we've sent a link to reset your password. It expires in 1 hour.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-center" role="status">
                <p className="text-sm text-muted-foreground">Didn't get it? Check your spam folder, or wait a minute and try again.</p>
                <Button variant="outline" className="w-full" onClick={() => setSentTo(null)}>Try a different email</Button>
                <Button asChild variant="ghost" className="w-full"><Link to="/auth">Back to sign in</Link></Button>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader className="text-center">
                <CardTitle className="font-display text-2xl">Forgot your password?</CardTitle>
                <CardDescription>Enter your account email and we'll send you a link to reset it.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
                  <div className="space-y-2">
                    <Label htmlFor="forgot-email">Email</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input id="forgot-email" type="email" autoComplete="email" placeholder="you@example.com" className="pl-10" {...form.register("email")} />
                    </div>
                    {form.formState.errors.email && <p className="text-sm text-destructive">{form.formState.errors.email.message}</p>}
                  </div>
                  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                  <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
                    {form.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                    Send reset link
                  </Button>
                  <Button asChild variant="ghost" className="w-full"><Link to="/auth">Back to sign in</Link></Button>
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

export default ForgotPassword;
