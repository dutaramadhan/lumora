'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import {
  ADMIN_AUTH_EVENT,
  advanceAdminRequestContext,
  AdminApiError,
  createAdminAuthClient,
  type AdminIdentity,
} from '../../lib/api/admin';

type SessionState =
  | { kind: 'checking' }
  | { kind: 'anonymous'; message: string }
  | {
      kind: 'ready';
      identity: AdminIdentity;
      generation: number;
      validating: boolean;
    }
  | { kind: 'failure'; message: string; logoutPending: boolean };
interface SessionContext {
  state: SessionState;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  invalidate: (message: string) => void;
}
const Context = createContext<SessionContext | null>(null);
const client = createAdminAuthClient();
function shield() {
  document.documentElement.dataset.adminHidden = 'true';
}

export function AdminSessionProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [state, setState] = useState<SessionState>({ kind: 'checking' });
  const current = useRef<SessionState>(state);
  const sequence = useRef(0);
  const generation = useRef(0);
  const verification = useRef<AbortController | null>(null);
  const logoutToken = useRef<string | null>(null);
  const signingIn = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const publish = useCallback((next: SessionState) => {
    current.current = next;
    setState(next);
  }, []);
  const invalidate = useCallback(
    (message: string) => {
      shield();
      advanceAdminRequestContext();
      sequence.current++;
      verification.current?.abort();
      logoutToken.current = null;
      publish({ kind: 'anonymous', message });
    },
    [publish],
  );
  const verify = useCallback(
    async (hide = true) => {
      if (logoutToken.current || signingIn.current) return;
      const previous = current.current;
      const ticket = ++sequence.current;
      verification.current?.abort();
      const abort = new AbortController();
      verification.current = abort;
      if (hide) shield();
      if (previous.kind === 'ready') {
        if (hide) publish({ ...previous, validating: true });
      } else publish({ kind: 'checking' });
      try {
        const identity = await client.me(abort.signal);
        if (ticket !== sequence.current || abort.signal.aborted) return;
        const same =
          previous.kind === 'ready' &&
          previous.identity.id === identity.id &&
          previous.identity.role === identity.role;
        if (
          !same ||
          (previous.kind === 'ready' &&
            previous.identity.csrf !== identity.csrf)
        )
          advanceAdminRequestContext();
        publish({
          kind: 'ready',
          identity,
          generation: same ? previous.generation : ++generation.current,
          validating: false,
        });
      } catch (error) {
        if (ticket !== sequence.current || abort.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401)
          invalidate(
            previous.kind === 'ready'
              ? 'Sesi berakhir. Silakan masuk kembali.'
              : previous.kind === 'anonymous'
                ? previous.message
                : '',
          );
        else {
          shield();
          publish({
            kind: 'failure',
            message:
              'Sesi belum dapat diperiksa. Periksa koneksi dan coba lagi.',
            logoutPending: false,
          });
        }
      }
    },
    [publish, invalidate],
  );
  useLayoutEffect(() => {
    void verify();
  }, [pathname, verify]);
  useLayoutEffect(() => {
    if (
      state.kind !== 'ready' ||
      (!state.validating && document.visibilityState === 'visible')
    )
      delete document.documentElement.dataset.adminHidden;
  }, [state]);
  useEffect(() => {
    const restore = () => {
      void verify();
    };
    const hide = () => {
      shield();
      if (!logoutToken.current && !signingIn.current) sequence.current++;
      verification.current?.abort();
    };
    const visibility = () => {
      if (document.visibilityState === 'hidden') hide();
      else if (current.current.kind === 'ready') restore();
    };
    const focus = () => {
      if (current.current.kind === 'ready') restore();
    };
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ status: number; code: string }>)
        .detail;
      if (detail?.status === 401)
        invalidate('Sesi berakhir. Silakan masuk kembali.');
      else if (detail?.status === 403) void verify();
    };
    window.addEventListener(ADMIN_AUTH_EVENT, changed);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', visibility);
    if (typeof BroadcastChannel !== 'undefined') {
      const broadcast = new BroadcastChannel('lumora-admin-session');
      channel.current = broadcast;
      broadcast.onmessage = (event) => {
        if (event.data === 'changed') void verify();
      };
    }
    const timer = setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        current.current.kind === 'ready'
      )
        void verify(false);
    }, 60000);
    return () => {
      clearInterval(timer);
      sequence.current++;
      verification.current?.abort();
      channel.current?.close();
      window.removeEventListener(ADMIN_AUTH_EVENT, changed);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', visibility);
      delete document.documentElement.dataset.adminHidden;
    };
  }, [verify, invalidate]);
  async function login(email: string, password: string) {
    const ticket = ++sequence.current;
    verification.current?.abort();
    signingIn.current = true;
    try {
      const identity = await client.login(email, password);
      if (ticket !== sequence.current) return;
      logoutToken.current = null;
      advanceAdminRequestContext();
      publish({
        kind: 'ready',
        identity,
        generation: ++generation.current,
        validating: false,
      });
      channel.current?.postMessage('changed');
    } finally {
      signingIn.current = false;
    }
  }
  async function logout() {
    const token =
      logoutToken.current ??
      (current.current.kind === 'ready' ? current.current.identity.csrf : null);
    if (!token) return;
    const ticket = ++sequence.current;
    verification.current?.abort();
    logoutToken.current = token;
    advanceAdminRequestContext();
    shield();
    publish({ kind: 'checking' });
    try {
      await client.logout(token);
    } catch (error) {
      if (ticket !== sequence.current) return;
      if (!(error instanceof AdminApiError && error.status === 401)) {
        if (error instanceof AdminApiError && error.status === 403) {
          logoutToken.current = null;
          publish({
            kind: 'failure',
            message:
              'Sesi keamanan berubah. Periksa sesi sebelum mencoba keluar lagi.',
            logoutPending: false,
          });
          return;
        }
        publish({
          kind: 'failure',
          message:
            'Keluar belum dapat diverifikasi. Coba keluar lagi; data administrasi disembunyikan.',
          logoutPending: true,
        });
        return;
      }
    }
    if (ticket === sequence.current) {
      invalidate('Anda sudah keluar.');
      channel.current?.postMessage('changed');
    }
  }
  return (
    <Context.Provider
      value={{ state, refresh: () => verify(), login, logout, invalidate }}
    >
      {children}
    </Context.Provider>
  );
}
export function useAdminSession() {
  const context = useContext(Context);
  if (!context) throw new Error('Admin session provider required');
  return context;
}
