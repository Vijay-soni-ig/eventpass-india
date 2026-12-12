import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { api, ApiError, getToken, setToken, setActiveExhibitorBusinessId } from '@/lib/apiClient';
import type { RoleContext } from '@/lib/permissions';

export interface OnboardingStep {
  key: string;
  title: string;
  description: string;
  href: string;
  required: boolean;
  completed: boolean;
}

export interface OnboardingSummary {
  required: boolean;
  role: 'organizer' | 'exhibitor' | null;
  completed: boolean;
  percent: number;
  nextStepKey: string | null;
  steps: OnboardingStep[];
}

export interface SignUpExtras {
  phone?: string;
  /** Exhibitor business name; seeds the exhibitor profile. */
  companyName?: string;
  acceptedTerms?: boolean;
}

export interface AppUser {
  id: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  userType: 'visitor' | 'exhibitor' | 'organizer';
  platformRole: 'super_admin' | null;
  onboarding: OnboardingSummary;
  createdAt: string;
  roles: RoleContext;
}

export interface EmailCodeSignIn {
  email: string;
  code: string;
  fullName?: string;
  phone?: string;
  acceptedTerms?: boolean;
}

export interface GoogleSignInInput {
  /** The signed ID token Google handed the browser. */
  credential: string;
  /** Only needed when this Google account has no ExhibitTix account yet. */
  userType?: 'visitor' | 'exhibitor' | 'organizer';
  phone?: string;
  companyName?: string;
  acceptedTerms?: boolean;
}

interface AuthContextType {
  user: AppUser | null;
  loading: boolean;
  signUp: (email: string, password: string, fullName: string, userType: 'visitor' | 'exhibitor' | 'organizer', extras?: SignUpExtras) => Promise<{ error: Error | null; user: AppUser | null }>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null; user: AppUser | null }>;
  /** Guest checkout: proves the email with a one-time code and signs in (creating a visitor account on first use). */
  signInWithEmailCode: (input: EmailCodeSignIn) => Promise<AppUser>;
  /** Signs in with a Google ID token; creates the account on first use when sign-up details are given. Throws ApiError (code GOOGLE_NO_ACCOUNT when an account is needed). */
  signInWithGoogle: (input: GoogleSignInInput) => Promise<{ user: AppUser; created: boolean }>;
  signOut: () => Promise<void>;
  updateProfile: (input: { fullName: string; phone: string }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }

    api
      .get<{ user: AppUser }>('/api/auth/me')
      .then(({ user }) => setUser(user))
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, []);

  const signUp = async (email: string, password: string, fullName: string, userType: 'visitor' | 'exhibitor' | 'organizer', extras: SignUpExtras = {}) => {
    try {
      const { token, user } = await api.post<{ token: string; user: AppUser }>('/api/auth/signup', {
        email,
        password,
        fullName,
        userType,
        ...(extras.phone ? { phone: extras.phone } : {}),
        ...(extras.companyName ? { companyName: extras.companyName } : {}),
        ...(extras.acceptedTerms ? { acceptedTerms: true } : {}),
      });
      setActiveExhibitorBusinessId(null);
      setToken(token);
      setUser(user);
      return { error: null, user };
    } catch (err) {
      return { error: err instanceof ApiError ? new Error(err.message) : (err as Error), user: null };
    }
  };

  const signIn = async (email: string, password: string) => {
    try {
      const { token, user } = await api.post<{ token: string; user: AppUser }>('/api/auth/login', {
        email,
        password,
      });
      setActiveExhibitorBusinessId(null);
      setToken(token);
      setUser(user);
      return { error: null, user };
    } catch (err) {
      return { error: err instanceof ApiError ? new Error(err.message) : (err as Error), user: null };
    }
  };

  const signInWithEmailCode = async (input: EmailCodeSignIn) => {
    const { token, user } = await api.post<{ token: string; user: AppUser }>('/api/auth/email-code/verify', {
      email: input.email,
      code: input.code,
      ...(input.fullName ? { fullName: input.fullName } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
      ...(input.acceptedTerms ? { acceptedTerms: true } : {}),
    });
    setActiveExhibitorBusinessId(null);
    setToken(token);
    setUser(user);
    return user;
  };

  const signInWithGoogle = async (input: GoogleSignInInput) => {
    const { token, user, created } = await api.post<{ token: string; user: AppUser; created: boolean }>('/api/auth/google', {
      credential: input.credential,
      ...(input.userType ? { userType: input.userType } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
      ...(input.companyName ? { companyName: input.companyName } : {}),
      ...(input.acceptedTerms ? { acceptedTerms: true } : {}),
    });
    setActiveExhibitorBusinessId(null);
    setToken(token);
    setUser(user);
    return { user, created };
  };

  const signOut = async () => {
    try {
      if (getToken()) await api.post<void>('/api/auth/logout');
    } finally {
      setToken(null);
      setUser(null);
    }
  };

  const updateProfile = async (input: { fullName: string; phone: string }) => {
    const { user } = await api.patch<{ user: AppUser }>('/api/auth/me', input);
    setUser(user);
  };

  // The server revokes every session on a password change and hands back a
  // fresh token for this device.
  const changePassword = async (currentPassword: string, newPassword: string) => {
    const { token } = await api.post<{ token: string }>('/api/auth/change-password', {
      currentPassword,
      newPassword,
    });
    setToken(token);
  };

  return (
    <AuthContext.Provider value={{ user, loading, signUp, signIn, signInWithEmailCode, signInWithGoogle, signOut, updateProfile, changePassword }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
