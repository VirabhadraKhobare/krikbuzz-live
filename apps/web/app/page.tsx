"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  Calendar,
  ChevronRight,
  MapPin,
  Radio,
  RefreshCw,
  Trophy,
  Zap,
  ChevronLeft,
  ChevronRight as ChevR,
} from "lucide-react";
import {
  API,
  fetchJSON,
  type MatchDTO,
  type User,
  oversText,
  timeIST,
  flagColor,
} from "./lib";

type Tab = "all" | "LIVE" | "UPCOMING" | "COMPLETED";

export default function Home() {
  const [matches, setMatches] = useState<MatchDTO[]>([]);
  const [seriesList, setSeriesList] = useState<string[]>([]);
  const [series, setSeries] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState("");
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [authError, setAuthError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const j = await fetchJSON(`/api/matches`);
      setMatches(j.matches);
      setSeriesList(j.series || []);
    } catch (e: any) {
      setError(e.message);
    }
    setLoading(false);
  }
  useEffect(() => {
    load();
  }, []);
  const refresh = () => load();

  const filtered = useMemo(
    () =>
      matches
        .filter((m) => tab === "all" || m.status === tab)
        .filter((m) => !series || m.series === series),
    [matches, tab, series],
  );
  const live = matches.filter((m) => m.status === "LIVE");
  const ticker = live.length ? live : matches.slice(0, 4);

  async function authenticate(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    try {
      const j = await fetchJSON(`/api/auth/${authMode}`, {
        method: "POST",
        body: JSON.stringify(
          authMode === "login"
            ? { email, password }
            : { email, password, name },
        ),
      });
      setToken(j.token);
      setUser(j.user);
      localStorage.setItem("krikbuzz_token", j.token);
      // The match centre restores the session from this stored user — without
      // it, predictions and chat stay disabled after navigating to a match.
      localStorage.setItem("krikbuzz_user", JSON.stringify(j.user));
      setAuthOpen(false);
    } catch (e: any) {
      setAuthError(e.message);
    }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <Link className="brand" href="/">
          <span className="brand-mark">
            <Activity size={19} />
          </span>
          <span>
            KRIK<span className="accent">BUZZ</span>
            <small>LIVE CRICKET DASHBOARD</small>
          </span>
        </Link>
        <div className="top-right">
          {user ? (
            <button
              className="user-chip"
              onClick={() => {
                setUser(null);
                setToken("");
                localStorage.removeItem("krikbuzz_token");
                localStorage.removeItem("krikbuzz_user");
              }}
            >
              {user.name.slice(0, 1).toUpperCase()} <span>{user.name}</span>
            </button>
          ) : (
            <button className="login-btn" onClick={() => setAuthOpen(true)}>
              Sign in <ArrowUpRight size={15} />
            </button>
          )}
        </div>
      </header>

      {/* Live & Featured Ticker */}
      <section className="ticker-strip">
        <div className="ticker-head">
          <span className="ticker-title">
            <Zap size={14} /> {live.length ? "LIVE NOW" : "FEATURED MATCHES"}
          </span>
          <span className="ticker-count">
            {live.length} live ·{" "}
            {matches.filter((m) => m.status === "UPCOMING").length} upcoming
          </span>
        </div>
        <div className="ticker-scroll">
          {ticker.map((m) => (
            <TickerCard key={m.id} m={m} />
          ))}
          {!loading && !ticker.length && (
            <span className="muted">No matches to show yet.</span>
          )}
        </div>
      </section>

      <section className="hero compact">
        <div className="match-heading">
          <div>
            <h1>
              Match <em>Centre</em>
            </h1>
            <p>Every series. Every ball. All in one dashboard.</p>
          </div>
          <div className="match-tag">
            <Radio size={15} /> {matches.length} MATCHES
          </div>
        </div>
        <nav className="tabs" aria-label="Match filters">
          {(
            [
              ["all", "All"],
              ["LIVE", "Live"],
              ["UPCOMING", "Upcoming"],
              ["COMPLETED", "Recent"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              onClick={() => setTab(id)}
            >
              {label}
              {id === "LIVE" && live.length > 0 ? (
                <i className="tab-dot" />
              ) : null}
            </button>
          ))}
          <select
            className="series-select"
            value={series}
            onChange={(e) => setSeries(e.target.value)}
            aria-label="Filter by series"
          >
            <option value="">All series</option>
            {seriesList.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </nav>
      </section>

      {loading && (
        <div className="card-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div className="match-card skeleton" key={i}>
              <div className="sk-line w60" />
              <div className="sk-line w40" />
              <div className="sk-line w80" />
            </div>
          ))}
        </div>
      )}
      {error && (
        <div className="error-banner">
          <span>{error}</span>
          <button onClick={refresh}>
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      )}
      {!loading && !error && !filtered.length && (
        <div className="empty big-empty">
          <Calendar size={26} />
          <b>
            No {tab === "all" ? "" : tab.toLowerCase() + " "}matches right now
          </b>
          <span>Check back soon — new fixtures land here automatically.</span>
        </div>
      )}
      {!loading && !error && filtered.length > 0 && (
        <div className="card-grid">
          {filtered.map((m) => (
            <MatchCard key={m.id} m={m} />
          ))}
        </div>
      )}

      <footer>
        <span>© 2026 KRIKBUZZ LIVE</span>
        <span>
          BUILT FOR THE LOVE OF CRICKET <span className="accent">●</span>
        </span>
      </footer>
      {notice && (
        <div className="toast" role="status" onClick={() => setNotice("")}>
          {notice} <button aria-label="Dismiss">×</button>
        </div>
      )}
      {authOpen && (
        <div className="modal-backdrop" onClick={() => setAuthOpen(false)}>
          <form
            className="auth-modal"
            onSubmit={authenticate}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="modal-close"
              onClick={() => setAuthOpen(false)}
            >
              ×
            </button>
            <span className="eyebrow">WELCOME TO THE STANDS</span>
            <h2>{authMode === "login" ? "Sign in" : "Create your account"}</h2>
            <p>Join the match, make predictions and chat with fans.</p>
            {authMode === "signup" && (
              <input
                required
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
            <input
              required
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <input
              required
              minLength={8}
              type="password"
              placeholder="Password (8+ characters)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {authError && (
              <div className="form-error" role="alert">
                {authError}
              </div>
            )}
            <button className="primary-btn">
              {authMode === "login" ? "Sign in" : "Create account"}{" "}
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              className="switch-auth"
              onClick={() =>
                setAuthMode(authMode === "login" ? "signup" : "login")
              }
            >
              {authMode === "login"
                ? "New here? Create an account"
                : "Already have an account? Sign in"}
            </button>
          </form>
        </div>
      )}
    </main>
  );
}

