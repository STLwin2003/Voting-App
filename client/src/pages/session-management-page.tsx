import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  createSession,
  getSession,
  listSessionEvents,
  listSessions,
  runSessionAction,
  updateSession,
} from "../services/sessions";
import type {
  SessionEvent,
  SessionInput,
  SessionStatus,
  SessionType,
  VotingSession,
} from "../types/sessions";

const pageSize = 10;
const types: SessionType[] = ["ROUND_1", "ROUND_2", "TIE_BREAK"];
const statuses: SessionStatus[] = ["DRAFT", "READY", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED"];
type SessionForm = { eventId: string; name: string; type: SessionType; durationSeconds: string; sourceRoundOneSessionId: string };
const emptyForm: SessionForm = { eventId: "", name: "", type: "ROUND_1", durationSeconds: "300", sourceRoundOneSessionId: "" };

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed";
}

function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.ceil(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}h ${minutes}m ${seconds}s`
    : minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export function SessionManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <SessionManagementContent />;
}

function SessionManagementContent() {
  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [sourceSessions, setSourceSessions] = useState<VotingSession[]>([]);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [sessions, setSessions] = useState<VotingSession[]>([]);
  const [selectedSession, setSelectedSession] = useState<VotingSession | undefined>();
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [type, setType] = useState<"all" | SessionType>("all");
  const [status, setStatus] = useState<"all" | SessionStatus>("all");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pendingAction, setPendingAction] = useState("");
  const actionGuard = useRef(false);
  const [error, setError] = useState("");
  const [eventsError, setEventsError] = useState("");
  const [refreshCount, setRefreshCount] = useState(0);
  const [editingId, setEditingId] = useState<string | undefined>();
  const [form, setForm] = useState<SessionForm>(emptyForm);

  useEffect(() => {
    let current = true;
    void listSessionEvents()
      .then((result) => { if (current) setEvents(result); })
      .catch((cause: unknown) => { if (current) setEventsError(getErrorMessage(cause)); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    void listSessions({ page, pageSize, search, type, status })
      .then((result) => {
        if (!current) return;
        setSessions(result.sessions);
        setTotal(result.pagination.total);
        setTotalPages(result.pagination.totalPages);
        setError("");
        setSelectedSession((selected) => selected
          ? result.sessions.find((session) => session.id === selected.id) ?? selected
          : undefined);
      })
      .catch((cause: unknown) => { if (current) setError(getErrorMessage(cause)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [page, search, type, status, refreshCount]);

  useEffect(() => {
    if (form.type !== "ROUND_2" || !form.eventId) {
      return;
    }
    let current = true;
    void (async () => {
      try {
        const firstPage = await listSessions({
          page: 1, pageSize: 100, search: "", type: "ROUND_1", status: "COMPLETED", eventId: form.eventId,
        });
        const results = [...firstPage.sessions];
        for (let nextPage = 2; nextPage <= firstPage.pagination.totalPages; nextPage += 1) {
          const next = await listSessions({
            page: nextPage, pageSize: 100, search: "", type: "ROUND_1", status: "COMPLETED", eventId: form.eventId,
          });
          results.push(...next.sessions);
        }
        if (current) setSourceSessions(results);
      } catch (cause: unknown) {
        if (current) setSourceError(getErrorMessage(cause));
      } finally {
        if (current) setSourceLoading(false);
      }
    })();
    return () => { current = false; };
  }, [form.type, form.eventId]);

  function resetForm() {
    setEditingId(undefined);
    setForm(emptyForm);
    setSourceSessions([]);
    setSourceError("");
    setSourceLoading(false);
  }

  function startEditing(session: VotingSession) {
    setEditingId(session.id);
    setSourceLoading(session.type === "ROUND_2");
    setSourceError("");
    setForm({
      eventId: session.eventId,
      name: session.name,
      type: session.type,
      durationSeconds: String(session.durationSeconds),
      sourceRoundOneSessionId: session.sourceRoundOneSessionId ?? "",
    });
    setError("");
  }

  async function saveSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const durationSeconds = Number(form.durationSeconds);
    if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 43_200) {
      setError("Duration must be a whole number from 1 to 43,200 seconds.");
      return;
    }
    const input: SessionInput = {
      eventId: form.eventId,
      name: form.name.trim(),
      type: form.type,
      durationSeconds,
      ...(form.type === "ROUND_2" && form.sourceRoundOneSessionId
        ? { sourceRoundOneSessionId: form.sourceRoundOneSessionId }
        : {}),
    };
    setSaving(true);
    setLoading(true);
    try {
      const result = editingId
        ? await updateSession(editingId, input)
        : await createSession(input);
      setSelectedSession(result);
      resetForm();
      setRefreshCount((value) => value + 1);
    } catch (cause: unknown) {
      setError(getErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  async function selectSession(id: string) {
    setError("");
    try {
      setSelectedSession(await getSession(id));
    } catch (cause: unknown) {
      setError(getErrorMessage(cause));
    }
  }

  async function act(session: VotingSession, action: "ready" | "start" | "pause" | "resume" | "complete" | "cancel") {
    if (actionGuard.current) return;
    actionGuard.current = true;
    if (["start", "complete", "cancel"].includes(action) &&
        !window.confirm(`${action[0]?.toUpperCase()}${action.slice(1)} session “${session.name}”?`)) {
      actionGuard.current = false;
      return;
    }
    setPendingAction(session.id);
    setError("");
    setLoading(true);
    try {
      const updated = await runSessionAction(session.id, action);
      setSelectedSession(updated);
      setRefreshCount((value) => value + 1);
    } catch (cause: unknown) {
      setError(getErrorMessage(cause));
      try { setSelectedSession(await getSession(session.id)); } catch { /* Keep the action error visible. */ }
      setRefreshCount((value) => value + 1);
    } finally {
      actionGuard.current = false;
      setPendingAction("");
      setLoading(false);
    }
  }

  function applyFilter<T extends string>(setter: (value: T) => void, value: T) {
    setter(value);
    setPage(1);
    setLoading(true);
  }

  return (
    <main className="admin-page">
      <header className="admin-topbar">
        <Link className="admin-brand" to="/"><span className="brand-mark" aria-hidden="true">C</span>Campus Crown</Link>
        <nav className="admin-nav" aria-label="Administration">
          <Link to="/admin/majors">Majors</Link>
          <Link to="/admin/contestants">Contestants</Link>
          <Link aria-current="page" to="/admin/sessions">Sessions</Link>
          <Link to="/admin/results">Results</Link>
          <Link to="/admin/tie-breaks">Tie-breaks</Link>
        </nav>
      </header>

      <section className="admin-content" aria-labelledby="sessions-heading">
        <Link className="admin-back" to="/">← Back to home</Link>
        <p className="auth-kicker">ELECTION CONTROL</p>
        <h1 id="sessions-heading">Voting sessions</h1>
        <p className="admin-description">Configure and manage session lifecycle. Voting is not available here.</p>

        {error && <p className="auth-message error-text" role="alert">{error}</p>}

        <section className="admin-panel" aria-labelledby="session-form-heading">
          <h2 id="session-form-heading">{editingId ? "Edit session" : "Create session"}</h2>
          {eventsError && <p className="auth-message error-text" role="alert">{eventsError}</p>}
          {events.length === 0 && <p className="admin-state">No events are available. Create an event before configuring a session.</p>}
          <form className="major-form" onSubmit={(event) => void saveSession(event)}>
            <label>Event
              <select required value={form.eventId} onChange={(event) => {
                setSourceSessions([]);
                setSourceError("");
                setSourceLoading(form.type === "ROUND_2");
                setForm({ ...form, eventId: event.currentTarget.value, sourceRoundOneSessionId: "" });
              }}>
                <option value="">Choose an event</option>
                {events.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.status})</option>)}
              </select>
            </label>
            <label>Session name
              <input maxLength={255} required value={form.name} onChange={(event) => setForm({ ...form, name: event.currentTarget.value })} />
            </label>
            <label>Type
              <select value={form.type} onChange={(event) => {
                const nextType = event.currentTarget.value as SessionType;
                setSourceSessions([]);
                setSourceError("");
                setSourceLoading(nextType === "ROUND_2" && Boolean(form.eventId));
                setForm({ ...form, type: nextType, sourceRoundOneSessionId: "" });
              }}>
                {types.filter((item) => item !== "TIE_BREAK" || editingId !== undefined).map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
              </select>
            </label>
            {form.type === "ROUND_2" && <label>Completed Round 1 source session
              <select required disabled={saving || sourceLoading || !form.eventId} value={form.sourceRoundOneSessionId}
                onChange={(event) => setForm({ ...form, sourceRoundOneSessionId: event.currentTarget.value })}>
                <option value="">Choose a source session</option>
                {sourceSessions.map((session) => <option key={session.id} value={session.id}>{session.name} · {session.eventName} · {session.id.slice(0, 8)}</option>)}
              </select>
              {sourceLoading && <span className="contestant-help">Loading completed Round 1 sessions…</span>}
              {sourceError && <span className="auth-message error-text" role="alert">{sourceError}</span>}
              {!sourceLoading && !sourceError && sourceSessions.length === 0 && <span className="contestant-help">No completed Round 1 sessions are available for this event.</span>}
            </label>}
            <label>Duration (seconds, max 43,200)
              <input max={43_200} min={1} required type="number" value={form.durationSeconds} onChange={(event) => setForm({ ...form, durationSeconds: event.currentTarget.value })} />
            </label>
            <div className="major-form-actions">
              <button className="auth-submit" disabled={saving || events.length === 0} type="submit">{saving ? "Saving…" : editingId ? "Save changes" : "Create draft"}</button>
              {editingId && <button className="admin-secondary-button" onClick={resetForm} type="button">Discard changes</button>}
            </div>
          </form>
          <p className="contestant-help">Creating or preparing a session does not start its timer. Maximum duration is 12 hours.</p>
        </section>

        <section className="admin-panel" aria-labelledby="session-list-heading">
          <div className="admin-list-heading">
            <div><h2 id="session-list-heading">Sessions</h2><p>{total} {total === 1 ? "session" : "sessions"}</p></div>
            <button className="admin-secondary-button" disabled={loading} onClick={() => { setLoading(true); setRefreshCount((value) => value + 1); }} type="button">Refresh</button>
            <form className="major-search" role="search" onSubmit={(event) => { event.preventDefault(); setSearch(searchInput.trim()); setPage(1); setLoading(true); }}>
              <label className="visually-hidden" htmlFor="session-search">Search sessions</label>
              <input id="session-search" maxLength={100} placeholder="Search session or event" value={searchInput} onChange={(event) => setSearchInput(event.currentTarget.value)} />
              <button className="admin-secondary-button" type="submit">Search</button>
            </form>
            <label>Type
              <select value={type} onChange={(event) => applyFilter(setType, event.currentTarget.value as "all" | SessionType)}>
                <option value="all">All</option>{types.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
              </select>
            </label>
            <label>Status
              <select value={status} onChange={(event) => applyFilter(setStatus, event.currentTarget.value as "all" | SessionStatus)}>
                <option value="all">All</option>{statuses.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
          </div>
          {loading ? <p className="admin-state" role="status">Loading sessions…</p> : sessions.length === 0 ? <p className="admin-state">No sessions found.</p> : (
            <div className="major-table-wrap">
              <table className="major-table">
                <thead><tr><th>Session</th><th>Event</th><th>Type</th><th>Duration</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>{sessions.map((session) => <tr key={session.id}>
                  <td><button className="admin-link-button" onClick={() => void selectSession(session.id)} type="button">{session.name}</button></td>
                  <td>{session.eventName}</td><td>{session.type.replaceAll("_", " ")}</td>
                  <td>{formatDuration(session.durationSeconds * 1000)}</td><td>{session.status}</td>
                  <td><div className="session-actions">
                    {session.status === "DRAFT" && <button className="admin-secondary-button" disabled={pendingAction !== ""} onClick={() => void act(session, "ready")} type="button">Prepare</button>}
                    {(session.status === "DRAFT" || session.status === "READY") && session.type !== "TIE_BREAK" && <button className="admin-secondary-button" disabled={pendingAction !== ""} onClick={() => startEditing(session)} type="button">Edit</button>}
                    {(session.status === "DRAFT" || session.status === "READY" || session.status === "PAUSED") && <button className="admin-secondary-button" disabled={pendingAction !== ""} onClick={() => void act(session, "cancel")} type="button">Cancel</button>}
                    {session.status === "READY" && <button className="auth-submit" disabled={pendingAction !== "" || Boolean(session.roundTwoStartIssue)} title={session.roundTwoStartIssue ?? undefined} onClick={() => void act(session, "start")} type="button">Start</button>}
                    {session.status === "RUNNING" && <><button className="admin-secondary-button" disabled={pendingAction !== ""} onClick={() => void act(session, "pause")} type="button">Pause</button><button className="auth-submit" disabled={pendingAction !== ""} onClick={() => void act(session, "complete")} type="button">Complete</button></>}
                    {session.status === "PAUSED" && <button className="auth-submit" disabled={pendingAction !== ""} onClick={() => void act(session, "resume")} type="button">Resume</button>}
                  </div></td>
                </tr>)}</tbody>
              </table>
            </div>
          )}
          <footer className="major-pagination"><span>Page {totalPages === 0 ? 0 : page} of {totalPages}</span><div>
            <button className="admin-secondary-button" disabled={page <= 1 || loading} onClick={() => { setLoading(true); setPage((value) => value - 1); }} type="button">Previous</button>
            <button className="admin-secondary-button" disabled={page >= totalPages || loading} onClick={() => { setLoading(true); setPage((value) => value + 1); }} type="button">Next</button>
          </div></footer>
        </section>

        {selectedSession && <section className="admin-panel" aria-labelledby="session-details-heading">
          <h2 id="session-details-heading">Session details</h2>
          <dl className="session-details">
            <dt>Name</dt><dd>{selectedSession.name}</dd><dt>Event</dt><dd>{selectedSession.eventName}</dd>
            <dt>Type and status</dt><dd>{selectedSession.type.replaceAll("_", " ")} · {selectedSession.status}</dd>
            {selectedSession.type === "ROUND_2" && <><dt>Round 1 source</dt><dd>{selectedSession.sourceRoundOneSessionName
              ? `${selectedSession.sourceRoundOneSessionName} · ${selectedSession.sourceRoundOneSessionId}`
              : "No source assigned"}</dd>
              {selectedSession.roundTwoStartIssue && <><dt>Start requirements</dt><dd role="status">{selectedSession.roundTwoStartIssue}</dd></>}</>}
            <dt>Configured duration</dt><dd>{formatDuration(selectedSession.durationSeconds * 1000)}</dd>
            <dt>Remaining</dt><dd>{formatDuration(selectedSession.remainingMs)}{selectedSession.status === "RUNNING" && selectedSession.deadlineAt ? ` · deadline ${new Date(selectedSession.deadlineAt).toLocaleString()}` : ""}</dd>
            <dt>Started</dt><dd>{selectedSession.startedAt ? new Date(selectedSession.startedAt).toLocaleString() : "Not started"}</dd>
            {selectedSession.pausedAt && <><dt>Paused</dt><dd>{new Date(selectedSession.pausedAt).toLocaleString()}</dd></>}
            {selectedSession.completedAt && <><dt>Completed</dt><dd>{new Date(selectedSession.completedAt).toLocaleString()}</dd></>}
            {selectedSession.cancelledAt && <><dt>Cancelled</dt><dd>{new Date(selectedSession.cancelledAt).toLocaleString()}</dd></>}
          </dl>
        </section>}
      </section>
    </main>
  );
}
