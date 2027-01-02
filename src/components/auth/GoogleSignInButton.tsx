import { useEffect, useRef, useState } from 'react';
import { inApp } from '@/lib/nativeApp';
import { useGoogleClientId } from '@/hooks/useGoogleClientId';

const GSI_SRC = 'https://accounts.google.com/gsi/client';

interface GoogleIdApi {
  initialize: (config: { client_id: string; callback: (response: { credential?: string }) => void; ux_mode?: 'popup' }) => void;
  renderButton: (element: HTMLElement, options: Record<string, string | number>) => void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdApi } };
  }
}

let scriptPromise: Promise<void> | null = null;

/** Loads Google's sign-in script once. Rejects when it is blocked or offline, and the button just stays hidden. */
function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GSI_SRC;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null;
        script.remove();
        reject(new Error('Google sign-in script failed to load'));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

interface GoogleSignInButtonProps {
  /** Called with Google's signed ID token once the person picks an account. */
  onCredential: (credential: string) => void;
  text: 'signin_with' | 'signup_with';
  /** Called when Google's script can't load, so the form can drop what belongs to the button. */
  onUnavailable?: () => void;
}

/** Google's own "Sign in with Google" button. Renders nothing when Google sign-in is off or can't load, and in the app: Google refuses it there. */
export function GoogleSignInButton({ onCredential, text, onUnavailable }: GoogleSignInButtonProps) {
  const { data: clientId } = useGoogleClientId();
  const holder = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // The latest handler, so the button is not rebuilt on every render of the page.
  const handler = useRef(onCredential);
  handler.current = onCredential;
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;

  useEffect(() => {
    if (inApp || !clientId || !holder.current) return;
    let cancelled = false;
    const element = holder.current;
    loadGoogleScript()
      .then(() => {
        if (cancelled || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response.credential) handler.current(response.credential);
          },
        });
        element.replaceChildren();
        window.google.accounts.id.renderButton(element, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text,
          shape: 'rectangular',
          logo_alignment: 'left',
          // Google draws the button at a fixed pixel width (max 400).
          width: Math.min(400, Math.max(200, Math.round(element.clientWidth))),
        });
        setReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        setReady(false);
        setFailed(true);
        unavailable.current?.();
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, text]);

  if (!clientId || inApp || failed) return null;
  // Keeps its height while Google's button loads, so the form below it doesn't jump.
  const className = ready ? 'flex min-h-11 w-full justify-center' : 'min-h-11 w-full';
  return <div ref={holder} data-testid="google-sign-in" className={className} />;
}
