import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FormDrawer, LoadingState, StatusBadge } from "../components/admin/AdminControls";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { getEvent, listEvents, saveEvent, setEventStatus } from "../services/events";
import type { EventDetail, EventStatus, ManagedEvent } from "../types/events";
import "./event-management-page.css";

const statuses: EventStatus[] = ["DRAFT", "ACTIVE", "COMPLETED", "ARCHIVED"];
const pageSize = 10;
const errorText = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed";
type Drawer = { mode: "create" } | { mode: "edit" | "details"; event: ManagedEvent };
type Transition = { event: ManagedEvent; status: EventStatus };

export function EventManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <EventManagementContent />;
}

function EventManagementContent() {
  const [rows, setRows] = useState<ManagedEvent[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [status, setStatus] = useState<"all" | EventStatus>("all");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [confirmation, setConfirmation] = useState<Transition | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [formError, setFormError] = useState("");
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [reload, setReload] = useState(0);
  const detailId = drawer?.mode === "details" ? drawer.event.id : undefined;

  useEffect(() => {
    let current = true;
    void listEvents({ page, pageSize, search, status }).then((result) => {
      if (!current) return;
      const lastPage = Math.max(1, result.pagination.totalPages);
      if (page > lastPage) { setPage(lastPage); return; }
      setRows(result.events);
      setTotal(result.pagination.total);
      setPages(result.pagination.totalPages);
      setError("");
    }).catch((cause: unknown) => { if (current) setError(errorText(cause)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [page, search, status, reload]);

  useEffect(() => {
    if (!detailId) return;
    let current = true;
    void getEvent(detailId).then((result) => { if (current) setDetail(result); })
      .catch((cause: unknown) => { if (current) setDetailError(errorText(cause)); });
    return () => { current = false; };
  }, [detailId]);

  function openForm(event?: ManagedEvent) {
    setName(event?.name ?? "");
    setDescription(event?.description ?? "");
    setFormError("");
    setMessage("");
    setDrawer(event ? { mode: "edit", event } : { mode: "create" });
  }

  function openDetails(event: ManagedEvent) {
    setDetail(null);
    setDetailError("");
    setDrawer({ mode: "details", event });
  }

  function refresh() {
    setLoading(true);
    setReload((value) => value + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!drawer || drawer.mode === "details") return;
    const id = drawer.mode === "edit" ? drawer.event.id : undefined;
    setSaving(true);
    setFormError("");
    try {
      await saveEvent({ name, description: description.trim() || null }, id);
      setMessage(id ? "Event updated." : "Event created.");
      setDrawer(null);
      setPage(1);
      refresh();
    } catch (cause) {
      setFormError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus() {
    if (!confirmation || saving) return;
    const { event, status: next } = confirmation;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await setEventStatus(event.id, next);
      setMessage(`Event ${next.toLowerCase()}.`);
      setConfirmation(null);
      refresh();
    } catch (cause) {
      setConfirmation(null);
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  function actions(event: ManagedEvent) {
    const request = (next: EventStatus) => setConfirmation({ event, status: next });
    return <div className="cc-row-actions cc-event-actions">
      <button className="cc-text-button" type="button" onClick={() => openDetails(event)}>Details</button>
      <button className="cc-text-button" type="button" disabled={saving} onClick={() => openForm(event)}>Edit</button>
      {event.status === "DRAFT" && <button className="cc-text-button" type="button" disabled={saving} onClick={() => request("ACTIVE")}>Activate</button>}
      {event.status === "ACTIVE" && <button className="cc-text-button" type="button" disabled={saving} onClick={() => request("COMPLETED")}>Complete</button>}
      {event.status !== "ARCHIVED" && <button className="cc-text-button" type="button" disabled={saving} onClick={() => request("ARCHIVED")}>Archive</button>}
      {event.status === "ARCHIVED" && event.sessionCount === 0 && <button className="cc-text-button" type="button" disabled={saving} onClick={() => request("ACTIVE")}>Activate</button>}
    </div>;
  }

  const formDrawer = drawer && drawer.mode !== "details";
  const confirmTitle = confirmation?.status === "ARCHIVED" ? "Archive event" :
    confirmation?.status === "COMPLETED" ? "Complete event" : "Activate event";
  return <AdminLayout title="Voting Events">
    <div className="cc-page-heading">
      <div><p className="cc-eyebrow">Election setup</p><h1>Voting Events</h1>
        <p>Manage election events and their associated voting sessions.</p></div>
      <button className="cc-primary" type="button" onClick={() => openForm()}>+ Create event</button>
    </div>
    <section className="cc-content-card cc-events" aria-label="Event management">
      <div className="cc-list-toolbar">
        <div><h2>All events</h2><p>{total} {total === 1 ? "event" : "events"}</p></div>
        <div className="cc-toolbar-controls">
          <form className="cc-search" role="search" onSubmit={(event) => {
            event.preventDefault(); setPage(1); setSearch(searchInput.trim()); refresh();
          }}>
            <label className="visually-hidden" htmlFor="event-search">Search events</label>
            <input id="event-search" maxLength={100} placeholder="Search name or ID" value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)} />
            <button className="cc-secondary" type="submit">Search</button>
          </form>
          <label><span className="visually-hidden">Filter events by status</span>
            <select value={status} onChange={(event) => {
              setStatus(event.target.value as "all" | EventStatus); setPage(1); refresh();
            }}>
              <option value="all">All statuses</option>
              {statuses.map((value) => <option key={value} value={value}>{value.charAt(0) + value.slice(1).toLowerCase()}</option>)}
            </select>
          </label>
        </div>
      </div>
      {message && <p className="cc-feedback" role="status">{message}</p>}
      {error && <ErrorState>{error}</ErrorState>}
      {loading ? <LoadingState>Loading events…</LoadingState> : rows.length === 0 ?
        <EmptyState>No events match these filters.</EmptyState> : <>
          <div className="cc-event-desktop">
            <DataTable label="Voting events">
              <thead><tr><th scope="col">Event</th><th scope="col">Status</th><th scope="col">Sessions</th><th scope="col">Created</th><th scope="col">Actions</th></tr></thead>
              <tbody>{rows.map((event) => <tr key={event.id}>
                <td><strong>{event.name}</strong>{event.description && <p>{event.description}</p>}</td>
                <td><StatusBadge status={event.status} /></td>
                <td><Link className="cc-text-link" to={`/admin/sessions?eventId=${encodeURIComponent(event.id)}`}>
                  {event.sessionCount} sessions</Link><small>{event.runningSessionCount} running</small></td>
                <td>{new Date(event.createdAt).toLocaleDateString()}</td><td>{actions(event)}</td>
              </tr>)}</tbody>
            </DataTable>
          </div>
          <div className="cc-event-mobile">{rows.map((event) => <article className="cc-major-card" key={event.id}>
            <div className="cc-card-top"><StatusBadge status={event.status} /></div>
            <h3>{event.name}</h3>{event.description && <p>{event.description}</p>}
            <Link className="cc-text-link" to={`/admin/sessions?eventId=${encodeURIComponent(event.id)}`}>{event.sessionCount} sessions</Link>
            <small>Created {new Date(event.createdAt).toLocaleDateString()}</small>{actions(event)}
          </article>)}</div>
        </>}
      <footer className="cc-pagination"><span>Page {pages === 0 ? 0 : page} of {pages}</span>
        <div><button className="cc-secondary" type="button" disabled={page <= 1 || loading}
          onClick={() => { setPage((value) => value - 1); refresh(); }}>Previous</button>
          <button className="cc-secondary" type="button" disabled={page >= pages || loading}
            onClick={() => { setPage((value) => value + 1); refresh(); }}>Next</button></div>
      </footer>
    </section>
    {formDrawer && <FormDrawer title={drawer.mode === "edit" ? "Edit event" : "Create event"}
      onClose={() => { if (!saving) setDrawer(null); }}>
      <form className="cc-form" onSubmit={submit}>
        <label>Event name<input required maxLength={255} value={name} onChange={(event) => setName(event.target.value)}
          placeholder="University Election 2026" /></label>
        <label>Description<textarea maxLength={10000} rows={5} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        {formError && <ErrorState>{formError}</ErrorState>}
        <div className="cc-dialog-actions"><button className="cc-secondary" type="button" disabled={saving} onClick={() => setDrawer(null)}>Cancel</button>
          <button className="cc-primary" type="submit" disabled={saving}>{saving ? "Saving…" : drawer.mode === "edit" ? "Save changes" : "Create event"}</button></div>
      </form>
    </FormDrawer>}
    {drawer?.mode === "details" && <FormDrawer title="Event details" onClose={() => setDrawer(null)}>
      {detailError ? <ErrorState>{detailError}</ErrorState> : !detail ? <LoadingState>Loading event details…</LoadingState> :
        <div className="cc-event-detail"><h3>{detail.name}</h3><StatusBadge status={detail.status} />
          <p>{detail.description || "No description provided."}</p>
          <p>Created {new Date(detail.createdAt).toLocaleDateString()}</p>
          <h3>Associated sessions</h3>
          {detail.sessions.length ? <ul>{detail.sessions.map((session) => <li key={session.id}>
            <strong>{session.name}</strong><small>{session.type} · {session.status}</small>
          </li>)}</ul> : <EmptyState>No sessions associated with this event.</EmptyState>}
          <Link className="cc-primary" to={`/admin/sessions?eventId=${encodeURIComponent(detail.id)}`}>Manage associated sessions</Link>
        </div>}
    </FormDrawer>}
    {confirmation && <ConfirmDialog title={confirmTitle} onCancel={() => { if (!saving) setConfirmation(null); }}
      onConfirm={() => void changeStatus()}>
      {confirmTitle} for {confirmation.event.name}? {confirmation.status === "ACTIVE" ?
        "The event will be activated." : "This requires all associated sessions to be completed or cancelled. Voting history will be preserved."}
    </ConfirmDialog>}
  </AdminLayout>;
}
