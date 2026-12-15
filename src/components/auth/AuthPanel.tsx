import { useState } from 'react';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth, type AppUser } from '@/hooks/useAuth';
import { ApiError } from '@/lib/apiClient';
import { GoogleSignInButton } from './GoogleSignInButton';
import { useGoogleClientId } from '@/hooks/useGoogleClientId';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { toast } from 'sonner';
import { Eye, EyeOff, Mail, Lock, User, Loader2, Building2, Phone } from 'lucide-react';
import { getStrongPasswordErrors } from '@/lib/passwordRules';

const loginSchema = z.object({
  email: z.string().trim().email({ message: 'Please enter a valid email address' }),
  password: z.string().min(1, { message: "Password is required" }).max(128, { message: "Password must be at most 128 characters" }),
});

const signupSchema = z.object({
  fullName: z.string().trim().min(2, { message: 'Name must be at least 2 characters' }).max(100),
  email: z.string().trim().email({ message: 'Please enter a valid email address' }),
  password: z.string().superRefine((password, ctx) => {
    for (const message of getStrongPasswordErrors(password)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }
  }),
  confirmPassword: z.string(),
  userType: z.enum(['visitor', 'exhibitor', 'organizer']),
  companyName: z.string().trim().max(160).optional(),
  phone: z.string().trim().max(32).regex(/^[0-9+()\-\s]*$/, { message: 'Phone number contains invalid characters' }).optional(),
  acceptedTerms: z.boolean().refine((v) => v === true, { message: 'You must accept the Terms of Service and Privacy Policy' }),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
}).superRefine((data, ctx) => {
  // Exhibitors register a business, so we need its name and a contact number.
  if (data.userType !== 'exhibitor') return;
  if (!data.companyName || data.companyName.trim().length < 2) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['companyName'], message: 'Enter your business name' });
  }
  if ((data.phone ?? '').replace(/\D/g, '').length < 10) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['phone'], message: 'Enter a valid phone number (at least 10 digits)' });
  }
});

type LoginFormData = z.infer<typeof loginSchema>;
type SignupFormData = z.infer<typeof signupSchema>;

const OrDivider = () => (
  <div className="flex items-center gap-3" role="separator" aria-label="or">
    <Separator className="flex-1" />
    <span className="text-xs uppercase text-muted-foreground">or</span>
    <Separator className="flex-1" />
  </div>
);

export interface AuthPanelProps {
  /** Which tab opens first. */
  initialTab?: 'login' | 'signup';
  /** The role pre-selected on the Sign Up tab. */
  initialUserType?: SignupFormData['userType'];
  /** Called once the person is signed in (or has just created an account). */
  onAuthenticated: (user: AppUser) => void;
}

