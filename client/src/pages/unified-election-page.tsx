import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { motion } from "framer-motion";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
import { getCategoryTitles } from "../components/admin/result-utils";
import { CustomSelect } from "../components/ui/CustomSelect";
import { smoothEase } from "../components/motion/motion-constants";
import {
  IconAdd,
  IconBarChart,
  IconCheck,
  IconDelete,
  IconEdit,
  IconEvent,
  IconPauseCircle,
  IconPlayCircle,
  IconReset,
  IconUpload,
} from "../components/icons/StitchIcons";
import { MotionKpiCard } from "../components/motion/MotionPrimitives";
import { useSessionAutoComplete } from "../hooks/use-session-auto-complete";
import { canAdminWrite, getAccessToken, getAuthenticatedUser } from "../services/auth";
import { listManagedMajors } from "../services/majors";
import { listAdminUsers } from "../services/users";
import {
  baseApi,
  useGetControlQuery,
  useGetEventsQuery,
  useGetSessionsQuery,
} from "../store/api";
import { useAppDispatch } from "../store/store";
import {
  unifiedElectionApi,
  type ElectionMode,
  type EventPrimarySession,
  type MajorEventCsvPreview,
  type UnifiedCandidate,
  type UnifiedEvent,
  type UnifiedResultsResponse,
  type UnifiedSession,
  type WholeMajorEntry,
} from "../services/unified-election";
import type { ManagedMajor } from "../types/major-management";
import "./admin-dashboard-page.css";
import "./events-majors-redesign.css";

interface WholeMajorRowState {
  key: string;
  majorId: string;
  kingName: string;
  kingBib: string;
  queenName: string;
  queenBib: string;
}

function makeWholeRow(majorId = ""): WholeMajorRowState {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    majorId,
    kingName: "",
    kingBib: "",
    queenName: "",
    queenBib: "",
  };
}