function TickerCard({ m }: { m: MatchDTO }) {
  const isUpcoming = m.status === "UPCOMING";
  return (
    <Link className="ticker-card" href={`/matches/${m.id}`}>
      <div className="ticker-card-top">
        <span className="series-mini">{m.series || m.title}</span>
        {m.status === "LIVE" ? (
          <span className="live-mini-badge">
            <i />
            LIVE
          </span>
        ) : (
          <span
            className={`format-badge ${m.status === "COMPLETED" ? "done" : ""}`}
          >
            {isUpcoming ? timeIST(m.startTime) : "RESULT"}
          </span>
        )}
      </div>
      <div className="ticker-teams">
        <div className="ticker-team">
          <span
            className="flag"
            style={{ background: flagColor(m.teamAShort || m.teamA) }}
          >
            {(m.teamAShort || m.teamA).slice(0, 3)}
          </span>
          <span className="ticker-score">
            {m.teamAScore != null
              ? `${m.teamAScore}${m.teamAWickets != null ? `/${m.teamAWickets}` : ""}`
              : "—"}
          </span>
          <small>
            {m.teamAOvers != null ? `${oversText(m.teamAOvers)} ov` : ""}
          </small>
        </div>
        <div className="ticker-team">
          <span
            className="flag"
            style={{ background: flagColor(m.teamBShort || m.teamB) }}
          >
            {(m.teamBShort || m.teamB).slice(0, 3)}
          </span>
          <span className="ticker-score">
            {m.teamBScore != null
              ? `${m.teamBScore}${m.teamBWickets != null ? `/${m.teamBWickets}` : ""}`
              : "—"}
          </span>
          <small>
            {m.teamBOvers != null ? `${oversText(m.teamBOvers)} ov` : ""}
          </small>
        </div>
      </div>
      <div className="ticker-status">
        {isUpcoming
          ? `${m.venue || ""}${m.city ? `, ${m.city}` : ""}`
          : m.currentStatusText || m.statusText || m.status}
      </div>
    </Link>
  );
}

function MatchCard({ m }: { m: MatchDTO }) {
  const fmt = m.format || "T20";
  return (
    <Link className="match-card" href={`/matches/${m.id}`}>
      <div className="match-card-top">
        <span className="series-mini">{m.series || "Bilateral series"}</span>
        <span
          className={`format-badge ${m.status === "COMPLETED" ? "done" : ""}`}
        >
          {fmt === "FRANCHISE" ? "T20" : fmt}
        </span>
      </div>
      <div className="match-card-teams">
        <div className="mc-team">
          <span
            className="flag"
            style={{ background: flagColor(m.teamAShort || m.teamA) }}
          >
            {(m.teamAShort || m.teamA).slice(0, 3)}
          </span>
          <b>{m.teamAShort || m.teamA}</b>
          <span className="mc-score">
            {m.teamAScore != null
              ? `${m.teamAScore}/${m.teamAWickets ?? 0}`
              : "—"}
          </span>
        </div>
        <span className="mc-vs">vs</span>
        <div className="mc-team">
          <span
            className="flag"
            style={{ background: flagColor(m.teamBShort || m.teamB) }}
          >
            {(m.teamBShort || m.teamB).slice(0, 3)}
          </span>
          <b>{m.teamBShort || m.teamB}</b>
          <span className="mc-score">
            {m.teamBScore != null
              ? `${m.teamBScore}/${m.teamBWickets ?? 0}`
              : "—"}
          </span>
        </div>
      </div>
      {m.status === "LIVE" && (
        <div className="match-card-status live">
          <i className="pulse-dot" />{" "}
          {m.currentStatusText || m.statusText || "Live"}
        </div>
      )}
      {m.status === "UPCOMING" && (
        <div className="match-card-status">
          <Calendar size={12} /> {timeIST(m.startTime)}
        </div>
      )}
      {m.status === "COMPLETED" && (
        <div className="match-card-status done">
          <Trophy size={12} /> {m.result || m.statusText}
        </div>
      )}
      <div className="match-card-meta">
        <span>
          <MapPin size={11} /> {m.venue || "Venue TBC"}
          {m.city ? `, ${m.city}` : ""}
        </span>
        <span>Starts {timeIST(m.startTime)} IST</span>
      </div>
    </Link>
  );
}