/** The sign-in and sign-up forms (with Google), shared by the /auth page and the login popup. */
export function AuthPanel({ initialTab = 'login', initialUserType = 'visitor', onAuthenticated }: AuthPanelProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const { signIn, signUp, signInWithGoogle, completeTwoFactor } = useAuth();
  // Set after the password step when the account has an authenticator app; null otherwise.
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [secondCode, setSecondCode] = useState('');
  const { data: googleClientId } = useGoogleClientId();

  const loginForm = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const signupForm = useForm<SignupFormData>({
    resolver: zodResolver(signupSchema),
    defaultValues: { fullName: '', email: '', password: '', confirmPassword: '', userType: initialUserType, companyName: '', phone: '', acceptedTerms: false },
  });
  const signupUserType = signupForm.watch('userType');
  const acceptedTerms = signupForm.watch('acceptedTerms');
  const signupCompany = signupForm.watch('companyName');
  const signupPhone = signupForm.watch('phone');
  const [tab, setTab] = useState<string>(initialTab);

  // Google fills in the name and email, so sign-up with Google only needs what Google can't give:
  // the terms, and for an exhibitor the business name and a phone number.
  const googleSignupReady =
    acceptedTerms === true &&
    (signupUserType !== 'exhibitor' ||
      ((signupCompany ?? '').trim().length >= 2 && (signupPhone ?? '').replace(/\D/g, '').length >= 10));

  const handleLogin = async (data: LoginFormData) => {
    setIsLoading(true);
    const { error, user: loggedInUser, challengeToken: pending } = await signIn(data.email, data.password);
    setIsLoading(false);

    if (pending) {
      setChallengeToken(pending);
      return;
    }
    if (error) {
      toast.error(
        error.message === 'Invalid login credentials'
          ? 'Invalid email or password. Please try again.'
          : error.message
      );
    } else {
      toast.success('You have successfully logged in.');
      if (loggedInUser) onAuthenticated(loggedInUser);
    }
  };

  const handleSecondStep = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!challengeToken) return;
    setIsLoading(true);
    try {
      const { user: signedIn } = await completeTwoFactor(challengeToken, secondCode.trim());
      toast.success('You have successfully logged in.');
      onAuthenticated(signedIn);
    } catch (err) {
      if (err instanceof ApiError && err.body?.code === 'TWO_FACTOR_CHALLENGE_EXPIRED') {
        setChallengeToken(null);
        setSecondCode('');
      }
      toast.error(err instanceof Error ? err.message : 'That code did not work. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleLogin = async (credential: string) => {
    setIsLoading(true);
    try {
      const { user: googleUser } = await signInWithGoogle({ credential });
      toast.success('You have successfully logged in.');
      onAuthenticated(googleUser);
    } catch (err) {
      if (err instanceof ApiError && err.body?.code === 'GOOGLE_NO_ACCOUNT') {
        // No account for this Google account yet: send them to the form that collects what's needed.
        toast.error(err.message);
        setTab('signup');
      } else {
        toast.error(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignup = async (credential: string) => {
    const valid = await signupForm.trigger(['acceptedTerms', 'companyName', 'phone']);
    if (!valid) return;
    const data = signupForm.getValues();
    setIsLoading(true);
    try {
      const { user: googleUser, created } = await signInWithGoogle({
        credential,
        userType: data.userType,
        phone: data.phone?.trim() || undefined,
        companyName: data.userType === 'exhibitor' ? data.companyName?.trim() : undefined,
        acceptedTerms: data.acceptedTerms,
      });
      toast.success(created ? 'Welcome to ExhibitTix. You are now logged in.' : 'You have successfully logged in.');
      onAuthenticated(googleUser);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignup = async (data: SignupFormData) => {
    setIsLoading(true);
    const { error, user: signedUpUser } = await signUp(data.email, data.password, data.fullName, data.userType, {
      phone: data.phone?.trim() || undefined,
      companyName: data.userType === 'exhibitor' ? data.companyName?.trim() : undefined,
      acceptedTerms: data.acceptedTerms,
    });
    setIsLoading(false);

    if (error) {
      const errorMessage = error.message.includes('already registered')
        ? 'This email is already registered. Please login instead.'
        : error.message;
      toast.error(errorMessage);
    } else {
      toast.success('Welcome to ExhibitTix. You are now logged in.');
      if (signedUpUser) onAuthenticated(signedUpUser);
    }
  };

  if (challengeToken) {
    return (
      <form onSubmit={handleSecondStep} className="space-y-4" aria-label="Second step">
        <div className="space-y-1">
          <h2 className="font-display text-lg">Enter your code</h2>
          <p className="text-sm text-muted-foreground">Open your authenticator app and type the 6-digit code. Lost your phone? Use one of your recovery codes instead.</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="second-step-code">Authenticator or recovery code</Label>
          <Input id="second-step-code" autoComplete="one-time-code" autoFocus value={secondCode} onChange={(e) => setSecondCode(e.target.value)} maxLength={20} />
        </div>
        <Button type="submit" className="w-full" disabled={isLoading || secondCode.trim().length < 6}>
          {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Verify and sign in
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={() => { setChallengeToken(null); setSecondCode(''); }}>
          Back to password
        </Button>
      </form>
    );
  }

  return (
    <Tabs value={tab} onValueChange={setTab} className="w-full">
              <TabsList className="grid w-full grid-cols-2 mb-6">
                <TabsTrigger value="login">Login</TabsTrigger>
                <TabsTrigger value="signup">Sign Up</TabsTrigger>
              </TabsList>

              <TabsContent value="login">
                <form onSubmit={loginForm.handleSubmit(handleLogin)} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="login-email">Email</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="login-email"
                        aria-invalid={!!loginForm.formState.errors.email}
                        aria-describedby={loginForm.formState.errors.email ? 'login-email-error' : undefined}
                        type="email"
                        placeholder="you@example.com"
                        className="pl-10"
                        {...loginForm.register('email')}
                      />
                    </div>
                    {loginForm.formState.errors.email && (
                      <p id="login-email-error" role="alert" className="text-sm text-destructive">{loginForm.formState.errors.email.message}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="login-password">Password</Label>
                      <Link to="/forgot-password" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">
                        Forgot password?
                      </Link>
                    </div>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="login-password"
                        aria-invalid={!!loginForm.formState.errors.password}
                        aria-describedby={loginForm.formState.errors.password ? 'login-password-error' : undefined}
                        type={showPassword ? 'text' : 'password'}
                        placeholder="••••••••"
                        className="pl-10 pr-10"
                        {...loginForm.register('password')}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                        className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {loginForm.formState.errors.password && (
                      <p id="login-password-error" role="alert" className="text-sm text-destructive">{loginForm.formState.errors.password.message}</p>
                    )}
                  </div>

                  <Button type="submit" className="w-full" disabled={isLoading}>
                    {isLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    Sign In
                  </Button>
                </form>
                {googleClientId && (
                  <div className="mt-6 space-y-4">
                    <OrDivider />
                    <GoogleSignInButton text="signin_with" onCredential={handleGoogleLogin} />
                  </div>
                )}
              </TabsContent>

              <TabsContent value="signup">
                <form onSubmit={signupForm.handleSubmit(handleSignup)} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="signup-name">Full Name</Label>
                    <div className="relative">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="signup-name"
                        aria-invalid={!!signupForm.formState.errors.fullName}
                        aria-describedby={signupForm.formState.errors.fullName ? 'signup-name-error' : undefined}
                        type="text"
                        placeholder="John Doe"
                        className="pl-10"
                        {...signupForm.register('fullName')}
                      />
                    </div>
                    {signupForm.formState.errors.fullName && (
                      <p id="signup-name-error" role="alert" className="text-sm text-destructive">{signupForm.formState.errors.fullName.message}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="signup-email">Email</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="signup-email"
                        aria-invalid={!!signupForm.formState.errors.email}
                        aria-describedby={signupForm.formState.errors.email ? 'signup-email-error' : undefined}
                        type="email"
                        placeholder="you@example.com"
                        className="pl-10"
                        {...signupForm.register('email')}
                      />
                    </div>
                    {signupForm.formState.errors.email && (
                      <p id="signup-email-error" role="alert" className="text-sm text-destructive">{signupForm.formState.errors.email.message}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="signup-password">Password</Label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="signup-password"
                        aria-invalid={!!signupForm.formState.errors.password}
                        aria-describedby={signupForm.formState.errors.password ? 'signup-password-error' : undefined}
                        type={showPassword ? 'text' : 'password'}
                        placeholder="12+ chars, upper/lower/number/symbol"
                        className="pl-10 pr-10"
                        {...signupForm.register('password')}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                        className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground">Use 12–128 characters with uppercase, lowercase, number, and special character.</p>
                    {signupForm.formState.errors.password && (
                      <p id="signup-password-error" role="alert" className="text-sm text-destructive">{signupForm.formState.errors.password.message}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="signup-confirm-password">Confirm Password</Label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="signup-confirm-password"
                        aria-invalid={!!signupForm.formState.errors.confirmPassword}
                        aria-describedby={signupForm.formState.errors.confirmPassword ? 'signup-confirm-password-error' : undefined}
                        type={showConfirmPassword ? 'text' : 'password'}
                        placeholder="••••••••"
                        className="pl-10 pr-10"
                        {...signupForm.register('confirmPassword')}
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showConfirmPassword}
                        className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-foreground"
                      >
                        {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {signupForm.formState.errors.confirmPassword && (
                      <p id="signup-confirm-password-error" role="alert" className="text-sm text-destructive">{signupForm.formState.errors.confirmPassword.message}</p>
                    )}
                  </div>

                  {signupUserType === 'exhibitor' && (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="signup-company">Business Name</Label>
                        <div className="relative">
                          <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="signup-company"
                            aria-invalid={!!signupForm.formState.errors.companyName}
                            aria-describedby={signupForm.formState.errors.companyName ? 'signup-company-error' : undefined}
                            type="text"
                            autoComplete="organization"
                            placeholder="ABC Enterprises Pvt. Ltd."
                            className="pl-10"
                            {...signupForm.register('companyName')}
                          />
                        </div>
                        {signupForm.formState.errors.companyName && (
                          <p id="signup-company-error" role="alert" className="text-sm text-destructive">{signupForm.formState.errors.companyName.message}</p>
                        )}
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="signup-phone">Phone</Label>
                        <div className="relative">
                          <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="signup-phone"
                            aria-invalid={!!signupForm.formState.errors.phone}
                            aria-describedby={signupForm.formState.errors.phone ? 'signup-phone-error' : undefined}
                            type="tel"
                            autoComplete="tel"
                            placeholder="+91 98765 43210"
                            className="pl-10"
                            {...signupForm.register('phone')}
                          />
                        </div>
                        {signupForm.formState.errors.phone && (
                          <p id="signup-phone-error" role="alert" className="text-sm text-destructive">{signupForm.formState.errors.phone.message}</p>
                        )}
                      </div>
                    </>
                  )}

                  <div className="space-y-3">
                    <Label>I am a</Label>
                    <RadioGroup
                      value={signupUserType}
                      onValueChange={(value) => signupForm.setValue('userType', value as SignupFormData['userType'])}
                      className="flex gap-4"
                    >
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="visitor" id="visitor" />
                        <Label htmlFor="visitor" className="cursor-pointer">Visitor</Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="exhibitor" id="exhibitor" />
                        <Label htmlFor="exhibitor" className="cursor-pointer">Exhibitor</Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="organizer" id="organizer" />
                        <Label htmlFor="organizer" className="cursor-pointer">Organizer</Label>
                      </div>
                    </RadioGroup>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-start gap-3">
                      <Checkbox
                        id="signup-terms"
                        aria-invalid={!!signupForm.formState.errors.acceptedTerms}
                        aria-describedby={signupForm.formState.errors.acceptedTerms ? 'signup-terms-error' : undefined}
                        checked={acceptedTerms}
                        onCheckedChange={(checked) => signupForm.setValue('acceptedTerms', checked === true, { shouldValidate: true })}
                        className="mt-0.5"
                      />
                      <Label htmlFor="signup-terms" className="text-sm font-normal leading-snug text-muted-foreground cursor-pointer">
                        I agree to the{' '}
                        <Link to="/terms" className="text-primary hover:underline">Terms of Service</Link> and{' '}
                        <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>.
                      </Label>
                    </div>
                    {signupForm.formState.errors.acceptedTerms && (
                      <p id="signup-terms-error" role="alert" className="text-sm text-destructive">{signupForm.formState.errors.acceptedTerms.message}</p>
                    )}
                  </div>

                  <Button type="submit" className="w-full" disabled={isLoading}>
                    {isLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    Create Account
                  </Button>
                </form>
                {googleClientId && (
                  <div className="mt-6 space-y-4">
                    <OrDivider />
                    {/* inert while the terms (and an exhibitor's business details) are missing: Google's button is an iframe, so it can't be disabled from here. */}
                    <div
                      className={googleSignupReady ? undefined : 'pointer-events-none opacity-50'}
                      {...(googleSignupReady ? {} : ({ inert: '' } as Record<string, string>))}
                    >
                      <GoogleSignInButton text="signup_with" onCredential={handleGoogleSignup} />
                    </div>
                    {!googleSignupReady && (
                      <p className="text-center text-xs text-muted-foreground">
                        {signupUserType === 'exhibitor'
                          ? 'To sign up with Google, enter your business name and phone, and accept the terms above.'
                          : 'To sign up with Google, accept the terms above.'}
                      </p>
                    )}
                  </div>
                )}
              </TabsContent>
            </Tabs>
  );
}
