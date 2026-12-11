import { useEffect, useState } from "react";
import { api, errorMessage, onSessionExpired, type User } from "./api";
import { LoginPage } from "./components/LoginPage";
import { Workspace } from "./components/Workspace";

type Session =
  | { status: "checking" }
  | { status: "error"; message: string }
  | { status: "ready"; user: User | null };

export default function App() {
  const [session, setSession] = useState<Session>({ status: "checking" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    // The cookie cannot be read by this code (httpOnly), so ask the server who is logged in.
    api.me().then(
      (user) => {
        if (!ignore) setSession({ status: "ready", user });
      },
      (error: unknown) => {
        if (!ignore) setSession({ status: "error", message: errorMessage(error) });
      },
    );
    // If the server later refuses the session (it expired), go back to the login page.
    onSessionExpired(() => setSession({ status: "ready", user: null }));
    return () => {
      ignore = true;
      onSessionExpired(() => {});
    };
  }, [attempt]);

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Even if the server cannot be reached, show the login page: the session cookie
      // expires on its own, and logging in again replaces it.
    }
    setSession({ status: "ready", user: null });
  }

  if (session.status === "checking") {
    return <p className="muted center">Loading…</p>;
  }

  if (session.status === "error") {
    return (
      <main className="login">
        <p className="error" role="alert">
          {session.message}
        </p>
        <button
          type="button"
          onClick={() => {
            setSession({ status: "checking" });
            setAttempt((a) => a + 1);
          }}
        >
          Try again
        </button>
      </main>
    );
  }

  if (!session.user) {
    return <LoginPage onLoggedIn={(user) => setSession({ status: "ready", user })} />;
  }

  // key: another user gets a fresh workspace, so nothing from the last user is left over.
  return <Workspace key={session.user.id} user={session.user} onLogout={handleLogout} />;
}
