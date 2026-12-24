import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FormDrawer, LoadingState, StatusBadge } from "../components/admin/AdminControls";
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
import "./session-management-page.css";

const pageSize = 10;
const types: SessionType[] = ["ROUND_1", "ROUND_2", "TIE_BREAK", "ROUND_2_RUNOFF"];
const statuses: SessionStatus[] = ["DRAFT", "READY", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED"];
type SessionForm = { eventId: string; name: string; type: SessionType; durationSeconds: string; sourceRoundOneSessionId: string };
type SessionAction = "ready" | "start" | "pause" | "resume" | "complete" | "cancel";
const emptyForm: SessionForm = { eventId: "", name: "", type: "ROUND_1", durationSeconds: "300", sourceRoundOneSessionId: "" };

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed";
}

function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}h ${minutes}m ${seconds}s`
    : minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function SessionTime({ session }: { session: VotingSession }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (session.status !== "RUNNING" || !session.deadlineAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session.status, session.deadlineAt]);
  const remaining = session.status === "RUNNING" && session.deadlineAt
    ? Math.max(0, new Date(session.deadlineAt).getTime() - now) : session.remainingMs;
  return <span>{formatDuration(remaining)}</span>;
}

export function SessionManagementPage() {
  const [params] = useSearchParams();
  const eventId = params.get("eventId") || undefined;
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <SessionManagementContent key={eventId ?? "all"} eventId={eventId} />;
}

function SessionManagementContent({ eventId }: { eventId: string | undefined }) {
  const [, setSearchParams] = useSearchParams();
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
  const [editingType, setEditingType] = useState<SessionType | undefined>();
  const [originalSourceId, setOriginalSourceId] = useState<string | null>(null);
  const [form, setForm] = useState<SessionForm>(emptyForm);
  const [formOpen, setFormOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState<{ session: VotingSession; action: SessionAction } | null>(null);
  const detailId = detailsOpen ? selectedSession?.id : undefined;

  useEffect(() => {
    let current = true;
    void listSessionEvents()
      .then((result) => { if (current) setEvents(result); })
      .catch((cause: unknown) => { if (current) setEventsError(getErrorMessage(cause)); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (!detailId) return;
    let current = true;
    void getSession(detailId).then((session) => {
      if (current) setSelectedSession(session);
    }).catch(() => { /* The list retains its last successful response. */ });
    return () => { current = false; };
  }, [detailId, refreshCount]);

  useEffect(() => {
    let current = true;
    void listSessions({ page, pageSize, search, type, status, ...(eventId ? { eventId } : {}) })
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
  }, [page, search, type, status, refreshCount, eventId]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") setRefreshCount((value) => value + 1);
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 15000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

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
    setEditingType(undefined);
    setOriginalSourceId(null);
    setForm(emptyForm);
    setSourceSessions([]);
    setSourceError("");
    setSourceLoading(false);
  }

  function startEditing(session: VotingSession) {
    setEditingId(session.id);
    setEditingType(session.type);
    setOriginalSourceId(session.sourceRoundOneSessionId);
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
    setFormError("");
    setDetailsOpen(false);
    setFormOpen(true);
  }

  async function saveSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    const durationSeconds = Number(form.durationSeconds);
    if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 43_200) {
      setFormError("Duration must be a whole number from 1 to 43,200 seconds.");
      return;
    }
    const input: SessionInput = {
      eventId: form.eventId,
      name: form.name.trim(),
      type: form.type,
      durationSeconds,
      ...(form.type === "ROUND_2" && form.sourceRoundOneSessionId &&
        (!editingId || form.sourceRoundOneSessionId !== originalSourceId)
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
      setFormOpen(false);
      setNotice(editingId ? "Session updated." : "Draft session created.");
      setRefreshCount((value) => value + 1);
    } catch (cause: unknown) {
      setFormError(getErrorMessage(cause));
      setLoading(false);
    } finally {
      setSaving(false);
    }
  }

  async function selectSession(id: string) {
    setError("");
    try {
      setSelectedSession(await getSession(id));
      setDetailsOpen(true);
    } catch (cause: unknown) {
      setError(getErrorMessage(cause));
    }
  }

  async function act(session: VotingSession, action: SessionAction) {
    if (actionGuard.current) return;
    actionGuard.current = true;
    setConfirmation(null);
    setPendingAction(session.id);
    setError("");
    setLoading(true);
    try {
      const updated = await runSessionAction(session.id, action);
      setSelectedSession(updated);
      setNotice(`Session ${action === "ready" ? "prepared" : action === "start" ? "started" : action === "pause" ? "paused" : action === "resume" ? "resumed" : action === "complete" ? "completed" : "cancelled"}.`);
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

  function openCreate() {
    resetForm();
    setForm({ ...emptyForm, eventId: events.some((event) => event.id === eventId) ? eventId ?? "" : "" });
    setFormError("");
    setFormOpen(true);
  }

  function clearFilters() {
    setSearchInput(""); setSearch(""); setType("all"); setStatus("all");
    setPage(1); setLoading(true); setSearchParams({});
    setRefreshCount((value) => value + 1);
  }

  function actions(session: VotingSession) {
    const available: Array<[SessionAction, string]> = [];
    if (session.status === "DRAFT") available.push(["ready", "Prepare"]);
    if (session.status === "READY") available.push(["start", "Start"]);
    if (session.status === "RUNNING") available.push(["pause", "Pause"], ["complete", "Complete"]);
    if (session.status === "PAUSED" && session.remainingMs > 0) available.push(["resume", "Resume"]);
    if (["DRAFT", "READY", "PAUSED"].includes(session.status)) available.push(["cancel", "Cancel"]);
    const editable = ["DRAFT", "READY"].includes(session.status) && session.type !== "TIE_BREAK";
    return <div className="cc-row-actions cc-session-actions">
      <button className="cc-text-button" type="button" onClick={() => void selectSession(session.id)}>Details</button>
      {editable && <button className="cc-text-button" type="button" disabled={Boolean(pendingAction)}
        onClick={() => startEditing(session)}>Edit</button>}
      {available.map(([action, label]) => <button key={action} className="cc-text-button" type="button"
        disabled={Boolean(pendingAction) || (action === "start" && Boolean(session.roundTwoStartIssue))}
        title={action === "start" ? session.roundTwoStartIssue ?? undefined : undefined}
        onClick={() => setConfirmation({ session, action })}>{label}</button>)}
    </div>;
  }

  const resultPath = selectedSession?.type === "ROUND_1" ? "/admin/results" :
    selectedSession?.type === "ROUND_2" || selectedSession?.type === "ROUND_2_RUNOFF" ? "/admin/results/round-2" :
    "/admin/tie-breaks";
  const actionLabel = confirmation?.action === "ready" ? "Prepare" :
    confirmation ? confirmation.action.charAt(0).toUpperCase() + confirmation.action.slice(1) : "";

  return <AdminLayout title="Voting Sessions">
    <div className="cc-page-heading">
      <div><p className="cc-eyebrow">Election control</p><h1>Voting Sessions</h1>
        <p>Configure sessions and manage their lifecycle.</p></div>
      <button className="cc-primary" type="button" onClick={openCreate}>+ Create session</button>
    </div>
    <section className="cc-content-card cc-sessions" aria-label="Session management">
      <div className="cc-list-toolbar">
        <div><h2>Sessions</h2><p>{total} {total === 1 ? "session" : "sessions"}</p></div>
        <button className="cc-secondary" type="button" disabled={loading}
          onClick={() => { setLoading(true); setRefreshCount((value) => value + 1); }}>Refresh</button>
      </div>
      <div className="cc-session-filters">
        <form className="cc-search" role="search" onSubmit={(event) => {
          event.preventDefault(); setSearch(searchInput.trim()); setPage(1); setLoading(true);
          setRefreshCount((value) => value + 1);
        }}>
          <label className="visually-hidden" htmlFor="session-search">Search sessions</label>
          <input id="session-search" maxLength={100} placeholder="Search session or event" value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)} />
          <button className="cc-secondary" type="submit">Search</button>
        </form>
        <label>Event<select value={eventId ?? ""} onChange={(event) => {
          setPage(1); setLoading(true);
          setSearchParams(event.target.value ? { eventId: event.target.value } : {});
        }}>
          <option value="">All events</option>
          {eventId && !events.some((item) => item.id === eventId) &&
            <option value={eventId}>{sessions.find((item) => item.eventId === eventId)?.eventName ?? eventId}</option>}
          {events.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Type<select value={type} onChange={(event) => applyFilter(setType, event.target.value as "all" | SessionType)}>
          <option value="all">All types</option>{types.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
        </select></label>
        <label>Status<select value={status} onChange={(event) => applyFilter(setStatus, event.target.value as "all" | SessionStatus)}>
          <option value="all">All statuses</option>{statuses.map((item) => <option key={item} value={item}>{item.charAt(0) + item.slice(1).toLowerCase()}</option>)}
        </select></label>
        <button className="cc-secondary" type="button" onClick={clearFilters}>Clear filters</button>
      </div>
      {eventId && <p className="cc-session-context">Filtered to event {events.find((item) => item.id === eventId)?.name ?? sessions.find((item) => item.eventId === eventId)?.eventName ?? eventId}
        {" · "}<Link to="/admin/events">View events</Link></p>}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}
      {error && <ErrorState>{error}</ErrorState>}
      {loading ? <LoadingState>Loading sessions…</LoadingState> : sessions.length === 0 ?
        <EmptyState>No sessions match these filters.</EmptyState> : <>
          <div className="cc-session-desktop"><DataTable label="Voting sessions">
            <thead><tr><th>Session</th><th>Event</th><th>Type</th><th>Status</th><th>Timing</th><th>Actions</th></tr></thead>
            <tbody>{sessions.map((session) => <tr key={session.id}>
              <td><strong>{session.name}</strong></td><td>{session.eventName}</td>
              <td>{session.type.replaceAll("_", " ")}</td><td><StatusBadge status={session.status} /></td>
              <td>{formatDuration(session.durationSeconds * 1000)}
                {(session.status === "RUNNING" || session.status === "PAUSED") && <small>Remaining <SessionTime session={session} /></small>}
                {session.startedAt && <small>Started {new Date(session.startedAt).toLocaleString()}</small>}
                {session.deadlineAt && <small>Deadline {new Date(session.deadlineAt).toLocaleString()}</small>}
              </td><td>{actions(session)}</td>
            </tr>)}</tbody>
          </DataTable></div>
          <div className="cc-session-mobile">{sessions.map((session) => <article className="cc-major-card" key={session.id}>
            <div className="cc-card-top"><span className="cc-code">{session.type.replaceAll("_", " ")}</span><StatusBadge status={session.status} /></div>
            <h3>{session.name}</h3><p>{session.eventName}</p><p>Duration {formatDuration(session.durationSeconds * 1000)}</p>
            {(session.status === "RUNNING" || session.status === "PAUSED") && <p>Remaining <SessionTime session={session} /></p>}
            {session.startedAt && <small>Started {new Date(session.startedAt).toLocaleString()}</small>}
            {session.deadlineAt && <small>Deadline {new Date(session.deadlineAt).toLocaleString()}</small>}
            {actions(session)}
          </article>)}</div>
        </>}
      <footer className="cc-pagination"><span>Page {totalPages === 0 ? 0 : page} of {totalPages}</span><div>
        <button className="cc-secondary" type="button" disabled={page <= 1 || loading}
          onClick={() => { setLoading(true); setPage((value) => value - 1); }}>Previous</button>
        <button className="cc-secondary" type="button" disabled={page >= totalPages || loading}
          onClick={() => { setLoading(true); setPage((value) => value + 1); }}>Next</button>
      </div></footer>
    </section>
    {formOpen && <FormDrawer title={editingId ? "Edit session" : "Create draft session"}
      onClose={() => { if (!saving) { setFormOpen(false); resetForm(); } }}>
      <form className="cc-form" onSubmit={(event) => void saveSession(event)}>
        {eventsError && <ErrorState>{eventsError}</ErrorState>}
        {!events.length && !eventsError && <EmptyState>No active events are available.</EmptyState>}
        <label>Event<select required value={form.eventId} disabled={editingType === "ROUND_2" || editingType === "ROUND_2_RUNOFF"}
          onChange={(event) => {
            setSourceSessions([]); setSourceError(""); setSourceLoading(form.type === "ROUND_2");
            setForm({ ...form, eventId: event.target.value, sourceRoundOneSessionId: "" });
          }}>
          <option value="">Choose an event</option>
          {form.eventId && !events.some((item) => item.id === form.eventId) && <option value={form.eventId}>{form.eventId}</option>}
          {events.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.status})</option>)}
        </select></label>
        <label>Session name<input required maxLength={255} value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Type<select value={form.type} disabled={editingType === "ROUND_2" || editingType === "ROUND_2_RUNOFF"} onChange={(event) => {
          const nextType = event.target.value as SessionType;
          setSourceSessions([]); setSourceError(""); setSourceLoading(nextType === "ROUND_2" && Boolean(form.eventId));
          setForm({ ...form, type: nextType, sourceRoundOneSessionId: "" });
        }}>
          {types.filter((item) => item === "ROUND_1" || item === "ROUND_2" || item === editingType).map((item) =>
            <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
        </select></label>
        {form.type === "ROUND_2" && <label>Completed Round 1 source
          <select required disabled={saving || sourceLoading || !form.eventId} value={form.sourceRoundOneSessionId}
            onChange={(event) => setForm({ ...form, sourceRoundOneSessionId: event.target.value })}>
            <option value="">Choose a source session</option>
            {sourceSessions.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.eventName}</option>)}
          </select>
          {sourceLoading && <span>Loading source sessions…</span>}
          {sourceError && <ErrorState>{sourceError}</ErrorState>}
          {!sourceLoading && !sourceError && !sourceSessions.length && <span>No completed Round 1 sessions available.</span>}
        </label>}
        <label>Duration (seconds, max 43,200)<input type="number" required min={1} max={43200}
          value={form.durationSeconds} onChange={(event) => setForm({ ...form, durationSeconds: event.target.value })} /></label>
        <p className="cc-session-context">Creating or preparing a session does not start its timer.</p>
        {formError && <ErrorState>{formError}</ErrorState>}
        <div className="cc-dialog-actions"><button className="cc-secondary" type="button" disabled={saving}
          onClick={() => { setFormOpen(false); resetForm(); }}>Cancel</button>
          <button className="cc-primary" type="submit" disabled={saving || !form.eventId}>
            {saving ? "Saving…" : editingId ? "Save changes" : "Create draft"}</button></div>
      </form>
    </FormDrawer>}
    {detailsOpen && selectedSession && <FormDrawer title="Session details" onClose={() => setDetailsOpen(false)}>
      <div className="cc-session-detail">
        <h3>{selectedSession.name}</h3><StatusBadge status={selectedSession.status} />
        <dl>
          <dt>Event</dt><dd>{selectedSession.eventName}</dd>
          <dt>Type</dt><dd>{selectedSession.type.replaceAll("_", " ")}</dd>
          <dt>Duration</dt><dd>{formatDuration(selectedSession.durationSeconds * 1000)}</dd>
          <dt>Remaining</dt><dd><SessionTime session={selectedSession} /></dd>
          {selectedSession.deadlineAt && <><dt>Deadline</dt><dd>{new Date(selectedSession.deadlineAt).toLocaleString()}</dd></>}
          <dt>Started</dt><dd>{selectedSession.startedAt ? new Date(selectedSession.startedAt).toLocaleString() : "Not started"}</dd>
          {selectedSession.pausedAt && <><dt>Paused</dt><dd>{new Date(selectedSession.pausedAt).toLocaleString()}</dd></>}
          {selectedSession.completedAt && <><dt>Completed</dt><dd>{new Date(selectedSession.completedAt).toLocaleString()}</dd></>}
          {selectedSession.cancelledAt && <><dt>Cancelled</dt><dd>{new Date(selectedSession.cancelledAt).toLocaleString()}</dd></>}
          {selectedSession.type === "ROUND_2" && <><dt>Round 1 source</dt><dd>{selectedSession.sourceRoundOneSessionName ?? "No source assigned"}</dd></>}
          {selectedSession.roundTwoStartIssue && <><dt>Start requirements</dt><dd>{selectedSession.roundTwoStartIssue}</dd></>}
        </dl>
        <Link className="cc-text-link" to={`/admin/events`}>View events</Link>
        {selectedSession.status === "COMPLETED" && <Link className="cc-primary" to={resultPath}>View results</Link>}
      </div>
    </FormDrawer>}
    {confirmation && <ConfirmDialog title={`${actionLabel} session`} onCancel={() => setConfirmation(null)}
      onConfirm={() => void act(confirmation.session, confirmation.action)}>
      {actionLabel} “{confirmation.session.name}”?
    </ConfirmDialog>}
  </AdminLayout>;
}