function normalizeBibInput(raw: string): string {
  return raw.replace(/^#/, "").trim();
}

function formatDuration(seconds: number): string {
  const totalMins = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function formatCountdownMs(ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000));
  const h = String(Math.floor(secs / 3600)).padStart(2, "0");
  const m = String(Math.floor((secs % 3600) / 60)).padStart(2, "0");
  const s = String(secs % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function friendlySessionStatus(status: string): { label: string; className: string } {
  if (status === "RUNNING") return { label: "Live", className: "is-running" };
  if (status === "PAUSED") return { label: "Paused", className: "is-paused" };
  if (status === "COMPLETED") return { label: "Ended", className: "is-active" };
  if (status === "CANCELLED") return { label: "Cancelled", className: "is-archived" };
  return { label: "Ready", className: "is-provisional" };
}

function deriveEventDisplay(
  ev: UnifiedEvent,
  session: EventPrimarySession | null,
): { label: string; className: string; kind: "READY" | "LIVE" | "PAUSED" | "ENDED" } {
  if (session?.status === "RUNNING") {
    return { label: "Live", className: "is-running", kind: "LIVE" };
  }
  if (session?.status === "PAUSED") {
    return { label: "Paused", className: "is-paused", kind: "PAUSED" };
  }
  if (
    ev.status === "COMPLETED" ||
    ev.status === "ARCHIVED" ||
    session?.status === "COMPLETED"
  ) {
    return { label: "Ended", className: "is-archived", kind: "ENDED" };
  }
  return { label: "Ready", className: "is-provisional", kind: "READY" };
}

export function UnifiedElectionPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return (
    <UnifiedElectionContent
      canWrite={canAdminWrite(user)}
      isSuperAdmin={user.role === "SUPER_ADMIN"}
    />
  );
}

function UnifiedElectionContent({
  canWrite,
  isSuperAdmin,
}: {
  canWrite: boolean;
  isSuperAdmin: boolean;
}) {
  const dispatch = useAppDispatch();
  const { data: control } = useGetControlQuery();
  const {
    data: events = [],
    isLoading: eventsLoading,
    error: eventsQueryError,
  } = useGetEventsQuery();
  const { data: sessions = [], isLoading: sessionsLoading } = useGetSessionsQuery();
  const [majors, setMajors] = useState<ManagedMajor[]>([]);
  const [staffDepartments, setStaffDepartments] = useState<string[]>([]);
  const [eventsPage, setEventsPage] = useState(1);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [scopePages, setScopePages] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(Date.now);

  const loading = eventsLoading || sessionsLoading;
  const displayError =
    error ||
    (eventsQueryError && "message" in eventsQueryError && typeof eventsQueryError.message === "string"
      ? eventsQueryError.message
      : eventsQueryError
        ? "Could not load voting events"
        : "");

  function invalidateElectionData() {
    dispatch(
      baseApi.util.invalidateTags(["Control", "Events", "Sessions", "Dashboard", "VoterSessions"]),
    );
  }

  // Event drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [title, setTitle] = useState("");
  const [kingTitle, setKingTitle] = useState("");
  const [queenTitle, setQueenTitle] = useState("");
  const [staffDepartment, setStaffDepartment] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<ElectionMode>("BY_MAJOR");
  const [hours, setHours] = useState("02");
  const [minutes, setMinutes] = useState("00");
  const [savingEvent, setSavingEvent] = useState(false);
  const [editorError, setEditorError] = useState("");

  // CSV state (BY_MAJOR)
  const [stagedCsvBatches, setStagedCsvBatches] = useState<MajorEventCsvPreview[]>([]);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvInputKey, setCsvInputKey] = useState(0);

  // Whole King/Queen entries (WHOLE)
  const [wholeRows, setWholeRows] = useState<WholeMajorRowState[]>([makeWholeRow()]);
  const [wholeRowsLoading, setWholeRowsLoading] = useState(false);

  // Action busy & modals
  const [busyId, setBusyId] = useState("");
  const [rosterEvent, setRosterEvent] = useState<UnifiedEvent | null>(null);
  const [rosterCandidates, setRosterCandidates] = useState<UnifiedCandidate[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);

  const [resultsData, setResultsData] = useState<UnifiedResultsResponse | null>(null);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [confirmingScopeId, setConfirmingScopeId] = useState("");
  const [overrideTarget, setOverrideTarget] = useState<{
    sessionId: string;
    scopeId: string;
    contestantId: string;
    candidateName: string;
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [overriding, setOverriding] = useState(false);

  const [endEventTarget, setEndEventTarget] = useState<{
    ev: UnifiedEvent;
    sessionId: string;
  } | null>(null);
  const [resetTarget, setResetTarget] = useState<{
    ev: UnifiedEvent;
    sessionId: string;
  } | null>(null);
  const [deleteEventTarget, setDeleteEventTarget] = useState<UnifiedEvent | null>(null);
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<UnifiedSession | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);
  const savingEventRef = useRef(false);
  const actionBusyRef = useRef(false);
  const overridingRef = useRef(false);

  const hasRunningSession = useMemo(
    () => sessions.some((s) => s.status === "RUNNING"),
    [sessions],
  );

  useEffect(() => {
    if (!hasRunningSession) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [hasRunningSession]);

  useSessionAutoComplete(sessions, canWrite, (completedSession) => {
    setNotice(`Voting for "${completedSession.eventName}" has ended automatically.`);
    invalidateElectionData();
  });

  useEffect(() => {
    let active = true;
    void listManagedMajors({ page: 1, pageSize: 100, search: "", status: "all" })
      .then((majorRes) => {
        if (active) setMajors(majorRes.majors);
      })
      .catch(() => {
        // Non-blocking for major dropdown options
      });
    void listAdminUsers({ role: "STAFF" })
      .then((rows) => {
        if (!active) return;
        const unique = new Set<string>();
        for (const row of rows) {
          const dept = row.departmentName?.trim();
          if (dept) unique.add(dept);
        }
        setStaffDepartments([...unique].sort((a, b) => a.localeCompare(b)));
      })
      .catch(() => {
        // Non-blocking if staff departments cannot be loaded
      });
    return () => {
      active = false;
    };
  }, []);

  const staffDepartmentOptions = useMemo(() => {
    const set = new Set<string>(staffDepartments);
    const saved = staffDepartment.trim();
    if (saved) set.add(saved);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [staffDepartments, staffDepartment]);

  const activeMajors = useMemo(() => majors.filter((m) => m.isActive), [majors]);

  const primaryByEventId = useMemo(() => {
    const map = new Map<string, EventPrimarySession>();
    for (const ev of events) {
      if (ev.primarySession) {
        map.set(ev.id, ev.primarySession);
        continue;
      }
      const evSessions = sessions.filter((s) => s.eventId === ev.id);
      const picked =
        evSessions.find((s) => s.status === "RUNNING") ??
        evSessions.find((s) => s.status === "PAUSED") ??
        evSessions.find((s) => s.status === "READY") ??
        evSessions.find((s) => s.status === "DRAFT") ??
        evSessions.find((s) => s.status !== "CANCELLED") ??
        evSessions[0];
      if (picked) {
        map.set(ev.id, {
          id: picked.id,
          name: picked.name,
          status: picked.status,
          durationSeconds: picked.durationSeconds,
          deadlineAt: picked.deadlineAt,
          remainingMs: picked.remainingMs,
          startedAt: picked.startedAt,
          completedAt: picked.completedAt,
          votesCast: picked.votesCast ?? 0,
        });
      }
    }
    return map;
  }, [events, sessions]);

  const historySessions = useMemo(() => {
    const primaryIds = new Set([...primaryByEventId.values()].map((s) => s.id));
    return sessions.filter((s) => !primaryIds.has(s.id) || s.status === "CANCELLED");
  }, [sessions, primaryByEventId]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? null,
    [events, selectedEventId],
  );

  const selectedPrimary = selectedEvent ? primaryByEventId.get(selectedEvent.id) ?? null : null;
  const selectedEventSessions = useMemo(
    () => (selectedEventId ? sessions.filter((s) => s.eventId === selectedEventId) : []),
    [sessions, selectedEventId],
  );

  const selectedEventIsImmutable =
    selectedEvent?.status === "COMPLETED" || selectedEvent?.status === "ARCHIVED";
  const selectedEventModeLocked = Boolean(
    selectedEvent && (selectedEvent.status !== "DRAFT" || selectedEventSessions.length > 0),
  );
  const selectedEventRosterLocked = Boolean(
    selectedEvent &&
      (selectedEvent.status !== "DRAFT" ||
        selectedEventSessions.some((s) =>
          ["RUNNING", "PAUSED", "COMPLETED"].includes(s.status),
        )),
  );

  const stagedByMajorId = useMemo(() => {
    const map = new Map<
      string,
      { majorId: string; majorCode: string; boyCount: number; girlCount: number }
    >();
    for (const batch of stagedCsvBatches) {
      for (const s of batch.majorStats) {
        map.set(s.majorId, {
          majorId: s.majorId,
          majorCode: s.majorCode,
          boyCount: s.boyCount,
          girlCount: s.girlCount,
        });
      }
    }
    return map;
  }, [stagedCsvBatches]);

  const currentMajorCsvMap = useMemo(() => {
    const map = new Map<
      string,
      { majorId: string; majorCode: string; boyCount: number; girlCount: number; staged: boolean }
    >();
    if (selectedEvent?.electionMode === "BY_MAJOR") {
      for (const s of selectedEvent.majorCsvStats ?? []) {
        map.set(s.majorId, {
          majorId: s.majorId,
          majorCode: s.majorCode,
          boyCount: s.boyCount,
          girlCount: s.girlCount,
          staged: false,
        });
      }
    }
    for (const s of stagedByMajorId.values()) {
      map.set(s.majorId, {
        majorId: s.majorId,
        majorCode: s.majorCode,
        boyCount: s.boyCount,
        girlCount: s.girlCount,
        staged: true,
      });
    }
    return map;
  }, [selectedEvent, stagedByMajorId]);

  const kpiCounts = useMemo(() => {
    let live = 0;
    let ready = 0;
    let ended = 0;
    for (const ev of events) {
      const info = deriveEventDisplay(ev, primaryByEventId.get(ev.id) ?? null);
      if (info.kind === "LIVE" || info.kind === "PAUSED") live += 1;
      else if (info.kind === "ENDED") ended += 1;
      else ready += 1;
    }
    return { total: events.length, live, ready, ended };
  }, [events, primaryByEventId]);

  function resetEventForm() {
    setSelectedEventId("");
    setTitle("");
    setKingTitle("");
    setQueenTitle("");
    setStaffDepartment("");
    setDescription("");
    setMode("BY_MAJOR");
    setHours("02");
    setMinutes("00");
    setStagedCsvBatches([]);
    setCsvInputKey((k) => k + 1);
    setWholeRows([makeWholeRow(activeMajors[0]?.id ?? "")]);
    setEditorError("");
  }

  function closeDrawer() {
    if (savingEventRef.current) return;
    setDrawerOpen(false);
    setEditorError("");
  }

  function refreshStaffDepartments() {
    void listAdminUsers({ role: "STAFF" })
      .then((rows) => {
        const unique = new Set<string>();
        for (const row of rows) {
          const dept = row.departmentName?.trim();
          if (dept) unique.add(dept);
        }
        setStaffDepartments([...unique].sort((a, b) => a.localeCompare(b)));
      })
      .catch(() => {
        // Keep existing list on refresh failure
      });
  }

  function openCreateDrawer() {
    resetEventForm();
    refreshStaffDepartments();
    setNotice("");
    setDrawerOpen(true);
    window.requestAnimationFrame(() => titleInputRef.current?.focus());
  }

  function openEditDrawer(ev: UnifiedEvent) {
    const primary = primaryByEventId.get(ev.id);
    setSelectedEventId(ev.id);
    setTitle(ev.name);
    setKingTitle(ev.electionMode === "BY_MAJOR" ? (ev.kingTitle ?? "King") : "");
    setQueenTitle(ev.electionMode === "BY_MAJOR" ? (ev.queenTitle ?? "") : "");
    setStaffDepartment(ev.electionMode === "BY_MAJOR" ? (ev.staffDepartment ?? "") : "");
    refreshStaffDepartments();
    setDescription(ev.description ?? "");
    setMode(ev.electionMode);
    const isPrimaryActive =
      primary?.status === "RUNNING" || primary?.status === "PAUSED";
    const totalMins = Math.max(
      1,
      Math.round(
        (isPrimaryActive && primary ? primary.durationSeconds : ev.defaultDurationSeconds) / 60,
      ),
    );
    setHours(String(Math.floor(totalMins / 60)).padStart(2, "0"));
    setMinutes(String(totalMins % 60).padStart(2, "0"));
    setStagedCsvBatches([]);
    setCsvInputKey((k) => k + 1);
    setEditorError("");
    setDrawerOpen(true);

    if (ev.electionMode === "BY_MAJOR") {
      setWholeRows([makeWholeRow(activeMajors[0]?.id ?? "")]);
    } else {
      setWholeRowsLoading(true);
      void unifiedElectionApi
        .eventCandidates(ev.id)
        .then((cands) => {
          const grouped = new Map<string, WholeMajorRowState>();
          for (const c of cands) {
            const row = grouped.get(c.majorId) ?? makeWholeRow(c.majorId);
            if (c.category === "KING") {
              row.kingName = c.name;
              row.kingBib = c.bibNumber;
            } else {
              row.queenName = c.name;
              row.queenBib = c.bibNumber;
            }
            grouped.set(c.majorId, row);
          }
          setWholeRows(
            grouped.size > 0 ? [...grouped.values()] : [makeWholeRow(activeMajors[0]?.id ?? "")],
          );
        })
        .catch(() => {
          setWholeRows([makeWholeRow(activeMajors[0]?.id ?? "")]);
        })
        .finally(() => {
          setWholeRowsLoading(false);
        });
    }
  }

  async function handleCsvFileSelected(file: File | undefined) {
    if (!file) return;
    setCsvBusy(true);
    setEditorError("");
    setNotice("");
    try {
      const preview = await unifiedElectionApi.previewMajorEventCsv(file);
      if (preview.validRows === 0) {
        const firstErr = preview.rows.find((r) => r.errors.length > 0)?.errors[0];
        setEditorError(firstErr ?? "CSV contains no valid candidate rows.");
        return;
      }
      setStagedCsvBatches((prev) => [...prev, preview]);
      const majorSummary = preview.majorStats
        .map((s) => `${s.majorCode} (${s.boyCount}B/${s.girlCount}G)`)
        .join(", ");
      setNotice(
        `Loaded ${preview.filename}: ${preview.boyCount} Boys, ${preview.girlCount} Girls${majorSummary ? ` — ${majorSummary}` : ""}.`,
      );
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : "Could not validate CSV file");
    } finally {
      setCsvBusy(false);
      setCsvInputKey((k) => k + 1);
    }
  }

  function addWholeRow() {
    const unused = activeMajors.find((m) => !wholeRows.some((r) => r.majorId === m.id));
    setWholeRows((prev) => [...prev, makeWholeRow(unused?.id ?? "")]);
  }

  function updateWholeRow(key: string, patch: Partial<WholeMajorRowState>) {
    setWholeRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function removeWholeRow(key: string) {
    setWholeRows((prev) => prev.filter((r) => r.key !== key));
  }

  function loadWholeFromMajors() {
    const populated = activeMajors
      .filter((m) => m.kingCandidate && m.queenCandidate)
      .map((m) => ({
        key: `${m.id}-${Date.now()}`,
        majorId: m.id,
        kingName: m.kingCandidate!.name,
        kingBib: m.kingCandidate!.bibNumber,
        queenName: m.queenCandidate!.name,
        queenBib: m.queenCandidate!.bibNumber,
      }));
    if (populated.length === 0) {
      setEditorError("No active majors have both King and Queen candidates configured yet.");
      return;
    }
    setEditorError("");
    setWholeRows(populated);
    setNotice(
      `Loaded ${populated.length} major${populated.length === 1 ? "" : "s"} from Major Categories.`,
    );
  }

  async function handleSaveEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || savingEventRef.current || selectedEventIsImmutable) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setEditorError("Event name is required.");
      return;
    }
    const trimmedKingTitle = kingTitle.trim();
    const trimmedQueenTitle = queenTitle.trim();
    if (mode === "BY_MAJOR" && !trimmedKingTitle) {
      setEditorError("Title 1 is required.");
      return;
    }
    const titlePayload =
      mode === "BY_MAJOR"
        ? {
            kingTitle: trimmedKingTitle,
            queenTitle: trimmedQueenTitle || null,
            staffDepartment: staffDepartment.trim() || null,
          }
        : { kingTitle: null, queenTitle: null, staffDepartment: null };
    const durationLocked =
      selectedPrimary?.status === "RUNNING" || selectedPrimary?.status === "PAUSED";
    const hrs = Math.max(0, Number(hours) || 0);
    const mins = Math.max(0, Math.min(59, Number(minutes) || 0));
    const defaultDurationSeconds = Math.max(60, Math.min(43_200, hrs * 3600 + mins * 60));

    let majorImportBatchIds: string[] | undefined;
    let wholeMajorEntries: WholeMajorEntry[] | undefined;

    if (mode === "BY_MAJOR") {
      if (!selectedEventId && stagedCsvBatches.length === 0) {
        setEditorError("Upload at least one CSV file containing valid candidates.");
        return;
      }
      if (stagedCsvBatches.length > 0 && !selectedEventRosterLocked) {
        majorImportBatchIds = stagedCsvBatches.map((p) => p.batchId);
      }
    } else if (!selectedEventRosterLocked) {
      const entries: WholeMajorEntry[] = [];
      for (let i = 0; i < wholeRows.length; i += 1) {
        const r = wholeRows[i]!;
        if (
          !r.majorId ||
          !r.kingName.trim() ||
          !normalizeBibInput(r.kingBib) ||
          !r.queenName.trim() ||
          !normalizeBibInput(r.queenBib)
        ) {
          setEditorError(`Complete Major, King, and Queen fields in row #${i + 1}.`);
          return;
        }
        entries.push({
          majorId: r.majorId,
          king: { name: r.kingName.trim(), bibNumber: normalizeBibInput(r.kingBib) },
          queen: { name: r.queenName.trim(), bibNumber: normalizeBibInput(r.queenBib) },
        });
      }
      if (entries.length === 0) {
        setEditorError("Add at least one major with King and Queen data.");
        return;
      }
      wholeMajorEntries = entries;
    }

    savingEventRef.current = true;
    setSavingEvent(true);
    setEditorError("");
    setError("");
    setNotice("");
    try {
      if (selectedEventId) {
        await unifiedElectionApi.updateEvent(selectedEventId, {
          name: trimmedTitle,
          description: description.trim() || null,
          ...(!selectedEventModeLocked ? { electionMode: mode } : {}),
          ...titlePayload,
          ...(!durationLocked ? { defaultDurationSeconds } : {}),
          ...(majorImportBatchIds ? { majorImportBatchIds } : {}),
          ...(wholeMajorEntries ? { wholeMajorEntries } : {}),
        });
        setStagedCsvBatches([]);
        setDrawerOpen(false);
        setNotice(`Saved changes to "${trimmedTitle}".`);
      } else {
        await unifiedElectionApi.createEvent({
          name: trimmedTitle,
          description: description.trim() || null,
          electionMode: mode,
          ...titlePayload,
          defaultDurationSeconds,
          ...(majorImportBatchIds ? { majorImportBatchIds } : {}),
          ...(wholeMajorEntries ? { wholeMajorEntries } : {}),
        });
        resetEventForm();
        setDrawerOpen(false);
        setNotice(`Created "${trimmedTitle}". Ready to start voting.`);
      }
      invalidateElectionData();
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : "Could not save voting event");
    } finally {
      setSavingEvent(false);
      savingEventRef.current = false;
    }
  }

  async function handleStartEvent(ev: UnifiedEvent, primary: EventPrimarySession | null) {
    if (!canWrite || actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyId(ev.id);
    setError("");
    setNotice("");
    try {
      let targetSessionId = primary?.id;
      if (!targetSessionId || primary?.status === "COMPLETED" || primary?.status === "CANCELLED") {
        const created = await unifiedElectionApi.createSession({
          eventId: ev.id,
          name: ev.name.slice(0, 255),
        });
        targetSessionId = String((created.session as { id: string }).id);
      }
      await unifiedElectionApi.transition(targetSessionId, "start");
      setNotice(`Voting is now live for "${ev.name}".`);
      invalidateElectionData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start voting");
    } finally {
      setBusyId("");
      actionBusyRef.current = false;
    }
  }

  async function handleTransitionEvent(
    ev: UnifiedEvent,
    sessionId: string,
    action: "pause" | "resume" | "complete",
  ) {
    if (!canWrite || actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyId(ev.id);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.transition(sessionId, action);
      setNotice(
        action === "pause"
          ? `Paused "${ev.name}".`
          : action === "resume"
            ? `Resumed "${ev.name}".`
            : `Ended voting for "${ev.name}".`,
      );
      invalidateElectionData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} voting`);
    } finally {
      setBusyId("");
      actionBusyRef.current = false;
    }
  }

  async function handleStartNewRound() {
    if (!resetTarget || actionBusyRef.current) return;
    const { ev, sessionId } = resetTarget;
    setResetTarget(null);
    actionBusyRef.current = true;
    setBusyId(ev.id);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.archiveReset(sessionId);
      setNotice(`Previous round archived for "${ev.name}". Ready to start the new round.`);
      invalidateElectionData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start a new round");
    } finally {
      setBusyId("");
      actionBusyRef.current = false;
    }
  }

  async function handleDeleteEvent() {
    if (!deleteEventTarget || actionBusyRef.current) return;
    const target = deleteEventTarget;
    setDeleteEventTarget(null);
    actionBusyRef.current = true;
    setBusyId(target.id);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.deleteEvent(target.id);
      if (selectedEventId === target.id) resetEventForm();
      setNotice(`Deleted "${target.name}".`);
      invalidateElectionData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete event");
    } finally {
      setBusyId("");
      actionBusyRef.current = false;
    }
  }

  async function handleDeleteSession() {
    if (!deleteSessionTarget || actionBusyRef.current) return;
    const target = deleteSessionTarget;
    setDeleteSessionTarget(null);
    actionBusyRef.current = true;
    setBusyId(target.id);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.deleteSession(target.id);
      setNotice(`Deleted session "${target.name}".`);
      invalidateElectionData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete session");
    } finally {
      setBusyId("");
      actionBusyRef.current = false;
    }
  }

  async function openRoster(ev: UnifiedEvent) {
    setRosterEvent(ev);
    setRosterLoading(true);
    setRosterCandidates([]);
    try {
      const list = await unifiedElectionApi.eventCandidates(ev.id);
      setRosterCandidates(list);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load candidate roster");
    } finally {
      setRosterLoading(false);
    }
  }

  async function openResults(sessionId: string) {
    setResultsLoading(true);
    setError("");
    try {
      if (canWrite) {
        await unifiedElectionApi.refreshResults(sessionId);
      }
      const data = await unifiedElectionApi.getResults(sessionId);
      setResultsData(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load results");
    } finally {
      setResultsLoading(false);
    }
  }

  async function handleConfirmWinner(sessionId: string, scopeId: string, contestantId: string) {
    setConfirmingScopeId(scopeId);
    setError("");
    try {
      await unifiedElectionApi.confirmDirectWinner(sessionId, scopeId, contestantId);
      const data = await unifiedElectionApi.getResults(sessionId);
      setResultsData(data);
      setNotice("Winner confirmed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not confirm winner");
    } finally {
      setConfirmingScopeId("");
    }
  }

  async function handleOverrideTie(e: FormEvent) {
    e.preventDefault();
    if (!overrideTarget || overridingRef.current) return;
    overridingRef.current = true;
    setOverriding(true);
    setError("");
    try {
      await unifiedElectionApi.overrideTiedWinner(
        overrideTarget.sessionId,
        overrideTarget.scopeId,
        overrideTarget.contestantId,
        overrideReason.trim(),
      );
      const data = await unifiedElectionApi.getResults(overrideTarget.sessionId);
      setResultsData(data);
      setOverrideTarget(null);
      setOverrideReason("");
      setNotice("Tie resolved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resolve tie");
    } finally {
      setOverriding(false);
      overridingRef.current = false;
    }
  }

  const pagedEvents = paginateRows(events, eventsPage, TABLE_PAGE_SIZE);
  const pagedHistory = paginateRows(historySessions, historyPage, TABLE_PAGE_SIZE);
  const latestStagedCsv =
    stagedCsvBatches.length > 0 ? stagedCsvBatches[stagedCsvBatches.length - 1] : undefined;
  const resultsTitles = getCategoryTitles(resultsData?.session);

  return (
    <AdminLayout title="Voting Events">
      <div className="cc-page-heading">
        <div>
          <h1>Voting Events</h1>
          <p>Create events, upload candidates, start or pause voting, and view results.</p>
        </div>
        <div className="em-heading-actions">
          <Link className="cc-secondary" to="/admin/majors">
            Manage Majors
          </Link>
          {canWrite && (
            <button className="cc-primary" type="button" onClick={openCreateDrawer}>
              <IconAdd width={18} height={18} />
              <span>Create Event</span>
            </button>
          )}
        </div>
      </div>

      {control?.votingSystemLocked ? (
        <section className="em-status-banner is-locked" role="status">
          <span>Voting is currently locked by a Super Admin. Unlock it in System Settings to start voting.</span>
        </section>
      ) : control?.activeMode ? (
        <section className="em-status-banner" role="status">
          <span>
            <strong>
              {control.activeSessionStatus === "PAUSED" ? "Paused:" : "Live now:"}
            </strong>{" "}
            {control.activeEventName ?? control.activeSessionName ?? "Active event"} — pause or end
            it before starting another event.
          </span>
        </section>
      ) : null}

      <section aria-label="Events summary" className="cc-dashboard-stats">
        <MotionKpiCard index={0} className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Total Events</h2>
            <span className="st-kpi-icon is-slate" aria-hidden="true">
              <IconEvent width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{kpiCounts.total}</strong>
            <p>Configured voting events</p>
          </div>
        </MotionKpiCard>

        <MotionKpiCard index={1} className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Active</h2>
            <span className="st-kpi-icon is-green" aria-hidden="true">
              <IconPlayCircle width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{kpiCounts.live}</strong>
            <p>Live or paused right now</p>
          </div>
        </MotionKpiCard>

        <MotionKpiCard index={2} className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Ready</h2>
            <span className="st-kpi-icon is-gold" aria-hidden="true">
              <IconCheck width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{kpiCounts.ready}</strong>
            <p>Ready to start in one click</p>
          </div>
        </MotionKpiCard>

        <MotionKpiCard index={3} className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Ended</h2>
            <span className="st-kpi-icon is-slate" aria-hidden="true">
              <IconBarChart width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{kpiCounts.ended}</strong>
            <p>Closed with results ready</p>
          </div>
        </MotionKpiCard>
      </section>

      {displayError && <ErrorState>{displayError}</ErrorState>}
      {notice && (
        <p className="cc-feedback" role="status">
          {notice}
        </p>
      )}

      {loading ? (
        <LoadingState>Loading voting events…</LoadingState>
      ) : (
        <div className="em-main-col">
          {/* Primary Events Table */}
          <section className="cc-content-card em-card">
            <div className="em-card-head">
              <div className="em-card-title-group">
                <span className="em-icon-tile" aria-hidden="true">
                  <IconEvent width={18} height={18} />
                </span>
                <div>
                  <h2>All Events</h2>
                  <p>Each event manages its own voting session automatically</p>
                </div>
              </div>
              <span className="em-pill-count">
                {events.length} {events.length === 1 ? "Event" : "Events"}
              </span>
            </div>

            {events.length === 0 ? (
              <EmptyState>
                No voting events yet. Click <strong>Create Event</strong> to set up your first gala
                vote.
              </EmptyState>
            ) : (
              <>
                <DataTable label="Voting events">
                  <thead className="em-events-table">
                    <tr>
                      <th scope="col">Event</th>
                      <th scope="col">Duration</th>
                      <th scope="col">Status</th>
                      <th scope="col" style={{ textAlign: "right" }}>
                        Votes
                      </th>
                      <th scope="col" style={{ textAlign: "right" }}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="em-events-table">
                    {pagedEvents.items.map((ev) => {
                      const primary = primaryByEventId.get(ev.id) ?? null;
                      const display = deriveEventDisplay(ev, primary);
                      const isOtherActive = Boolean(
                        control?.activeSessionId &&
                          control.activeSessionId !== primary?.id,
                      );
                      const startBlocked = Boolean(
                        control?.votingSystemLocked || isOtherActive,
                      );
                      const canDelete =
                        canWrite &&
                        display.kind !== "LIVE" &&
                        display.kind !== "PAUSED" &&
                        (ev.votesCast ?? 0) === 0;
                      const rowBusy = busyId !== "";
                      const durationSec =
                        display.kind === "LIVE" || display.kind === "PAUSED"
                          ? (primary?.durationSeconds ?? ev.defaultDurationSeconds)
                          : ev.defaultDurationSeconds;

                      return (
                        <tr key={ev.id}>
                          <td className="em-event-name-cell">
                            <strong>{ev.name}</strong>
                            <div className="em-event-meta">
                              <span
                                className={`cc-code${ev.electionMode === "WHOLE" ? " is-navy" : ""}`}
                              >
                                {ev.electionMode === "BY_MAJOR" ? "Major" : "Whole"}
                              </span>
                              <button
                                type="button"
                                className={`em-roster-link${ev.candidateCount === 0 ? " is-warn" : ""}`}
                                onClick={() => void openRoster(ev)}
                              >
                                {ev.candidateCount > 0
                                  ? `${ev.candidateCount} candidates`
                                  : "No candidates"}
                              </button>
                              {ev.electionMode === "BY_MAJOR" && ev.staffDepartment && (
                                <small style={{ margin: 0 }}>
                                  · Staff: {ev.staffDepartment}
                                </small>
                              )}
                            </div>
                          </td>
                          <td className="em-duration-cell">
                            {display.kind === "LIVE" && primary?.deadlineAt ? (
                              <>
                                <span>{formatDuration(durationSec)}</span>
                                <small>
                                  {formatCountdownMs(new Date(primary.deadlineAt).getTime() - now)}{" "}
                                  left
                                </small>
                              </>
                            ) : display.kind === "PAUSED" && primary?.remainingMs != null ? (
                              <>
                                <span>{formatDuration(durationSec)}</span>
                                <small>{formatCountdownMs(primary.remainingMs)} remaining</small>
                              </>
                            ) : (
                              formatDuration(durationSec)
                            )}
                          </td>
                          <td>
                            <span className={`cc-badge ${display.className}`}>
                              <span aria-hidden="true" />
                              {display.label}
                            </span>
                          </td>
                          <td className="cc-tabular" style={{ textAlign: "right", fontWeight: 700 }}>
                            {(ev.votesCast ?? 0).toLocaleString()}
                          </td>
                          <td>
                            <div className="em-row-actions" style={{ gap: 6, flexWrap: "wrap" }}>
                              {canWrite && display.kind === "READY" && (
                                <button
                                  type="button"
                                  className="em-btn-sm is-primary"
                                  disabled={rowBusy || startBlocked || ev.candidateCount === 0}
                                  title={
                                    control?.votingSystemLocked
                                      ? "System is locked"
                                      : isOtherActive
                                        ? "Another event is currently active"
                                        : ev.candidateCount === 0
                                          ? "Add candidates before starting"
                                          : "Start voting"
                                  }
                                  onClick={() => void handleStartEvent(ev, primary)}
                                >
                                  <IconPlayCircle width={15} height={15} />
                                  <span>Start</span>
                                </button>
                              )}

                              {canWrite && display.kind === "LIVE" && primary && (
                                <>
                                  <button
                                    type="button"
                                    className="em-btn-sm"
                                    disabled={rowBusy}
                                    onClick={() =>
                                      void handleTransitionEvent(ev, primary.id, "pause")
                                    }
                                  >
                                    <IconPauseCircle width={15} height={15} />
                                    <span>Pause</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="em-btn-sm is-danger"
                                    disabled={rowBusy}
                                    onClick={() =>
                                      setEndEventTarget({ ev, sessionId: primary.id })
                                    }
                                  >
                                    <span>End</span>
                                  </button>
                                </>
                              )}

                              {canWrite && display.kind === "PAUSED" && primary && (
                                <>
                                  <button
                                    type="button"
                                    className="em-btn-sm is-primary"
                                    disabled={rowBusy || Boolean(control?.votingSystemLocked)}
                                    onClick={() =>
                                      void handleTransitionEvent(ev, primary.id, "resume")
                                    }
                                  >
                                    <IconPlayCircle width={15} height={15} />
                                    <span>Resume</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="em-btn-sm is-danger"
                                    disabled={rowBusy}
                                    onClick={() =>
                                      setEndEventTarget({ ev, sessionId: primary.id })
                                    }
                                  >
                                    <span>End</span>
                                  </button>
                                </>
                              )}

                              {primary &&
                                (display.kind === "ENDED" ||
                                  display.kind === "LIVE" ||
                                  display.kind === "PAUSED" ||
                                  (ev.votesCast ?? 0) > 0) && (
                                  <button
                                    type="button"
                                    className="em-btn-sm"
                                    onClick={() => void openResults(primary.id)}
                                  >
                                    <IconBarChart width={15} height={15} />
                                    <span>Results</span>
                                  </button>
                                )}

                              {isSuperAdmin && display.kind === "ENDED" && primary && (
                                <button
                                  type="button"
                                  className="em-btn-sm"
                                  disabled={rowBusy}
                                  title="Archive current ballots and start a fresh round"
                                  onClick={() =>
                                    setResetTarget({ ev, sessionId: primary.id })
                                  }
                                >
                                  <IconReset width={14} height={14} />
                                  <span>New Round</span>
                                </button>
                              )}

                              {canWrite && ev.status !== "COMPLETED" && ev.status !== "ARCHIVED" && (
                                <button
                                  type="button"
                                  className="st-icon-btn"
                                  disabled={rowBusy}
                                  aria-label={`Edit ${ev.name}`}
                                  title="Edit event"
                                  onClick={() => openEditDrawer(ev)}
                                >
                                  <IconEdit width={15} height={15} />
                                </button>
                              )}

                              {canWrite && (
                                <button
                                  type="button"
                                  className="st-icon-btn is-danger"
                                  disabled={rowBusy || !canDelete}
                                  aria-label={`Delete ${ev.name}`}
                                  title={
                                    display.kind === "LIVE" || display.kind === "PAUSED"
                                      ? "End voting before deleting"
                                      : (ev.votesCast ?? 0) > 0
                                        ? "Events with recorded votes cannot be deleted"
                                        : "Delete event"
                                  }
                                  onClick={() => setDeleteEventTarget(ev)}
                                >
                                  <IconDelete width={15} height={15} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </DataTable>
                <TablePagination
                  page={pagedEvents.page}
                  total={pagedEvents.total}
                  onPageChange={setEventsPage}
                  label="Voting events pagination"
                />
              </>
            )}
          </section>

          {/* Results & Tie Resolution Panel */}
          {(resultsLoading || resultsData) && (
            <section className="cc-content-card em-card" aria-label="Event results">
              <div className="em-results-head">
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>
                    Results{resultsData ? ` — ${resultsData.session.name}` : ""}
                  </h2>
                  {resultsData && (
                    <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "#5f6e84" }}>
                      {resultsData.session.ballotsCast} ballots ·{" "}
                      {resultsData.session.distinctParticipants} voters
                      {resultsData.votesHidden ? " · Live counts hidden" : ""}
                    </p>
                  )}
                </div>
                {resultsData && (
                  <button
                    type="button"
                    className="em-btn-sm"
                    onClick={() => setResultsData(null)}
                  >
                    Close
                  </button>
                )}
              </div>

              {resultsLoading ? (
                <LoadingState>Loading results…</LoadingState>
              ) : resultsData?.scopes.length === 0 ? (
                <EmptyState>No results recorded yet.</EmptyState>
              ) : (
                <div style={{ display: "grid", gap: 14 }}>
                  {resultsData?.scopes.map((scope) => {
                    const pagedScope = paginateRows(
                      scope.candidates,
                      scopePages[scope.id] ?? 1,
                      TABLE_PAGE_SIZE,
                    );
                    return (
                      <div
                        key={scope.id}
                        style={{
                          border: "1px solid #e2e8f0",
                          borderRadius: 12,
                          padding: 14,
                        }}
                      >
                        <div className="cc-card-top" style={{ marginBottom: 10 }}>
                          <strong>
                            {(() => {
                              const scopeTitle =
                                scope.category === "KING"
                                  ? resultsTitles.king
                                  : resultsTitles.queen;
                              const base = scope.majorName ?? "University-wide";
                              return scopeTitle ? `${base} · ${scopeTitle}` : base;
                            })()}
                          </strong>
                          <span className={`cc-badge is-${scope.status.toLowerCase()}`}>
                            <span aria-hidden="true" />
                            {scope.status}
                          </span>
                        </div>

                        {scope.winner && (
                          <p className="cc-feedback" style={{ marginBottom: 10 }}>
                            Winner confirmed (
                            {scope.winner.resolutionMethod === "ADMIN_TIE_OVERRIDE"
                              ? "Tie resolved"
                              : "Direct"}
                            )
                            {scope.winner.overrideReason
                              ? ` — ${scope.winner.overrideReason}`
                              : ""}
                          </p>
                        )}

                        <DataTable label="Scope candidates">
                          <thead>
                            <tr>
                              <th>Rank</th>
                              <th>Candidate</th>
                              <th>Votes</th>
                              <th style={{ textAlign: "right" }}>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pagedScope.items.map((c) => (
                              <tr key={c.contestantId}>
                                <td className="cc-tabular">
                                  {c.rank !== null ? `#${c.rank}` : "—"}
                                </td>
                                <td>
                                  <strong>{c.name}</strong>{" "}
                                  <span className="cc-code">#{c.bibNumber.replace(/^#/, "")}</span>
                                </td>
                                <td className="cc-tabular">
                                  {c.voteCount !== null ? c.voteCount : "Hidden"}
                                </td>
                                <td style={{ textAlign: "right" }}>
                                  {canWrite &&
                                    resultsData.session.status === "COMPLETED" &&
                                    !resultsData.votesHidden &&
                                    !scope.winner &&
                                    scope.status === "READY" &&
                                    c.rank === 1 && (
                                      <button
                                        type="button"
                                        className="em-btn-sm"
                                        disabled={confirmingScopeId !== ""}
                                        onClick={() =>
                                          void handleConfirmWinner(
                                            resultsData.session.id,
                                            scope.id,
                                            c.contestantId,
                                          )
                                        }
                                      >
                                        {confirmingScopeId === scope.id
                                          ? "Confirming…"
                                          : "Confirm Winner"}
                                      </button>
                                    )}
                                  {isSuperAdmin &&
                                    resultsData.session.status === "COMPLETED" &&
                                    !resultsData.votesHidden &&
                                    !scope.winner &&
                                    scope.status === "TIED" &&
                                    c.isTopTied && (
                                      <button
                                        type="button"
                                        className="em-btn-sm is-primary"
                                        onClick={() => {
                                          setOverrideTarget({
                                            sessionId: resultsData.session.id,
                                            scopeId: scope.id,
                                            contestantId: c.contestantId,
                                            candidateName: c.name,
                                          });
                                          setOverrideReason("");
                                        }}
                                      >
                                        Resolve Tie
                                      </button>
                                    )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </DataTable>
                        <TablePagination
                          page={pagedScope.page}
                          total={pagedScope.total}
                          onPageChange={(nextPage) =>
                            setScopePages((prev) => ({ ...prev, [scope.id]: nextPage }))
                          }
                          label="Scope candidates pagination"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Collapsible Session History — only visible when extra/cancelled sessions exist */}
          {historySessions.length > 0 && (
            <section className="cc-content-card em-card">
              <button
                type="button"
                className="em-history-toggle"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((v) => !v)}
              >
                <h2>
                  Past Sessions ({historySessions.length})
                </h2>
                <span>{historyOpen ? "Hide" : "Show"}</span>
              </button>

              {historyOpen && (
                <>
                  <DataTable label="Past sessions">
                    <thead>
                      <tr>
                        <th scope="col">Session</th>
                        <th scope="col">Event</th>
                        <th scope="col">Status</th>
                        <th scope="col" style={{ textAlign: "right" }}>
                          Votes
                        </th>
                        <th scope="col" style={{ textAlign: "right" }}>
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedHistory.items.map((s) => {
                        const badge = friendlySessionStatus(s.status);
                        const canDeleteSess =
                          canWrite &&
                          s.status !== "RUNNING" &&
                          s.status !== "PAUSED" &&
                          (s.votesCast ?? 0) === 0;
                        return (
                          <tr key={s.id}>
                            <td>
                              <strong>{s.name}</strong>
                            </td>
                            <td style={{ color: "#5f6e84", fontSize: 13 }}>{s.eventName}</td>
                            <td>
                              <span className={`cc-badge ${badge.className}`}>
                                <span aria-hidden="true" />
                                {badge.label}
                              </span>
                            </td>
                            <td
                              className="cc-tabular"
                              style={{ textAlign: "right", fontWeight: 600 }}
                            >
                              {(s.votesCast ?? 0).toLocaleString()}
                            </td>
                            <td>
                              <div className="em-row-actions" style={{ gap: 6 }}>
                                <button
                                  type="button"
                                  className="em-btn-sm"
                                  onClick={() => void openResults(s.id)}
                                >
                                  Results
                                </button>
                                {canWrite && (
                                  <button
                                    type="button"
                                    className="st-icon-btn is-danger"
                                    disabled={busyId !== "" || !canDeleteSess}
                                    aria-label={`Delete session ${s.name}`}
                                    title={
                                      (s.votesCast ?? 0) > 0
                                        ? "Sessions with recorded votes cannot be deleted"
                                        : "Delete unused session"
                                    }
                                    onClick={() => setDeleteSessionTarget(s)}
                                  >
                                    <IconDelete width={15} height={15} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </DataTable>
                  <TablePagination
                    page={pagedHistory.page}
                    total={pagedHistory.total}
                    onPageChange={setHistoryPage}
                    label="Past sessions pagination"
                  />
                </>
              )}
            </section>
          )}
        </div>
      )}

      {/* Single Clean Event Drawer */}
      {canWrite && drawerOpen && (
        <FormDrawer
          title={selectedEventId ? "Edit Event" : "Create Event"}
          onClose={closeDrawer}
        >
          <div className="st-side-panel st-drawer-form em-drawer-editor">
            {editorError && <ErrorState>{editorError}</ErrorState>}

            <form className="em-form" onSubmit={(e) => void handleSaveEvent(e)}>
              <div className="em-mode-field">
                <span className="em-field-label" id="event-type-switch-label">
                  Event Type
                </span>
                <div
                  className={`em-mode-switch${selectedEventModeLocked || selectedEventIsImmutable ? " is-disabled" : ""}`}
                  role="radiogroup"
                  aria-labelledby="event-type-switch-label"
                  onKeyDown={(e) => {
                    if (selectedEventModeLocked || selectedEventIsImmutable) return;
                    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                      e.preventDefault();
                      const next: ElectionMode = mode === "BY_MAJOR" ? "WHOLE" : "BY_MAJOR";
                      setMode(next);
                      setEditorError("");
                      if (next === "WHOLE" && wholeRows.length === 0) {
                        setWholeRows([makeWholeRow(activeMajors[0]?.id ?? "")]);
                      }
                    }
                  }}
                >
                  {(
                    [
                      { value: "BY_MAJOR", label: "Major" },
                      { value: "WHOLE", label: "The Whole" },
                    ] as const
                  ).map((option) => {
                    const isActive = mode === option.value;
                    const isDisabled = selectedEventModeLocked || selectedEventIsImmutable;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        disabled={isDisabled}
                        tabIndex={isActive ? 0 : -1}
                        className={`em-mode-option${isActive ? " is-active" : ""}`}
                        onClick={() => {
                          if (isDisabled) return;
                          setMode(option.value);
                          setEditorError("");
                          if (option.value === "WHOLE" && wholeRows.length === 0) {
                            setWholeRows([makeWholeRow(activeMajors[0]?.id ?? "")]);
                          }
                        }}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="event-mode-switch-pill"
                            className="em-mode-pill"
                            transition={{ duration: 0.22, ease: smoothEase }}
                          />
                        )}
                        <span className="em-mode-option-content">
                          <strong>{option.label}</strong>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label>
                Event Name
                <input
                  ref={titleInputRef}
                  type="text"
                  required
                  maxLength={255}
                  disabled={selectedEventIsImmutable}
                  placeholder="e.g. Major King & Queen 2026"
                  value={title}
                  onChange={(e) => setTitle(e.currentTarget.value)}
                />
              </label>

              {mode === "BY_MAJOR" && (
                <div style={{ display: "grid", gap: 6 }}>
                  <span className="em-field-label">Titles</span>
                  <div className="st-grid-2">
                    <label>
                      <span className="st-sub-label">Title 1</span>
                      <input
                        type="text"
                        required
                        maxLength={100}
                        disabled={selectedEventIsImmutable}
                        placeholder="e.g. King"
                        value={kingTitle}
                        onChange={(e) => setKingTitle(e.currentTarget.value)}
                      />
                    </label>
                    <label>
                      <span className="st-sub-label">
                        Title 2{" "}
                        <small style={{ fontWeight: 400, color: "#5f6e84" }}>(optional)</small>
                      </span>
                      <input
                        type="text"
                        maxLength={100}
                        disabled={selectedEventIsImmutable}
                        placeholder="e.g. Queen"
                        value={queenTitle}
                        onChange={(e) => setQueenTitle(e.currentTarget.value)}
                      />
                    </label>
                  </div>
                  <p className="em-field-hint">
                    Used in live results titles.
                  </p>
                </div>
              )}

              {mode === "BY_MAJOR" && (
                <label>
                  <span>
                    Staff Voting Department{" "}
                    <small style={{ fontWeight: 400, color: "#5f6e84" }}>(optional)</small>
                  </span>
                  <CustomSelect
                    aria-label="Staff Voting Department"
                    disabled={selectedEventIsImmutable}
                    value={staffDepartment}
                    onChange={(nextDept) => setStaffDepartment(nextDept)}
                    options={[
                      { value: "", label: "None (Students only)" },
                      ...staffDepartmentOptions.map((dept) => ({
                        value: dept,
                        label: dept,
                      })),
                    ]}
                  />
                  <span className="em-field-hint">
                    Staff from the selected department can also vote in this major event.
                  </span>
                </label>
              )}

              {mode === "BY_MAJOR" ? (
                <div className="em-csv-box">
                  <label
                    className={`em-upload-zone${selectedEventRosterLocked || csvBusy ? " is-disabled" : ""}`}
                  >
                    <input
                      key={csvInputKey}
                      type="file"
                      accept=".csv,text/csv"
                      disabled={selectedEventRosterLocked || csvBusy}
                      onChange={(e) => void handleCsvFileSelected(e.currentTarget.files?.[0])}
                    />
                    <IconUpload width={20} height={20} />
                    <strong>
                      {csvBusy ? "Reading CSV…" : "Upload Candidates CSV"}
                    </strong>
                    {latestStagedCsv ? (
                      <small className="is-ok">
                        {latestStagedCsv.filename} • {latestStagedCsv.boyCount} Boys,{" "}
                        {latestStagedCsv.girlCount} Girls
                      </small>
                    ) : (
                      <small>Columns: Serial No., Roll No., Name, Gender</small>
                    )}
                  </label>

                  {currentMajorCsvMap.size > 0 && (
                    <div className="em-chip-list" aria-label="Uploaded major pools">
                      {[...currentMajorCsvMap.values()].map((item) => (
                        <span key={item.majorId} className="em-major-chip is-ok">
                          {item.majorCode}: {item.boyCount}B/{item.girlCount}G
                          {item.staged ? " *" : ""}
                        </span>
                      ))}
                    </div>
                  )}

                  {selectedEventRosterLocked && (
                    <p className="em-field-hint">
                      Candidates are locked because voting has already started for this event.
                    </p>
                  )}
                  {selectedEvent && (
                    <button
                      type="button"
                      className="em-link-btn"
                      onClick={() => void openRoster(selectedEvent)}
                    >
                      View candidates ({selectedEvent.candidateCount})
                    </button>
                  )}
                </div>
              ) : (
                <div className="em-csv-box">
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    <button
                      type="button"
                      className="em-btn-sm"
                      disabled={selectedEventRosterLocked || wholeRowsLoading}
                      onClick={addWholeRow}
                    >
                      + Add Major
                    </button>
                    <button
                      type="button"
                      className="em-btn-sm"
                      disabled={selectedEventRosterLocked || wholeRowsLoading}
                      onClick={loadWholeFromMajors}
                    >
                      Load from Majors
                    </button>
                  </div>

                  {wholeRowsLoading ? (
                    <small style={{ color: "#5f6e84" }}>Loading candidates…</small>
                  ) : (
                    wholeRows.map((row, idx) => (
                      <div key={row.key} className="em-whole-row">
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span style={{ fontSize: 12, fontWeight: 700 }}>Major #{idx + 1}</span>
                          {wholeRows.length > 1 && !selectedEventRosterLocked && (
                            <button
                              type="button"
                              className="st-icon-btn is-danger"
                              style={{ width: 26, height: 26 }}
                              aria-label={`Remove major row ${idx + 1}`}
                              onClick={() => removeWholeRow(row.key)}
                            >
                              <IconDelete width={14} height={14} />
                            </button>
                          )}
                        </div>
                        <CustomSelect
                          aria-label={`Major for row ${idx + 1}`}
                          disabled={selectedEventRosterLocked}
                          placeholder="Select major…"
                          value={row.majorId}
                          onChange={(nextMajorId) =>
                            updateWholeRow(row.key, { majorId: nextMajorId })
                          }
                          options={[
                            { value: "", label: "Select major…" },
                            ...activeMajors.map((m) => ({
                              value: m.id,
                              label: `${m.code} — ${m.name}`,
                              disabled: wholeRows.some(
                                (o) => o.key !== row.key && o.majorId === m.id,
                              ),
                            })),
                          ]}
                        />
                        <div className="em-pair-grid">
                          <input
                            required
                            maxLength={255}
                            placeholder="King name"
                            disabled={selectedEventRosterLocked}
                            value={row.kingName}
                            onChange={(e) =>
                              updateWholeRow(row.key, { kingName: e.currentTarget.value })
                            }
                          />
                          <input
                            required
                            maxLength={20}
                            placeholder="#No"
                            className="cc-tabular"
                            disabled={selectedEventRosterLocked}
                            value={row.kingBib}
                            onChange={(e) =>
                              updateWholeRow(row.key, { kingBib: e.currentTarget.value })
                            }
                          />
                        </div>
                        <div className="em-pair-grid">
                          <input
                            required
                            maxLength={255}
                            placeholder="Queen name"
                            disabled={selectedEventRosterLocked}
                            value={row.queenName}
                            onChange={(e) =>
                              updateWholeRow(row.key, { queenName: e.currentTarget.value })
                            }
                          />
                          <input
                            required
                            maxLength={20}
                            placeholder="#No"
                            className="cc-tabular"
                            disabled={selectedEventRosterLocked}
                            value={row.queenBib}
                            onChange={(e) =>
                              updateWholeRow(row.key, { queenBib: e.currentTarget.value })
                            }
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              <div style={{ display: "grid", gap: 6 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>Voting Duration</span>
                <div className="st-grid-2">
                  <label>
                    <span className="st-sub-label">Hours</span>
                    <input
                      className="cc-tabular"
                      type="number"
                      min={0}
                      max={12}
                      disabled={
                        selectedEventIsImmutable ||
                        selectedPrimary?.status === "RUNNING" ||
                        selectedPrimary?.status === "PAUSED"
                      }
                      value={hours}
                      onChange={(e) => setHours(e.currentTarget.value)}
                    />
                  </label>
                  <label>
                    <span className="st-sub-label">Minutes</span>
                    <input
                      className="cc-tabular"
                      type="number"
                      min={0}
                      max={59}
                      disabled={
                        selectedEventIsImmutable ||
                        selectedPrimary?.status === "RUNNING" ||
                        selectedPrimary?.status === "PAUSED"
                      }
                      value={minutes}
                      onChange={(e) => setMinutes(e.currentTarget.value)}
                    />
                  </label>
                </div>
              </div>

              <label>
                <span>
                  Notes{" "}
                  <small style={{ fontWeight: 400, color: "#5f6e84" }}>(optional)</small>
                </span>
                <textarea
                  rows={2}
                  maxLength={10_000}
                  disabled={selectedEventIsImmutable}
                  placeholder="Short description for organizers."
                  value={description}
                  onChange={(e) => setDescription(e.currentTarget.value)}
                />
              </label>

              <div className="st-grid-2">
                <button
                  type="button"
                  className="cc-secondary"
                  disabled={savingEvent}
                  onClick={closeDrawer}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="cc-primary"
                  disabled={savingEvent || csvBusy || wholeRowsLoading || selectedEventIsImmutable}
                >
                  {savingEvent
                    ? "Saving…"
                    : selectedEventId
                      ? "Save Changes"
                      : "Create Event"}
                </button>
              </div>
            </form>
          </div>
        </FormDrawer>
      )}

      {/* Roster Drawer */}
      {rosterEvent && (
        <FormDrawer
          title={`Candidates — ${rosterEvent.name}`}
          onClose={() => setRosterEvent(null)}
        >
          <div className="st-drawer-body">
            <div style={{ display: "grid", gap: 8, maxHeight: 420, overflowY: "auto" }}>
              {rosterLoading ? (
                <LoadingState>Loading candidates…</LoadingState>
              ) : rosterCandidates.length === 0 ? (
                <EmptyState>No candidates uploaded yet.</EmptyState>
              ) : (
                rosterCandidates.map((c) => (
                  <div
                    key={c.contestantId}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      padding: "8px 10px",
                      border: "1px solid #e2e8f0",
                      borderRadius: 10,
                    }}
                  >
                    <span style={{ fontSize: 13 }}>
                      <strong>
                        #{c.bibNumber.replace(/^#/, "")} {c.name}
                      </strong>
                      {c.rollNumber ? ` · ${c.rollNumber}` : ""}
                    </span>
                    <span className="cc-code">
                      {c.category === "KING" ? "Boy/King" : "Girl/Queen"} · {c.majorName}
                    </span>
                  </div>
                ))
              )}
            </div>
            <button className="cc-primary" type="button" onClick={() => setRosterEvent(null)}>
              Close
            </button>
          </div>
        </FormDrawer>
      )}

      {/* Confirm Dialogs */}
      {canWrite && endEventTarget && (
        <ConfirmDialog
          title="End voting"
          onCancel={() => setEndEventTarget(null)}
          onConfirm={() => {
            const target = endEventTarget;
            setEndEventTarget(null);
            void handleTransitionEvent(target.ev, target.sessionId, "complete");
          }}
        >
          End voting for <strong>{endEventTarget.ev.name}</strong>? Voters will no longer be able to
          submit ballots.
        </ConfirmDialog>
      )}

      {isSuperAdmin && resetTarget && (
        <ConfirmDialog
          title="Start new voting round"
          onCancel={() => setResetTarget(null)}
          onConfirm={() => void handleStartNewRound()}
        >
          Archive the previous votes for <strong>{resetTarget.ev.name}</strong> and prepare a fresh
          round ready to start? Past votes remain saved in session history.
        </ConfirmDialog>
      )}

      {canWrite && deleteEventTarget && (
        <ConfirmDialog
          title="Delete voting event"
          onCancel={() => setDeleteEventTarget(null)}
          onConfirm={() => void handleDeleteEvent()}
        >
          Permanently delete <strong>{deleteEventTarget.name}</strong>?
        </ConfirmDialog>
      )}

      {canWrite && deleteSessionTarget && (
        <ConfirmDialog
          title="Delete past session"
          onCancel={() => setDeleteSessionTarget(null)}
          onConfirm={() => void handleDeleteSession()}
        >
          Remove unused session <strong>{deleteSessionTarget.name}</strong> from history?
        </ConfirmDialog>
      )}

      {isSuperAdmin && overrideTarget && (
        <FormDrawer
          title={`Resolve Tie — ${overrideTarget.candidateName}`}
          onClose={() => {
            if (!overridingRef.current) setOverrideTarget(null);
          }}
        >
          <div className="st-drawer-body">
            <form onSubmit={(e) => void handleOverrideTie(e)} style={{ display: "grid", gap: 14 }}>
              <label style={{ display: "grid", gap: 6, fontSize: 13, fontWeight: 600 }}>
                Written Reason (min. 10 characters)
                <textarea
                  required
                  minLength={10}
                  maxLength={2000}
                  rows={3}
                  disabled={overriding}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.currentTarget.value)}
                  placeholder="Cite committee decision…"
                />
              </label>
              <div className="st-grid-2">
                <button
                  className="cc-secondary"
                  type="button"
                  disabled={overriding}
                  onClick={() => setOverrideTarget(null)}
                >
                  Cancel
                </button>
                <button
                  className="cc-primary"
                  type="submit"
                  disabled={overriding || overrideReason.trim().length < 10}
                >
                  {overriding ? "Saving…" : "Confirm Resolution"}
                </button>
              </div>
            </form>
          </div>
        </FormDrawer>
      )}
    </AdminLayout>
  );
}
