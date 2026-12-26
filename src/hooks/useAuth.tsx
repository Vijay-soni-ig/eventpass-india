import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { api, ApiError, isUnreachable, getToken, setToken, setActiveExhibitorBusinessId } from '@/lib/apiClient';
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
  platformRole: 'super_admin' | 'support' | 'finance' | null;
  /** Staff only: what each admin area allows this person. */
  platformAccess?: Record<string, 'none' | 'view' | 'manage'> | null;
  /** False until the person enters the code mailed to their address. Never blocks buying. */
  emailVerified?: boolean;
  /** Super admins who turned on the authenticator-app second step. */
  twoFactorEnabled?: boolean;
  onboarding: OnboardingSummary;
  createdAt: string;
  roles: RoleContext;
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
  /** When the account has a second step, `user` is null and `challengeToken` is set: finish with completeTwoFactor. */
  signIn: (email: string, password: string) => Promise<{ error: Error | null; user: AppUser | null; challengeToken?: string }>;
  completeTwoFactor: (challengeToken: string, code: string) => Promise<{ user: AppUser }>;
  /** Signs in with a Google ID token; creates the account on first use when sign-up details are given. Throws ApiError (code GOOGLE_NO_ACCOUNT when an account is needed). */
  signInWithGoogle: (input: GoogleSignInInput) => Promise<{ user: AppUser; created: boolean }>;
  signOut: () => Promise<void>;
  updateProfile: (input: { fullName: string; phone: string }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  /** Replaces the signed-in user, e.g. after the email code was accepted. */
  replaceUser: (user: AppUser) => void;
}

/** How soon to ask who is signed in again after the server could not be reached. */
const RETRY_MS = 15_000;

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    const load = () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', load);
      const token = getToken();
      if (!token) {
        setLoading(false);
        return;
      }
      api
        .get<{ user: AppUser }>('/api/auth/me')
        .then(({ user }) => {
          // Signed out, or in as someone else, while this was on its way.
          if (!stopped && getToken() === token) setUser(user);
        })
        .catch((error) => {
          if (stopped || getToken() !== token) return;
          if (!isUnreachable(error)) {
            setToken(null);
            return;
          }
          // No internet is not a reason to sign someone out: ask again when it is back.
          timer = window.setTimeout(load, RETRY_MS);
          window.addEventListener('online', load);
        })
        .finally(() => {
          if (!stopped) setLoading(false);
        });
    };
    load();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('online', load);
    };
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
      const res = await api.post<{ token?: string; user?: AppUser; twoFactorRequired?: boolean; challengeToken?: string }>('/api/auth/login', {
        email,
        password,
      });
      if (res.twoFactorRequired && res.challengeToken) {
        return { error: null, user: null, challengeToken: res.challengeToken };
      }
      const { token, user } = res as { token: string; user: AppUser };
      setActiveExhibitorBusinessId(null);
      setToken(token);
      setUser(user);
      return { error: null, user };
    } catch (err) {
      return { error: err instanceof ApiError ? new Error(err.message) : (err as Error), user: null };
    }
  };

  const completeTwoFactor = async (challengeToken: string, code: string) => {
    const { token, user } = await api.post<{ token: string; user: AppUser }>('/api/auth/login/2fa', { challengeToken, code });
    setActiveExhibitorBusinessId(null);
    setToken(token);
    setUser(user);
    return { user };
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
    <AuthContext.Provider value={{ user, loading, signUp, signIn, completeTwoFactor, signInWithGoogle, signOut, updateProfile, changePassword, replaceUser: setUser }}>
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
