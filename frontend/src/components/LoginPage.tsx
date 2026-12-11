import { type FormEvent, useState } from "react";
import { api, errorMessage, type User } from "../api";

type Props = {
  onLoggedIn: (user: User) => void;
};

export function LoginPage({ onLoggedIn }: Props) {
  // One form for both: registering also logs you in.
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registering = mode === "register";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault(); // stop the browser from reloading the page
    setBusy(true);
    setError(null);
    try {
      const credentials = { email, password };
      const user = registering ? await api.register(credentials) : await api.login(credentials);
      onLoggedIn(user);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  function switchMode() {
    setMode(registering ? "login" : "register");
    setError(null);
  }

  return (
    <main className="login">
      <form className="panel login-form" onSubmit={handleSubmit}>
        <h1>Agilix</h1>
        <h2>{registering ? "Create an account" : "Log in"}</h2>
        <label>
          Email
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            // Lets password managers offer to save a new password, or fill in a saved one.
            autoComplete={registering ? "new-password" : "current-password"}
            minLength={registering ? 8 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {registering && <p className="muted">At least 8 characters.</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? "Please wait…" : registering ? "Create account" : "Log in"}
        </button>
        <button type="button" className="link" onClick={switchMode}>
          {registering ? "I already have an account" : "Create an account"}
        </button>
      </form>
    </main>
  );
}
