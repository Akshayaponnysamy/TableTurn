import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { setUnauthorizedHandler } from "./services/api";
import { login } from "./services/auth";
import type { LoginResponse } from "./services/auth";
import "./LoginGate.css";

type Session = LoginResponse["data"];

const SESSION_KEY = "tableturn_session";

function readSession(): Session | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
    return saved?.token && saved?.staff ? saved : null;
  } catch {
    return null;
  }
}

export default function LoginGate({
  children,
}: {
  children: (session: Session) => ReactNode;
}) {
  // Survives a page reload (a kitchen screen stays signed in), ends with the tab.
  const [session, setSession] = useState<Session | null>(readSession);

  useEffect(() => {
    try {
      if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Storage blocked: the user simply signs in again after a reload.
    }
  }, [session]);
  const [companyId, setCompanyId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Any 401 on a protected request ends the session.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSession(null);
      setError("Your session has expired. Please sign in again.");
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const result = await login(companyId.trim(), email.trim(), password);
      if (!result.success || !result.data?.token || !result.data?.staff) {
        throw new Error("Invalid login response.");
      }
      setSession(result.data);
      setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setLoading(false);
    }
  }

  if (session) {
    return (
      <>
        <div style={{ padding: "10px 20px", textAlign: "right" }}>
          {session.staff.name}{" "}
          <button onClick={() => setSession(null)}>Logout</button>
        </div>
               {children(session)} 
      </>
    );
  }

  return (
    <main className="tt-login">
      <section className="tt-brand">
        <div className="tt-logo">Table<span>Turn</span></div>
        <div>
          <h2>Restaurant operations, simplified.</h2>
          <p>
            Manage orders, menus and kitchen workflows
            from one workspace.
          </p>
        </div>
        <footer>TableTurn · Restaurant Management</footer>
      </section>

      <section className="tt-form-panel">
        <form className="tt-form" onSubmit={handleLogin}>
          <h1>Staff sign in</h1>
          <p className="tt-subtitle">
            Access your restaurant workspace.
          </p>

          <label>
            Company ID
            <input
              required
              placeholder="Enter company ID"
              value={companyId}
              onChange={e => setCompanyId(e.target.value)}
            />
          </label>

          <label>
            Email address
            <input
              required
              type="email"
              autoComplete="username"
              placeholder="Enter your email"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>

          <label>
            Password
            <input
              required
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>

          {error && (
            <p role="alert" style={{ color: "#b91c1c" }}>{error}</p>
          )}

          <button type="submit" disabled={loading}>
            {loading ? "Signing in..." : "Sign in →"}
          </button>
        </form>
      </section>
    </main>
  );
}
