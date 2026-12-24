import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FormDrawer,
} from "./AdminControls";
import { IconEdit, IconEye, IconShieldLock } from "../icons/StitchIcons";
import { unifiedElectionApi, type UnifiedEvent } from "../../services/unified-election";
import { useGetEventsQuery } from "../../store/api";

function formatEventDateTime(iso?: string | null): string {
  if (!iso) return "Not set";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Not set";
  return d.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function toDateTimeLocalValue(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function eventStatusLabel(status: string): string {
  if (status === "DRAFT") return "Upcoming";
  if (status === "ACTIVE") return "Active";
  if (status === "COMPLETED") return "Completed";
  if (status === "ARCHIVED") return "Archived";
  return status;
}

function eventStatusClass(status: string): string {
  if (status === "ACTIVE") return "is-active";
  if (status === "DRAFT") return "is-pending";
  return "is-archived";
}

function isEventOpenForOtp(ev: UnifiedEvent): boolean {
  if (ev.status !== "DRAFT" && ev.status !== "ACTIVE") return false;
  if (ev.endDate && new Date(ev.endDate).getTime() <= Date.now()) return false;
  return true;
}

export function EventManagementSection({
  canWrite,
  onEventsChanged,
}: {
  canWrite: boolean;
  onEventsChanged?: () => void;
}) {
  const navigate = useNavigate();
  const { data: events = [], refetch } = useGetEventsQuery();
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [detailEvent, setDetailEvent] = useState<UnifiedEvent | null>(null);
  const [editEvent, setEditEvent] = useState<UnifiedEvent | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editStartDate, setEditStartDate] = useState("");
  const [editEndDate, setEditEndDate] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState<UnifiedEvent | null>(null);

  const otpTargetEvent =
    events.find((ev) => ev.status === "ACTIVE" && isEventOpenForOtp(ev)) ??
    events.find(isEventOpenForOtp) ??
    null;

  function openEdit(ev: UnifiedEvent) {
    setError("");
    setNotice("");
    setEditEvent(ev);
    setEditName(ev.name);
    setEditDescription(ev.description ?? "");
    setEditStartDate(toDateTimeLocalValue(ev.startDate));
    setEditEndDate(toDateTimeLocalValue(ev.endDate));
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editEvent || savingEdit) return;
    if (!editName.trim()) {
      setError("Event name is required.");
      return;
    }
    const startIso = editStartDate ? new Date(editStartDate).toISOString() : null;
    const endIso = editEndDate ? new Date(editEndDate).toISOString() : null;
    if (startIso && endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setError("End Date & Time must be after Start Date & Time.");
      return;
    }

    setSavingEdit(true);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.updateEvent(editEvent.id, {
        name: editName.trim(),
        description: editDescription.trim() || null,
        startDate: startIso,
        endDate: endIso,
      });
      setNotice(`Updated event "${editName.trim()}".`);
      setEditEvent(null);
      await refetch();
      onEventsChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update event");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleStartEvent(ev: UnifiedEvent) {
    if (busyId) return;
    setBusyId(ev.id);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.startEvent(ev.id);
      setNotice(`Started event "${ev.name}". Students can now vote during its scheduled window.`);
      await refetch();
      onEventsChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start event");
    } finally {
      setBusyId("");
    }
  }

  async function handleEndEvent() {
    if (!confirmEnd || busyId) return;
    const target = confirmEnd;
    setConfirmEnd(null);
    setBusyId(target.id);
    setError("");
    setNotice("");
    try {
      const result = await unifiedElectionApi.endEvent(target.id);
      setNotice(
        `Ended event "${target.name}". Status set to Completed and ${result.deletedCodes} OTP code${result.deletedCodes === 1 ? "" : "s"} deleted from MongoDB.`,
      );
      await refetch();
      onEventsChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not end event");
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="cc-content-card" aria-label="Event Management" style={{ padding: 18, marginBottom: 20 }}>
      <div className="cc-list-toolbar" style={{ flexWrap: "wrap", gap: 12 }}>
        <div>
          <h2>Event Management &amp; OTP Lifecycle</h2>
          <p>
            OTP voting codes can be generated for any created Upcoming or Active event and are
            automatically deleted from MongoDB once the event ends.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="cc-secondary"
            disabled={!otpTargetEvent}
            title={
              otpTargetEvent
                ? `Generate OTP voting codes for ${otpTargetEvent.name}`
                : "No open voting event. Create a voting event first."
            }
            onClick={() => {
              if (otpTargetEvent) {
                navigate(`/admin/students?tab=codes&eventId=${encodeURIComponent(otpTargetEvent.id)}`);
              }
            }}
          >
            <IconShieldLock width={16} height={16} />
            <span>Generate OTP Codes</span>
          </button>
          {canWrite && (
            <Link className="cc-primary" to="/admin/unified">
              Create Event
            </Link>
          )}
        </div>
      </div>

      {error && <ErrorState>{error}</ErrorState>}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {events.length === 0 ? (
        <EmptyState>
          No voting events created yet. Create an event before generating OTP voting codes.
        </EmptyState>
      ) : (
        <DataTable label="Voting events and OTP statistics">
          <thead>
            <tr>
              <th style={{ padding: "10px 6px" }}>Event</th>
              <th style={{ padding: "10px 6px" }}>Start / End</th>
              <th style={{ padding: "10px 6px" }}>Status</th>
              <th style={{ padding: "10px 6px" }}>Generated OTP</th>
              <th style={{ padding: "10px 6px" }}>Used OTP</th>
              <th style={{ padding: "10px 6px" }}>Remaining</th>
              <th style={{ padding: "10px 6px", textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {events.map((ev) => {
              const otp = ev.otpStats ?? { totalGenerated: 0, totalUsed: 0, totalRemaining: 0 };
              const canGenerate = isEventOpenForOtp(ev);
              const isClosed = ev.status === "COMPLETED" || ev.status === "ARCHIVED";
              return (
                <tr key={ev.id}>
                  <td style={{ padding: "12px 6px" }}>
                    <strong style={{ display: "block" }}>{ev.name}</strong>
                    <small style={{ color: "#5f6e84", fontSize: 12 }}>
                      {ev.electionMode === "BY_MAJOR" ? "Major" : "Whole"} · {ev.candidateCount} candidates
                    </small>
                  </td>
                  <td className="cc-tabular" style={{ padding: "12px 6px", fontSize: 12.5, color: "#334155" }}>
                    <div>{formatEventDateTime(ev.startDate)}</div>
                    <div style={{ color: "#64748b" }}>{formatEventDateTime(ev.endDate)}</div>
                  </td>
                  <td style={{ padding: "12px 6px" }}>
                    <span className={`cc-badge ${eventStatusClass(ev.status)}`}>
                      <span aria-hidden="true" />
                      {eventStatusLabel(ev.status)}
                    </span>
                  </td>
                  <td className="cc-tabular" style={{ padding: "12px 6px", fontWeight: 600 }}>
                    {otp.totalGenerated}
                  </td>
                  <td className="cc-tabular" style={{ padding: "12px 6px" }}>
                    {otp.totalUsed}
                  </td>
                  <td className="cc-tabular" style={{ padding: "12px 6px" }}>
                    {otp.totalRemaining}
                  </td>
                  <td style={{ padding: "12px 6px", textAlign: "right" }}>
                    <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="cc-secondary"
                        style={{ minHeight: 32, padding: "0 10px", fontSize: 12 }}
                        onClick={() => setDetailEvent(ev)}
                      >
                        <IconEye width={14} height={14} />
                        <span>Details</span>
                      </button>
                      {canWrite && !isClosed && (
                        <button
                          type="button"
                          className="cc-secondary"
                          style={{ minHeight: 32, padding: "0 10px", fontSize: 12 }}
                          onClick={() => openEdit(ev)}
                        >
                          <IconEdit width={14} height={14} />
                          <span>Edit</span>
                        </button>
                      )}
                      {canWrite && ev.status === "DRAFT" && (
                        <button
                          type="button"
                          className="cc-primary"
                          style={{ minHeight: 32, padding: "0 10px", fontSize: 12 }}
                          disabled={busyId === ev.id}
                          onClick={() => void handleStartEvent(ev)}
                        >
                          {busyId === ev.id ? "Starting…" : "Start Event"}
                        </button>
                      )}
                      {canGenerate && (
                        <button
                          type="button"
                          className="cc-secondary"
                          style={{ minHeight: 32, padding: "0 10px", fontSize: 12 }}
                          onClick={() =>
                            navigate(`/admin/students?tab=codes&eventId=${encodeURIComponent(ev.id)}`)
                          }
                        >
                          OTP Codes
                        </button>
                      )}
                      {canWrite && !isClosed && (
                        <button
                          type="button"
                          className="cc-secondary"
                          style={{ minHeight: 32, padding: "0 10px", fontSize: 12, color: "#ba1a1a" }}
                          disabled={busyId === ev.id}
                          onClick={() => setConfirmEnd(ev)}
                        >
                          End Event
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}

      {detailEvent && (
        <FormDrawer title="Event Details & OTP Stats" onClose={() => setDetailEvent(null)}>
          <div className="cc-dashboard-detail">
            <h3 style={{ margin: 0 }}>{detailEvent.name}</h3>
            <span className={`cc-badge ${eventStatusClass(detailEvent.status)}`}>
              <span aria-hidden="true" />
              {eventStatusLabel(detailEvent.status)}
            </span>
            <p style={{ margin: 0, fontSize: 13.5, color: "#475569", lineHeight: 1.6 }}>
              {detailEvent.description || "No description provided."}
            </p>
            <dl>
              <dt>Start Date &amp; Time</dt>
              <dd>{formatEventDateTime(detailEvent.startDate)}</dd>
              <dt>End Date &amp; Time</dt>
              <dd>{formatEventDateTime(detailEvent.endDate)}</dd>
              <dt>Mode</dt>
              <dd>{detailEvent.electionMode === "BY_MAJOR" ? "By Major" : "The Whole"}</dd>
              <dt>Candidates</dt>
              <dd>{detailEvent.candidateCount}</dd>
              <dt>Generated OTP Codes</dt>
              <dd className="cc-tabular">{detailEvent.otpStats?.totalGenerated ?? 0}</dd>
              <dt>Used OTP Codes</dt>
              <dd className="cc-tabular">{detailEvent.otpStats?.totalUsed ?? 0}</dd>
              <dt>Remaining OTP Codes</dt>
              <dd className="cc-tabular">{detailEvent.otpStats?.totalRemaining ?? 0}</dd>
            </dl>
            <div className="cc-dashboard-actions">
              <button
                type="button"
                className="cc-primary"
                disabled={!isEventOpenForOtp(detailEvent)}
                onClick={() =>
                  navigate(`/admin/students?tab=codes&eventId=${encodeURIComponent(detailEvent.id)}`)
                }
              >
                Manage OTP Codes
              </button>
              <Link className="cc-secondary" to="/admin/unified">
                Open Voting Events
              </Link>
            </div>
          </div>
        </FormDrawer>
      )}

      {editEvent && (
        <FormDrawer title="Edit Event Schedule" onClose={() => setEditEvent(null)}>
          <form className="st-drawer-form" onSubmit={(e) => void handleSaveEdit(e)}>
            <label>
              Event Name
              <input
                required
                maxLength={255}
                value={editName}
                onChange={(e) => setEditName(e.currentTarget.value)}
              />
            </label>
            <label>
              Description
              <textarea
                maxLength={10000}
                value={editDescription}
                onChange={(e) => setEditDescription(e.currentTarget.value)}
              />
            </label>
            <label>
              Start Date &amp; Time
              <input
                type="datetime-local"
                value={editStartDate}
                onChange={(e) => setEditStartDate(e.currentTarget.value)}
              />
            </label>
            <label>
              End Date &amp; Time
              <input
                type="datetime-local"
                value={editEndDate}
                onChange={(e) => setEditEndDate(e.currentTarget.value)}
              />
            </label>
            <div className="st-grid-2">
              <button className="cc-secondary" type="button" onClick={() => setEditEvent(null)}>
                Cancel
              </button>
              <button className="cc-primary" type="submit" disabled={savingEdit}>
                {savingEdit ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </form>
        </FormDrawer>
      )}

      {confirmEnd && (
        <ConfirmDialog
          title="End voting event"
          onCancel={() => setConfirmEnd(null)}
          onConfirm={() => void handleEndEvent()}
        >
          End <strong>{confirmEnd.name}</strong> now? Its status will change to{" "}
          <strong>Completed</strong>, active sessions for this event will close, and all OTP voting
          codes belonging to this event will be immediately invalidated and deleted from MongoDB.
          Student records, candidate records, event records, and voting history will be preserved.
        </ConfirmDialog>
      )}
    </section>
  );
}
