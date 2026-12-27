"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  BrainCircuit,
  ChevronRight,
  MessageCircle,
  Radio,
  RefreshCw,
  Send,
  Trophy,
  ChevronLeft,
  MapPin,
  Clock,
  Zap,
} from "lucide-react";
import {
  API,
  fetchJSON,
  oversText,
  timeIST,
  flagColor,
  ROLE_BADGE,
  type MatchDetailDTO,
  type BallDTO,
  type User,
} from "../../lib";

type Tab = "live" | "scorecard" | "squads" | "fans";

export default function MatchCenter() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<MatchDetailDTO | null>(null);
  const [balls, setBalls] = useState<BallDTO[]>([]);
  const [tab, setTab] = useState<Tab>("live");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState("");
  const [chat, setChat] = useState<any[]>([]);
  const [chatText, setChatText] = useState("");
  const [prediction, setPrediction] = useState("6-10");
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [notice, setNotice] = useState("");
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [authError, setAuthError] = useState("");
  const lastSeq = useRef(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const j: MatchDetailDTO = await fetchJSON(`/api/matches/${id}`);
      setDetail(j);
      const b = await fetchJSON(`/api/matches/${id}/balls?since=0`);
      setBalls(b.balls);
      lastSeq.current = b.balls.at(-1)?.seq || 0;
    } catch (e: any) {
      setError(e.message);
    }
    setLoading(false);
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  // Realtime WebSocket: every ball is fanned out within 1s. On (re)connect we
  // send ?since=<lastSeq> and the server replays every missed ball in order
  // before the live ones — so a fan who drops off never misses a delivery.
  // A slow HTTP poll stays as a safety net for the scoreboard aggregates.
  // Aggregate refreshes are debounced: with one ball every ~3s we must NOT
  // fetch the full detail per ball (that would be thousands of requests).
  const detailRefresh = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleDetailRefresh = useCallback(() => {
    if (detailRefresh.current) return; // already scheduled
    detailRefresh.current = setTimeout(() => {
      detailRefresh.current = null;
      fetchJSON(`/api/matches/${id}`)
        .then((j: MatchDetailDTO) => setDetail(j))
        .catch(() => {});
    }, 2000);
  }, [id]);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      const url = `${API.replace(/^http/, "ws")}/ws?matchId=${encodeURIComponent(
        id,
      )}&since=${lastSeq.current}`;
      ws = new WebSocket(url);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "ball" && msg.ball) {
            lastSeq.current = Math.max(lastSeq.current, msg.seq ?? msg.ball.seq);
            setBalls((old) =>
              old.some((b) => b.seq === msg.ball.seq)
                ? old
                : [...old, msg.ball].sort((a, b) => a.seq - b.seq),
            );
            // Refresh aggregates (CRR/RRR, summaries) debounced after balls.
            scheduleDetailRefresh();
          } else if (msg.type === "chat" && msg.message) {
            setChat((old) =>
              old.some((mm) => mm.id === msg.message.id)
                ? old
                : [...old, msg.message].slice(-50),
            );
          } else if (msg.type === "commentary" && msg.commentary) {
            // Commentary arrives async after the ball; refresh aggregates debounced.
            scheduleDetailRefresh();
          }
        } catch {}
      };
      ws.onclose = () => {
        if (!closed) retry = setTimeout(connect, 1500);
      };
    };
    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (detailRefresh.current) clearTimeout(detailRefresh.current);
      ws?.close();
    };
  }, [id, scheduleDetailRefresh]);

  // Periodic scoreboard refresh as a fallback (also covers commentary text).
  useEffect(() => {
    if (!detail || detail.match.status === "COMPLETED") return;
    const iv = setInterval(() => {
      fetchJSON(`/api/matches/${id}`)
        .then((j: MatchDetailDTO) => setDetail(j))
        .catch(() => {});
    }, 15000);
    return () => clearInterval(iv);
  }, [id, detail?.match.status]);

  useEffect(() => {
    const t = localStorage.getItem("krikbuzz_token");
    if (!t) return;
    // Lightweight session restore: decode from stored user if present
    const u = localStorage.getItem("krikbuzz_user");
    if (u) {
      try {
        setUser(JSON.parse(u));
        setToken(t);
      } catch {
        localStorage.removeItem("krikbuzz_user");
      }
    }
    // Verify the token is still valid with the server; refresh the user
    // record (and drop the session if the token expired).
    fetchJSON("/api/auth/me")
      .then((j: any) => {
        setUser(j.user);
        setToken(t);
        localStorage.setItem("krikbuzz_user", JSON.stringify(j.user));
      })
      .catch(() => {});
    fetchJSON(`/api/matches/${id}/chat`)
      .then((j) => setChat(j.messages))
      .catch(() => {});
    fetchJSON(`/api/matches/${id}/leaderboard`)
      .then((j) => setLeaderboard(j.leaderboard))
      .catch(() => {});
  }, [id]);

  const m = detail?.match;
  const s = detail?.summary;
  const battingSide = m?.battingTeam === m?.teamA ? "A" : "B";
  const battingPlayers = useMemo(
    () => (m?.players || []).filter((p) => p.teamSide === battingSide),
    [m, battingSide],
  );
  const bowlingPlayers = useMemo(
    () => (m?.players || []).filter((p) => p.teamSide !== battingSide),
    [m, battingSide],
  );
  const squadA = useMemo(
    () => (m?.players || []).filter((p) => p.teamSide === "A"),
    [m],
  );
  const squadB = useMemo(
    () => (m?.players || []).filter((p) => p.teamSide === "B"),
    [m],
  );
  const commentary = useMemo(() => detail?.commentary || [], [detail]);
  const currentInnings = useMemo(
    () => balls.filter((b) => b.innings === (m?.innings || 1)),
    [balls, m],
  );
  const currentBatters = battingPlayers
    .filter(
      (p) =>
        (!p.isOut && p.battingOrder != null && p.ballsFaced > 0) ||
        p.isOnStrike ||
        p.isNonStriker,
    )
    .slice(0, 2);
  const currentBowler = bowlingPlayers.find((p) => p.isCurrentBowler);

  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatText.trim()) return;
    try {
      const j = await fetchJSON(`/api/matches/${id}/chat`, {
        method: "POST",
        body: JSON.stringify({ text: chatText }),
      });
      setChat((old) => [...old, j.message].slice(-50));
      setChatText("");
    } catch (e: any) {
      setNotice(e.message);
    }
  }
  async function predict(retried = false) {
    // The demo fires a ball every ~3s, so the "next over" computed from the
    // local ball list can already have started by the time the request lands
    // (409 "locked"). Recompute from the freshest balls and retry once.
    try {
      // Target over = the freshest delivery's over + 1. Counting legal balls
      // is unreliable when historical data has gaps (re-seeds, simulator
      // restarts); the server only requires target > current over.
      let over = 1;
      if (retried) {
        const j = await fetchJSON(`/api/matches/${id}/balls?since=${lastSeq.current}`);
        const all = [...balls, ...(j.balls || [])].sort(
          (a: BallDTO, b: BallDTO) => a.seq - b.seq,
        );
        const last = all.filter((b: BallDTO) => b.innings === (m?.innings || 1)).at(-1);
        over = last ? last.over + 1 : 1;
        setBalls(all);
      } else {
        const last = currentInnings.at(-1);
        over = last ? last.over + 1 : 1;
      }
      await fetchJSON(`/api/matches/${id}/predictions`, {
        method: "POST",
        body: JSON.stringify({
          innings: m?.innings || 1,
          over,
          bucket: prediction,
        }),
      });
      setNotice(`Prediction locked for over ${over}!`);
      fetchJSON(`/api/matches/${id}/leaderboard`)
        .then((j) => setLeaderboard(j.leaderboard))
        .catch(() => {});
    } catch (e: any) {
      if (!retried && /locked/i.test(e.message)) return predict(true);
      setNotice(e.message);
    }
  }
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q =
      (document.getElementById("ask-input") as HTMLInputElement)?.value || "";
    if (!q.trim()) return;
    setNotice("Asking…");
    try {
      const j = await fetchJSON(`/api/matches/${id}/ask`, {
        method: "POST",
        body: JSON.stringify({ question: q }),
      });
      setNotice(j.answer);
    } catch (e: any) {
      setNotice(e.message);
    }
  }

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
            <small>MATCH CENTRE</small>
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
              {user.name} · {user.role === "ADMIN" ? "ADMIN" : "FAN"}
            </button>
          ) : (
            <button className="login-btn" onClick={() => setAuthOpen(true)}>
              Sign in <ArrowUpRight size={15} />
            </button>
          )}
          <Link className="login-btn" href="/">
            <ChevronLeft size={15} /> All matches
          </Link>
        </div>
      </header>

      {loading && (
        <div className="score-card skeleton" style={{ marginTop: 32 }}>
          <div className="sk-line w40" />
          <div className="sk-line w80" />
          <div className="sk-line w60" />
        </div>
      )}
      {error && (
        <div className="error-banner" style={{ marginTop: 32 }}>
          <span>{error}</span>
          <button onClick={load}>
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      )}

      {m && s && (
        <>
          {/* Sticky scoreboard header */}
          <section className="score-header">
            <div className="sh-series">
              {m.series || m.title} ·{" "}
              {(m.format || "T20") === "FRANCHISE" ? "T20" : m.format}
            </div>
            <div className="sh-board">
              <div className="sh-team">
                <span
                  className="flag big"
                  style={{ background: flagColor(m.teamAShort || m.teamA) }}
                >
                  {(m.teamAShort || m.teamA).slice(0, 3)}
                </span>
                <div>
                  <b>{m.teamA}</b>
                  <strong className="sh-score">
                    {s.teamAScore != null
                      ? `${s.teamAScore}${s.teamAWickets != null ? `/${s.teamAWickets}` : ""}`
                      : "—"}
                    <small>
                      {s.teamAOvers != null
                        ? ` (${oversText(s.teamAOvers)})`
                        : ""}
                    </small>
                  </strong>
                </div>
                {m.battingTeam === m.teamA && m.status === "LIVE" && (
                  <span className="bat-dot">BATTING</span>
                )}
              </div>
              <div className="sh-vs">
                {m.status === "COMPLETED" ? "RESULT" : "vs"}
              </div>
              <div className="sh-team right">
                {m.battingTeam === m.teamB && m.status === "LIVE" && (
                  <span className="bat-dot">BATTING</span>
                )}
                <div>
                  <b>{m.teamB}</b>
                  <strong className="sh-score">
                    {s.teamBScore != null
                      ? `${s.teamBScore}${s.teamBWickets != null ? `/${s.teamBWickets}` : ""}`
                      : "—"}
                    <small>
                      {s.teamBOvers != null
                        ? ` (${oversText(s.teamBOvers)})`
                        : ""}
                    </small>
                  </strong>
                </div>
                <span
                  className="flag big"
                  style={{ background: flagColor(m.teamBShort || m.teamB) }}
                >
                  {(m.teamBShort || m.teamB).slice(0, 3)}
                </span>
              </div>
            </div>
            <div className="sh-status">
              {m.status === "LIVE" && (
                <span className="live-mini-badge">
                  <i />
                  LIVE
                </span>
              )}
              {m.currentStatusText || m.statusText || m.title}
            </div>
            <div className="sh-meta">
              {s.crr != null && (
                <span>
                  CRR <b>{s.crr}</b>
                </span>
              )}
              {s.rrr != null && (
                <span>
                  RRR <b>{s.rrr}</b>
                </span>
              )}
              {m.target != null && (
                <span>
                  TARGET <b>{m.target}</b>
                </span>
              )}
              {m.toss && (
                <span>
                  TOSS{" "}
                  <b>
                    {m.toss.replace(
                      " won the toss and elected to",
                      " chose to",
                    )}
                  </b>
                </span>
              )}
              <span>
                <MapPin size={11} />{" "}
                <b>
                  {m.venue}
                  {m.city ? `, ${m.city}` : ""}
                </b>
              </span>
            </div>
            <div className="sh-balls">
              {s.recentBalls.slice(-12).map((b) => (
                <span
                  key={b.seq}
                  className={`ball-chip ${b.wicket ? "wicket" : b.runs === 4 ? "four" : b.runs === 6 ? "six" : ""}`}
                >
                  {b.display}
                </span>
              ))}
              {!s.recentBalls.length && (
                <span className="muted small">Match yet to begin</span>
              )}
            </div>
          </section>

          <nav className="tabs" aria-label="Match sections">
            {(
              [
                ["live", "Live & Commentary"],
                ["scorecard", "Scorecard"],
                ["squads", "Squads"],
                ["fans", "Predictions & Chat"],
              ] as [Tab, string][]
            ).map(([tid, label]) => (
              <button
                key={tid}
                className={tab === tid ? "active" : ""}
                onClick={() => setTab(tid)}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="mc-body">
            {tab === "live" && (
              <>
                <div className="mini-tables">
                  <div className="side-card">
                    <div className="side-head">
                      <div>
                        <span className="eyebrow">AT THE CREASE</span>
                        <h3>Batters</h3>
                      </div>
                    </div>
                    {currentBatters.length ? (
                      currentBatters.map((p) => (
                        <div className="mini-row" key={p.id}>
                          <div>
                            <b>
                              {p.player.shortName || p.player.name}
                              {p.isOnStrike && <i className="strike-dot" />}
                            </b>
                            <small>{ROLE_BADGE[p.player.role]}</small>
                          </div>
                          <span className="mini-stat">
                            {p.runs}{" "}
                            <small>
                              ( {p.ballsFaced}b · {p.fours}×4 · {p.sixes}×6 )
                            </small>
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="leader-empty">No batter stats yet.</div>
                    )}
                    {currentBowler && (
                      <div className="mini-row bowler">
                        <div>
                          <b>
                            {currentBowler.player.shortName ||
                              currentBowler.player.name}
                          </b>
                          <small>BOWLING</small>
                        </div>
                        <span className="mini-stat">
                          {currentBowler.wickets}/{currentBowler.runsConceded}{" "}
                          <small>
                            ( {oversText(currentBowler.oversBowled)} ov · Econ{" "}
                            {currentBowler.economy ?? "—"} )
                          </small>
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="side-card">
                    <div className="side-head">
                      <div>
                        <span className="eyebrow">OVER SUMMARY</span>
                        <h3>Recent overs</h3>
                      </div>
                      <Zap size={15} />
                    </div>
                    {groupOvers(currentInnings)
                      .slice(0, 5)
                      .map(([over, list]) => (
                        <div className="over-row" key={over}>
                          <span className="over-no">OV {over}</span>
                          <div className="over-balls">
                            {list.map((b) => (
                              <span
                                key={b.seq}
                                className={`ball-chip ${b.wicket ? "wicket" : b.runs === 4 ? "four" : b.runs === 6 ? "six" : ""}`}
                              >
                                {b.wicket ? "W" : b.runs}
                              </span>
                            ))}
                          </div>
                          <b>{list.reduce((n, x) => n + x.runs, 0)} runs</b>
                        </div>
                      ))}
                    {!currentInnings.length && (
                      <div className="leader-empty">
                        Play has not started yet.
                      </div>
                    )}
                  </div>
                </div>
                <div className="section-head">
                  <div>
                    <span className="eyebrow">THE ACTION</span>
                    <h2>
                      Ball by ball <span className="live-mini">LIVE</span>
                    </h2>
                  </div>
                  <span className="muted small">Newest first</span>
                </div>
                <div className="feed">
                  {commentary.length ? (
                    commentary.map((c) => (
                      <article className="delivery" key={c.seq}>
                        <div
                          className={`delivery-icon ${c.wicket ? "out" : c.runs === 4 || c.runs === 6 ? "boundary" : ""}`}
                        >
                          {c.wicket ? "W" : c.runs}
                        </div>
                        <div className="delivery-body">
                          <div className="delivery-title">
                            <b>{c.batter}</b>
                            <span>vs</span>
                            <b>{c.bowler}</b>
                            <small>
                              #{c.seq} · {c.over}.{c.ball}
                              {c.extraType
                                ? ` · ${c.extraType.toUpperCase()}`
                                : ""}
                            </small>
                          </div>
                          <p>{c.text}</p>
                        </div>
                        <span className="delivery-result">
                          {c.wicket
                            ? "OUT"
                            : c.runs === 4
                              ? "FOUR"
                              : c.runs === 6
                                ? "SIX"
                                : c.extraType
                                  ? c.extraType.toUpperCase()
                                  : `+${c.runs}`}
                        </span>
                      </article>
                    ))
                  ) : (
                    <div className="empty big-empty">
                      <Radio size={22} />
                      <b>No ball-by-ball feed for this match</b>
                      <span>
                        {m.status === "UPCOMING"
                          ? `Coverage begins at ${timeIST(m.startTime)}.`
                          : m.id.startsWith("ext:")
                            ? "The live provider does not stream ball-by-ball events for this fixture. The full scorecard, squads and result are on the other tabs — the demo match streams ball-by-ball in real time."
                            : "Waiting for the first delivery."}
                      </span>
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === "scorecard" && (
              <>
                {m.inningsSummaries.length === 0 && balls.length === 0 && (
                  <div className="empty big-empty">
                    <Trophy size={22} />
                    <b>Scorecard will appear when play starts</b>
                    <span>
                      {m.status === "UPCOMING"
                        ? `Match starts ${timeIST(m.startTime)}.`
                        : "No deliveries recorded yet."}
                    </span>
                  </div>
                )}
                {(m.inningsSummaries.length
                  ? m.inningsSummaries
                  : [
                      {
                        inningsNo: 1,
                        battingTeam: m.teamA,
                        bowlingTeam: m.teamB,
                        runs: s.teamAScore || 0,
                        wickets: s.teamAWickets || 0,
                        overs: s.teamAOvers || 0,
                        extras: 0,
                        target: m.target,
                        fallOfWickets: null,
                      },
                    ]
                ).map((inn: any) => (
                  <ScorecardInnings
                    key={inn.inningsNo}
                    inn={inn}
                    battingPlayers={battingPlayers}
                    bowlingPlayers={bowlingPlayers}
                    liveBalls={balls.filter((b) => b.innings === inn.inningsNo)}
                  />
                ))}
              </>
            )}

            {tab === "squads" && (
              <div className="squads-grid">
                {[
                  ["A", squadA, m.teamA],
                  ["B", squadB, m.teamB],
                ].map(([side, squad, name]: any) => (
                  <div className="side-card" key={side}>
                    <div className="side-head">
                      <div>
                        <span className="eyebrow">PLAYING XI</span>
                        <h3>{name}</h3>
                      </div>
                      <span
                        className="flag"
                        style={{
                          background: flagColor(
                            m[side === "A" ? "teamAShort" : "teamBShort"] ||
                              name,
                          ),
                        }}
                      >
                        {(
                          m[side === "A" ? "teamAShort" : "teamBShort"] || name
                        ).slice(0, 3)}
                      </span>
                    </div>
                    {squad.length ? (
                      squad.map((p: any) => (
                        <div className="squad-row" key={p.id}>
                          <span className="squad-num">
                            {p.battingOrder ?? "–"}
                          </span>
                          <div className="squad-name">
                            <b>
                              {p.player.name}
                              {p.player.isCaptain && (
                                <span className="role-badge cap">C</span>
                              )}
                              {p.isOut && p.dismissalText && (
                                <small>{p.dismissalText}</small>
                              )}
                            </b>
                            <small>{p.player.country || ""}</small>
                          </div>
                          <span className={`role-badge ${p.player.role}`}>
                            {ROLE_BADGE[p.player.role]}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="leader-empty">Squad to be announced.</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {tab === "fans" && (
              <div className="fans-grid">
                <div className="feature-card">
                  <span className="feature-label">
                    NEXT OVER · INNINGS {m.innings}
                  </span>
                  <h3>How many runs will they score?</h3>
                  <p>
                    Pick a bucket before the over begins. Nail it for 10 points,
                    or land next door for 3.
                  </p>
                  <div className="bucket-grid">
                    {["0-5", "6-10", "11+"].map((x) => (
                      <button
                        key={x}
                        onClick={() => setPrediction(x)}
                        className={prediction === x ? "chosen" : ""}
                      >
                        <strong>{x}</strong>
                        <small>
                          {x === "0-5"
                            ? "A quiet over"
                            : x === "6-10"
                              ? "Steady scoring"
                              : "Going big"}
                        </small>
                      </button>
                    ))}
                  </div>
                  <button
                    className="primary-btn"
                    onClick={() => predict()}
                    disabled={!user}
                  >
                    {user ? "Lock my prediction" : "Sign in to predict"}{" "}
                    <ChevronRight size={16} />
                  </button>
                  <Leaderboard rows={leaderboard} />
                </div>
                <div className="chat-box">
                  <div className="side-head">
                    <div>
                      <span className="eyebrow">THE STANDS</span>
                      <h3>Fan zone</h3>
                    </div>
                    <span className="live-mini">LIVE CHAT</span>
                  </div>
                  <div className="chat-messages">
                    {chat.length ? (
                      chat.map((mm) => (
                        <div className="chat-message" key={mm.id}>
                          <span className="avatar">
                            {(mm.user?.name || "F").slice(0, 1).toUpperCase()}
                          </span>
                          <div>
                            <b>{mm.user?.name || "Fan"}</b>
                            <p>{mm.text}</p>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="empty">
                        <MessageCircle size={20} />
                        <b>It's quiet in the stands</b>
                        <span>Be the first to start the conversation.</span>
                      </div>
                    )}
                  </div>
                  <form className="chat-form" onSubmit={sendChat}>
                    <input
                      value={chatText}
                      onChange={(e) => setChatText(e.target.value)}
                      placeholder={
                        user
                          ? "Say something about the match…"
                          : "Sign in to join the chat"
                      }
                      disabled={!user}
                      maxLength={500}
                    />
                    <button
                      disabled={!user || !chatText.trim()}
                      aria-label="Send message"
                    >
                      <Send size={17} />
                    </button>
                  </form>
                  <small className="fineprint">
                    Be kind. 5 messages per 10 seconds. Community moderation is
                    on.
                  </small>
                </div>
              </div>
            )}
          </div>
        </>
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

function groupOvers(balls: BallDTO[]): [number, BallDTO[]][] {
  const map = new Map<number, BallDTO[]>();
  for (const b of balls) {
    if (!map.has(b.over)) map.set(b.over, []);
    map.get(b.over)!.push(b);
  }
  return [...map.entries()].sort((a, b) => b[0] - a[0]);
}

function ScorecardInnings({
  inn,
  battingPlayers,
  bowlingPlayers,
  liveBalls,
}: {
  inn: any;
  battingPlayers: PlayerLike[];
  bowlingPlayers: PlayerLike[];
  liveBalls: BallDTO[];
}) {
  // Merge DB squad stats with live ball log when a summary row is absent (live innings).
  const batRows = battingPlayers.filter(
    (p) =>
      p.runs > 0 ||
      p.ballsFaced > 0 ||
      liveBalls.some((b) => b.batter === (p.player.shortName || p.player.name)),
  );
  const bowlRows = bowlingPlayers.filter(
    (p) =>
      p.oversBowled > 0 ||
      liveBalls.some((b) => b.bowler === (p.player.shortName || p.player.name)),
  );
  const liveBat = new Map<
    string,
    {
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      out: boolean;
      dismissal: string | null;
    }
  >();
  const liveBowl = new Map<
    string,
    { balls: number; runs: number; wickets: number; dots: number }
  >();
  for (const b of liveBalls) {
    const key = b.batter;
    const bat = liveBat.get(key) || {
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      dismissal: null,
    };
    if (!b.extraType) {
      bat.balls += 1;
      bat.runs += b.batterRuns;
      if (b.batterRuns === 4) bat.fours += 1;
      if (b.batterRuns === 6) bat.sixes += 1;
    }
    if (b.wicket && !bat.out) {
      bat.out = true;
      bat.dismissal = b.wicketType || "out";
    }
    liveBat.set(key, bat);
    const bw = liveBowl.get(b.bowler) || {
      balls: 0,
      runs: 0,
      wickets: 0,
      dots: 0,
    };
    if (b.legal) {
      bw.balls += 1;
      if (b.runs === 0) bw.dots += 1;
    }
    bw.runs += b.runs;
    if (b.wicket) bw.wickets += 1;
    liveBowl.set(b.bowler, bw);
  }
  const totalRuns = inn.runs ?? liveBalls.reduce((n, b) => n + b.runs, 0);
  const totalWkts = inn.wickets ?? liveBalls.filter((b) => b.wicket).length;
  const legal = liveBalls.filter((b) => b.legal).length;
  const overs = inn.overs ?? Math.floor(legal / 6) + (legal % 6) / 10;
  return (
    <div className="side-card scorecard-block">
      <div className="side-head">
        <div>
          <span className="eyebrow">INNINGS {inn.inningsNo}</span>
          <h3>{inn.battingTeam}</h3>
        </div>
        <strong className="inn-total">
          {totalRuns}/{totalWkts} <small>({oversText(overs)})</small>
        </strong>
      </div>
      <table className="score-table">
        <thead>
          <tr>
            <th>Batter</th>
            <th>R</th>
            <th>B</th>
            <th>4s</th>
            <th>6s</th>
            <th>SR</th>
          </tr>
        </thead>
        <tbody>
          {(batRows.length ? batRows : []).map((p) => {
            const name = p.player.shortName || p.player.name;
            const live = liveBat.get(name);
            const runs = live ? live.runs : p.runs,
              balls = live ? live.balls : p.ballsFaced,
              fours = live ? live.fours : p.fours,
              sixes = live ? live.sixes : p.sixes;
            return (
              <tr key={p.id} className={p.isOnStrike ? "on-strike" : ""}>
                <td>
                  <b>
                    {name}
                    {p.isOnStrike && <i className="strike-dot" />}
                  </b>
                  {(p.isOut && p.dismissalText) ||
                  (live?.out && live.dismissal) ? (
                    <small className="how-out">
                      {p.isOut && p.dismissalText
                        ? p.dismissalText
                        : (live as any)?.dismissal}
                    </small>
                  ) : (
                    <small>not out</small>
                  )}
                </td>
                <td>{runs}</td>
                <td>{balls}</td>
                <td>{fours}</td>
                <td>{sixes}</td>
                <td>{balls ? ((runs / balls) * 100).toFixed(1) : "—"}</td>
              </tr>
            );
          })}
          {!batRows.length && (
            <tr>
              <td colSpan={6} className="muted">
                Yet to bat.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="extras-row">
        <span>Extras</span>
        <b>{inn.extras || 0}</b>
      </div>
      {inn.fallOfWickets && (
        <div className="fow-row">
          <span>Fall of wickets</span>
          <p>{inn.fallOfWickets}</p>
        </div>
      )}
      <table className="score-table bowl">
        <thead>
          <tr>
            <th>Bowler</th>
            <th>O</th>
            <th>R</th>
            <th>W</th>
            <th>Econ</th>
            <th>Dots</th>
          </tr>
        </thead>
        <tbody>
          {(bowlRows.length ? bowlRows : []).map((p) => {
            const name = p.player.shortName || p.player.name;
            const live = liveBowl.get(name);
            const balls = live
              ? live.balls
              : Math.round((p.oversBowled || 0) * 6);
            const runs = live ? live.runs : p.runsConceded,
              wickets = live ? live.wickets : p.wickets;
            return (
              <tr key={p.id}>
                <td>
                  <b>{name}</b>
                </td>
                <td>{oversText(balls / 6)}</td>
                <td>{runs}</td>
                <td>{wickets}</td>
                <td>{balls ? (runs / (balls / 6)).toFixed(2) : "—"}</td>
                <td>{live ? live.dots : "—"}</td>
              </tr>
            );
          })}
          {!bowlRows.length && (
            <tr>
              <td colSpan={6} className="muted">
                Yet to bowl.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
type PlayerLike = any;

function Leaderboard({ rows }: { rows: any[] }) {
  return (
    <div className="side-card leaderboard">
      <div className="side-head">
        <div>
          <span className="eyebrow">FAN POWER</span>
          <h3>Leaderboard</h3>
        </div>
        <Trophy size={17} />
      </div>
      {rows.length ? (
        rows.slice(0, 5).map((r, i) => (
          <div className="rank-row" key={r.user?.id || i}>
            <span className={`rank ${i === 0 ? "gold" : ""}`}>
              {String(i + 1).padStart(2, "0")}
            </span>
            <b>{r.user?.name || "Fan"}</b>
            <strong>
              {r.points ?? r._sum?.points ?? 0} <small>PTS</small>
            </strong>
          </div>
        ))
      ) : (
        <div className="leader-empty">
          No scores yet. Make the first prediction!
        </div>
      )}
    </div>
  );
}
