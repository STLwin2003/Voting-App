import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  StatusBadge,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
import {
  IconAdd,
  IconBarChart,
  IconCategory,
  IconCheck,
  IconDelete,
  IconEdit,
  IconEvent,
  IconPauseCircle,
  IconPlayCircle,
  IconReset,
  IconUpload,
} from "../components/icons/StitchIcons";
import { canAdminWrite, getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  createMajor,
  deleteMajor,
  listManagedMajors,
  setMajorActive,
  updateMajor,
} from "../services/majors";
import {
  unifiedElectionApi,
  type ElectionControlStatus,
  type ElectionMode,
  type MajorCsvStat,
  type MajorEventCsvPreview,
  type UnifiedCandidate,
  type UnifiedEvent,
  type UnifiedResultsResponse,
  type UnifiedSession,
  type WholeMajorEntry,
} from "../services/unified-election";
import type { MajorBadgeStyle, ManagedMajor } from "../types/major-management";
import "./events-majors-redesign.css";

const MIN_PER_GENDER = 15;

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

function deriveEventStatusDisplay(
  ev: UnifiedEvent,
  evSessions: UnifiedSession[],
): { label: string; className: string } {
  if (evSessions.some((s) => s.status === "RUNNING")) {
    return { label: "Open", className: "is-running" };
  }
  if (evSessions.some((s) => s.status === "PAUSED")) {
    return { label: "Paused", className: "is-paused" };
  }
  const nonCancelled = evSessions.filter((s) => s.status !== "CANCELLED");
  if (
    ev.status === "COMPLETED" ||
    ev.status === "ARCHIVED" ||
    (nonCancelled.length > 0 && nonCancelled.every((s) => s.status === "COMPLETED"))
  ) {
    return { label: "Closed", className: "is-archived" };
  }
  return { label: "Upcoming", className: "is-provisional" };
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<"event" | "major">("event");
  const [control, setControl] = useState<ElectionControlStatus>();
  const [events, setEvents] = useState<UnifiedEvent[]>([]);
  const [sessions, setSessions] = useState<UnifiedSession[]>([]);
  const [majors, setMajors] = useState<ManagedMajor[]>([]);
  const [eventsPage, setEventsPage] = useState(1);
  const [sessionsPage, setSessionsPage] = useState(1);
  const [scopePages, setScopePages] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editorError, setEditorError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  // Event Editor state
  const [selectedEventId, setSelectedEventId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<ElectionMode>("BY_MAJOR");
  const [hours, setHours] = useState("02");
  const [minutes, setMinutes] = useState("00");
  const [savingEvent, setSavingEvent] = useState(false);

  // Per-major single CSV state (BY_MAJOR)
  const [targetMajorId, setTargetMajorId] = useState("");
  const [stagedCsvByMajor, setStagedCsvByMajor] = useState<Record<string, MajorEventCsvPreview>>({});
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvInputKey, setCsvInputKey] = useState(0);

  // Per-major King/Queen text boxes (WHOLE)
  const [wholeRows, setWholeRows] = useState<WholeMajorRowState[]>([makeWholeRow()]);
  const [wholeRowsLoading, setWholeRowsLoading] = useState(false);

  // Major Editor state
  const [editingMajorId, setEditingMajorId] = useState("");
  const [majorName, setMajorName] = useState("");
  const [majorCode, setMajorCode] = useState("");
  const [majorBadgeStyle, setMajorBadgeStyle] = useState<MajorBadgeStyle>("gold");
  const [majorKingName, setMajorKingName] = useState("");
  const [majorKingBib, setMajorKingBib] = useState("");
  const [majorQueenName, setMajorQueenName] = useState("");
  const [majorQueenBib, setMajorQueenBib] = useState("");
  const [savingMajor, setSavingMajor] = useState(false);
  const [majorStatusBusyId, setMajorStatusBusyId] = useState("");

  // Sessions / Roster / Results / Dialogs
  const [newSessionEventId, setNewSessionEventId] = useState("");
  const [newSessionName, setNewSessionName] = useState("");
  const [sessionFormError, setSessionFormError] = useState("");
  const [creatingSession, setCreatingSession] = useState(false);
  const [sessionBusyId, setSessionBusyId] = useState("");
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

  const [deleteEventTarget, setDeleteEventTarget] = useState<UnifiedEvent | null>(null);
  const [cancelSessionTarget, setCancelSessionTarget] = useState<UnifiedSession | null>(null);
  const [resetTarget, setResetTarget] = useState<UnifiedSession | null>(null);
  const [resetName, setResetName] = useState("");
  const [deactivateMajorTarget, setDeactivateMajorTarget] = useState<ManagedMajor | null>(null);
  const [deleteMajorTarget, setDeleteMajorTarget] = useState<ManagedMajor | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);
  const savingEventRef = useRef(false);
  const savingMajorRef = useRef(false);
  const creatingSessionRef = useRef(false);
  const sessionBusyRef = useRef(false);
  const majorBusyRef = useRef(false);
  const overridingRef = useRef(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      unifiedElectionApi.control(),
      unifiedElectionApi.events(),
      unifiedElectionApi.sessions(),
      listManagedMajors({ page: 1, pageSize: 100, search: "", status: "all" }),
    ])
      .then(([ctrl, evs, sess, majorRes]) => {
        if (!active) return;
        setControl(ctrl);
        setEvents(evs);
        setSessions(sess);
        setMajors(majorRes.majors);
        const firstActiveMajor = majorRes.majors.find((m) => m.isActive);
        setTargetMajorId((prev) =>
          prev && majorRes.majors.some((m) => m.id === prev && m.isActive)
            ? prev
            : firstActiveMajor?.id ?? "",
        );
        setError("");
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Could not load events and majors");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  const activeMajors = useMemo(() => majors.filter((m) => m.isActive), [majors]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? null,
    [events, selectedEventId],
  );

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
          ["READY", "RUNNING", "PAUSED", "COMPLETED"].includes(s.status),
        )),
  );

  // Reference BY_MAJOR event whose CSV counts are shown on the Major Categories cards
  const referenceMajorEvent = useMemo(() => {
    if (selectedEvent?.electionMode === "BY_MAJOR") return selectedEvent;
    return events.find((e) => e.electionMode === "BY_MAJOR") ?? null;
  }, [selectedEvent, events]);

  const savedStatsByMajorId = useMemo(() => {
    const map = new Map<string, MajorCsvStat>();
    const list =
      selectedEvent?.electionMode === "BY_MAJOR"
        ? selectedEvent.majorCsvStats ?? []
        : referenceMajorEvent?.majorCsvStats ?? [];
    for (const stat of list) {
      map.set(stat.majorId, stat);
    }
    return map;
  }, [selectedEvent, referenceMajorEvent]);

  const currentMajorCsvMap = useMemo(() => {
    const map = new Map<string, { majorId: string; majorCode: string; boyCount: number; girlCount: number; filename: string | null; meetsMinimum: boolean; staged: boolean }>();
    if (selectedEvent?.electionMode === "BY_MAJOR") {
      for (const s of selectedEvent.majorCsvStats ?? []) {
        map.set(s.majorId, {
          majorId: s.majorId,
          majorCode: s.majorCode,
          boyCount: s.boyCount,
          girlCount: s.girlCount,
          filename: s.filename,
          meetsMinimum: s.meetsMinimum,
          staged: false,
        });
      }
    }
    for (const preview of Object.values(stagedCsvByMajor)) {
      map.set(preview.majorId, {
        majorId: preview.majorId,
        majorCode: preview.majorCode,
        boyCount: preview.boyCount,
        girlCount: preview.girlCount,
        filename: preview.filename,
        meetsMinimum: preview.meetsMinimum,
        staged: true,
      });
    }
    return map;
  }, [selectedEvent, stagedCsvByMajor]);

  function resetEventEditor() {
    setSelectedEventId("");
    setTitle("");
    setDescription("");
    setMode("BY_MAJOR");
    setHours("02");
    setMinutes("00");
    setStagedCsvByMajor({});
    setCsvInputKey((k) => k + 1);
    setWholeRows([makeWholeRow(activeMajors[0]?.id ?? "")]);
    setEditorError("");
  }

  function resetMajorEditor() {
    setEditingMajorId("");
    setMajorName("");
    setMajorCode("");
    setMajorBadgeStyle("gold");
    setMajorKingName("");
    setMajorKingBib("");
    setMajorQueenName("");
    setMajorQueenBib("");
    setEditorError("");
  }

  function closeEditorDrawer() {
    if (savingEventRef.current || savingMajorRef.current) return;
    setDrawerOpen(false);
    setEditorError("");
  }

  function startCreateNewEvent() {
    resetEventEditor();
    setEditorTab("event");
    setNotice("");
    setDrawerOpen(true);
    window.requestAnimationFrame(() => titleInputRef.current?.focus());
  }

  function loadEventIntoEditor(ev: UnifiedEvent) {
    setSelectedEventId(ev.id);
    setTitle(ev.name);
    setDescription(ev.description ?? "");
    setMode(ev.electionMode);
    const totalMins = Math.max(1, Math.round(ev.defaultDurationSeconds / 60));
    setHours(String(Math.floor(totalMins / 60)).padStart(2, "0"));
    setMinutes(String(totalMins % 60).padStart(2, "0"));
    setStagedCsvByMajor({});
    setCsvInputKey((k) => k + 1);
    setEditorError("");
    setEditorTab("event");
    setDrawerOpen(true);

    if (ev.electionMode === "BY_MAJOR") {
      const firstStat = ev.majorCsvStats?.[0];
      if (firstStat && activeMajors.some((m) => m.id === firstStat.majorId)) {
        setTargetMajorId(firstStat.majorId);
      }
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
          setWholeRows(grouped.size > 0 ? [...grouped.values()] : [makeWholeRow(activeMajors[0]?.id ?? "")]);
        })
        .catch(() => {
          setWholeRows([makeWholeRow(activeMajors[0]?.id ?? "")]);
        })
        .finally(() => {
          setWholeRowsLoading(false);
        });
    }
  }

  function loadMajorIntoEditor(major: ManagedMajor) {
    setEditingMajorId(major.id);
    setMajorName(major.name);
    setMajorCode(major.code);
    setMajorBadgeStyle(major.badgeStyle ?? "gold");
    setMajorKingName(major.kingCandidate?.name ?? "");
    setMajorKingBib(major.kingCandidate ? `#${major.kingCandidate.bibNumber.replace(/^#/, "")}` : "");
    setMajorQueenName(major.queenCandidate?.name ?? "");
    setMajorQueenBib(major.queenCandidate ? `#${major.queenCandidate.bibNumber.replace(/^#/, "")}` : "");
    setEditorError("");
    setEditorTab("major");
    setDrawerOpen(true);
  }

  async function handleCsvFileSelected(file: File | undefined) {
    if (!file) return;
    if (!targetMajorId) {
      setEditorError("Select a Target Major Category before uploading a CSV file.");
      return;
    }
    setCsvBusy(true);
    setEditorError("");
    setNotice("");
    try {
      const preview = await unifiedElectionApi.previewMajorEventCsv(file, targetMajorId);
      setStagedCsvByMajor((prev) => ({
        ...prev,
        [targetMajorId]: preview,
      }));
      if (!preview.meetsMinimum) {
        setEditorError(
          `${preview.majorCode} CSV has ${preview.boyCount} Boys and ${preview.girlCount} Girls. At least ${MIN_PER_GENDER} Boys and ${MIN_PER_GENDER} Girls are required per major.`,
        );
      } else {
        setNotice(
          `Validated ${preview.filename} for ${preview.majorCode}: ${preview.boyCount} Boys, ${preview.girlCount} Girls.`,
        );
      }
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

  function loadWholeFromMajorCategories() {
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
    setNotice(`Loaded ${populated.length} major${populated.length === 1 ? "" : "s"} from Major Categories.`);
  }

  async function handleSaveEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || savingEventRef.current || selectedEventIsImmutable) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setEditorError("Event title is required.");
      return;
    }
    const hrs = Math.max(0, Number(hours) || 0);
    const mins = Math.max(0, Math.min(59, Number(minutes) || 0));
    const defaultDurationSeconds = Math.max(60, Math.min(43_200, hrs * 3600 + mins * 60));

    let majorImportBatchIds: string[] | undefined;
    let wholeMajorEntries: WholeMajorEntry[] | undefined;

    if (mode === "BY_MAJOR") {
      const stagedList = Object.values(stagedCsvByMajor);
      for (const preview of stagedList) {
        if (!preview.meetsMinimum) {
          setEditorError(
            `${preview.majorCode} requires at least ${MIN_PER_GENDER} Boys and ${MIN_PER_GENDER} Girls (found ${preview.boyCount} Boys, ${preview.girlCount} Girls).`,
          );
          return;
        }
      }
      if (!selectedEventId && stagedList.length === 0) {
        setEditorError(
          `Upload at least one target major CSV with at least ${MIN_PER_GENDER} Boys and ${MIN_PER_GENDER} Girls.`,
        );
        return;
      }
      if (stagedList.length > 0) {
        majorImportBatchIds = stagedList.map((p) => p.batchId);
      }
    } else {
      const entries: WholeMajorEntry[] = [];
      for (let i = 0; i < wholeRows.length; i += 1) {
        const r = wholeRows[i]!;
        if (!r.majorId || !r.kingName.trim() || !normalizeBibInput(r.kingBib) || !r.queenName.trim() || !normalizeBibInput(r.queenBib)) {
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
          electionMode: mode,
          defaultDurationSeconds,
          ...(majorImportBatchIds ? { majorImportBatchIds } : {}),
          ...(wholeMajorEntries ? { wholeMajorEntries } : {}),
        });
        setStagedCsvByMajor({});
        setDrawerOpen(false);
        setNotice(`Updated event "${trimmedTitle}".`);
      } else {
        await unifiedElectionApi.createEvent({
          name: trimmedTitle,
          description: description.trim() || null,
          electionMode: mode,
          defaultDurationSeconds,
          ...(majorImportBatchIds ? { majorImportBatchIds } : {}),
          ...(wholeMajorEntries ? { wholeMajorEntries } : {}),
        });
        resetEventEditor();
        setDrawerOpen(false);
        setNotice(`Created event "${trimmedTitle}".`);
      }
      setReload((n) => n + 1);
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : "Could not save voting event");
    } finally {
      setSavingEvent(false);
      savingEventRef.current = false;
    }
  }

  async function handleSaveMajor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || savingMajorRef.current) return;

    const trimmedName = majorName.trim();
    const normalizedCode = majorCode.trim().toUpperCase();
    const trimmedKingName = majorKingName.trim();
    const normalizedKingBib = normalizeBibInput(majorKingBib);
    const trimmedQueenName = majorQueenName.trim();
    const normalizedQueenBib = normalizeBibInput(majorQueenBib);

    if ((trimmedKingName || majorKingBib.trim()) && (!trimmedKingName || !normalizedKingBib)) {
      setEditorError("Enter both King name and badge number, or leave both empty.");
      return;
    }
    if ((trimmedQueenName || majorQueenBib.trim()) && (!trimmedQueenName || !normalizedQueenBib)) {
      setEditorError("Enter both Queen name and badge number, or leave both empty.");
      return;
    }
    if (normalizedKingBib && normalizedQueenBib && normalizedKingBib === normalizedQueenBib) {
      setEditorError("King and Queen badge numbers must be different.");
      return;
    }

    savingMajorRef.current = true;
    setSavingMajor(true);
    setEditorError("");
    setError("");
    setNotice("");
    try {
      const payload = {
        name: trimmedName,
        code: normalizedCode,
        badgeStyle: majorBadgeStyle,
        kingCandidate:
          trimmedKingName && normalizedKingBib
            ? { name: trimmedKingName, bibNumber: normalizedKingBib }
            : null,
        queenCandidate:
          trimmedQueenName && normalizedQueenBib
            ? { name: trimmedQueenName, bibNumber: normalizedQueenBib }
            : null,
      };
      if (editingMajorId) {
        await updateMajor(editingMajorId, payload);
        setNotice(`Updated major ${payload.code}.`);
      } else {
        await createMajor(payload);
        setNotice(`Created major ${payload.code}.`);
      }
      resetMajorEditor();
      setDrawerOpen(false);
      setReload((n) => n + 1);
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : "Could not save major");
    } finally {
      setSavingMajor(false);
      savingMajorRef.current = false;
    }
  }

  async function handleToggleMajorActive(major: ManagedMajor) {
    if (!canWrite || majorBusyRef.current) return;
    const nextActive = !major.isActive;
    majorBusyRef.current = true;
    setMajorStatusBusyId(major.id);
    setDeactivateMajorTarget(null);
    setError("");
    setNotice("");
    try {
      await setMajorActive(major.id, nextActive);
      setNotice(`${major.code} marked ${nextActive ? "active" : "inactive"}.`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update major status");
    } finally {
      setMajorStatusBusyId("");
      majorBusyRef.current = false;
    }
  }

  async function handleDeleteMajor() {
    if (!deleteMajorTarget || majorBusyRef.current) return;
    const target = deleteMajorTarget;
    setDeleteMajorTarget(null);
    majorBusyRef.current = true;
    setMajorStatusBusyId(target.id);
    setError("");
    setNotice("");
    try {
      await deleteMajor(target.id);
      if (editingMajorId === target.id) resetMajorEditor();
      if (targetMajorId === target.id) setTargetMajorId("");
      setNotice(`Deleted major ${target.code}.`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete major");
    } finally {
      setMajorStatusBusyId("");
      majorBusyRef.current = false;
    }
  }

  async function actSession(
    sessionId: string,
    action: "ready" | "start" | "pause" | "resume" | "complete" | "cancel",
  ) {
    if (!canWrite || sessionBusyRef.current) return;
    sessionBusyRef.current = true;
    setSessionBusyId(sessionId);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.transition(sessionId, action);
      setNotice(`Session ${action} succeeded.`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} session`);
    } finally {
      setSessionBusyId("");
      sessionBusyRef.current = false;
    }
  }

  async function handleQuickEventPlayPause(ev: UnifiedEvent) {
    if (!canWrite || sessionBusyRef.current) return;
    const evSessions = sessions.filter((s) => s.eventId === ev.id);
    const runningSess = evSessions.find((s) => s.status === "RUNNING");
    const pausedSess = evSessions.find((s) => s.status === "PAUSED");
    const readySess = evSessions.find((s) => s.status === "READY");
    const draftSess = evSessions.find((s) => s.status === "DRAFT");

    sessionBusyRef.current = true;
    setSessionBusyId(ev.id);
    setError("");
    setNotice("");
    try {
      if (runningSess) {
        await unifiedElectionApi.transition(runningSess.id, "pause");
        setNotice(`Paused "${ev.name}".`);
      } else if (pausedSess) {
        await unifiedElectionApi.transition(pausedSess.id, "resume");
        setNotice(`Resumed "${ev.name}".`);
      } else if (readySess) {
        await unifiedElectionApi.transition(readySess.id, "start");
        setNotice(`Started "${ev.name}".`);
      } else if (draftSess) {
        await unifiedElectionApi.transition(draftSess.id, "ready");
        await unifiedElectionApi.transition(draftSess.id, "start");
        setNotice(`Started "${ev.name}".`);
      } else {
        if (ev.status === "COMPLETED" || ev.status === "ARCHIVED") {
          throw new Error("Closed events cannot be started.");
        }
        const created = await unifiedElectionApi.createSession({
          eventId: ev.id,
          name: `${ev.name} Session`.slice(0, 255),
        });
        const newId = String((created.session as { id: string }).id);
        await unifiedElectionApi.transition(newId, "ready");
        await unifiedElectionApi.transition(newId, "start");
        setNotice(`Created and started session for "${ev.name}".`);
      }
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not toggle event session");
    } finally {
      setSessionBusyId("");
      sessionBusyRef.current = false;
    }
  }

  async function handleCreateSession(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || creatingSessionRef.current || !newSessionEventId) return;
    creatingSessionRef.current = true;
    setCreatingSession(true);
    setSessionFormError("");
    try {
      await unifiedElectionApi.createSession({
        eventId: newSessionEventId,
        name: newSessionName.trim(),
      });
      setNewSessionEventId("");
      setNewSessionName("");
      setNotice("Created voting session.");
      setReload((n) => n + 1);
    } catch (cause) {
      setSessionFormError(cause instanceof Error ? cause.message : "Could not create session");
    } finally {
      setCreatingSession(false);
      creatingSessionRef.current = false;
    }
  }

  async function handleDeleteEvent() {
    if (!deleteEventTarget) return;
    const target = deleteEventTarget;
    setDeleteEventTarget(null);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.deleteEvent(target.id);
      if (selectedEventId === target.id) resetEventEditor();
      setNotice(`Deleted "${target.name}".`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete event");
    }
  }

  async function handleArchiveReset() {
    if (!resetTarget) return;
    const target = resetTarget;
    const replacement = resetName.trim() || `${target.name} (Reset)`;
    setResetTarget(null);
    setError("");
    setNotice("");
    try {
      await unifiedElectionApi.archiveReset(target.id, replacement);
      setNotice(`Archived "${target.name}" and created "${replacement}".`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not archive and reset session");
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
      setError(cause instanceof Error ? cause.message : "Could not load event roster");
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
      setNotice("Tie administratively resolved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resolve tie");
    } finally {
      setOverriding(false);
      overridingRef.current = false;
    }
  }

  const pagedEvents = paginateRows(events, eventsPage, TABLE_PAGE_SIZE);
  const pagedSessions = paginateRows(sessions, sessionsPage, TABLE_PAGE_SIZE);
  const selectedMajorCsv = targetMajorId ? currentMajorCsvMap.get(targetMajorId) : undefined;
  const activeMajorsCount = activeMajors.length;

  return (
    <AdminLayout title="Events & Majors">
      <div className="cc-page-heading">
        <div>
          <h1>Voting Events &amp; Major Categories</h1>
          <p>
            Configure voting sessions, schedules, engineering departments, and active ballot
            eligibility.
          </p>
        </div>
        {canWrite && (
          <button className="cc-primary" type="button" onClick={startCreateNewEvent}>
            <IconAdd width={18} height={18} />
            <span>Create New Event</span>
          </button>
        )}
      </div>

      {control && (control.votingSystemLocked || control.activeMode) && (
        <section className={control.votingSystemLocked ? "cc-error" : "em-inline-note"} role="status">
          {control.reason}
          {control.releaseRequirement && <> {control.releaseRequirement}</>}
        </section>
      )}

      {error && <ErrorState>{error}</ErrorState>}
      {notice && (
        <p className="cc-feedback" role="status">
          {notice}
        </p>
      )}

      {loading ? (
        <LoadingState>Loading voting events and major categories…</LoadingState>
      ) : (
        <div className="em-full-width">
          <div className="em-main-col">
            {/* Card 1: Voting Events */}
            <section className="cc-content-card em-card">
              <div className="em-card-head">
                <div className="em-card-title-group">
                  <span className="em-icon-tile" aria-hidden="true">
                    <IconEvent width={18} height={18} />
                  </span>
                  <div>
                    <h2>Voting Events</h2>
                    <p>Select an event row to inspect or edit its schedule and ballot rules</p>
                  </div>
                </div>
                <span className="em-pill-count">
                  {sessions.length} {sessions.length === 1 ? "Session" : "Sessions"}
                </span>
              </div>

              {events.length === 0 ? (
                <EmptyState>
                  No voting events yet. Create one using the Event Editor on the right.
                </EmptyState>
              ) : (
                <>
                  <DataTable label="Voting events">
                    <thead className="em-events-table">
                      <tr>
                        <th scope="col">Event Name</th>
                        <th scope="col">Session Type</th>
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
                        const evSessions = sessions.filter((s) => s.eventId === ev.id);
                        const statusInfo = deriveEventStatusDisplay(ev, evSessions);
                        const isRunning = evSessions.some((s) => s.status === "RUNNING");
                        const resettableSess =
                          evSessions.find((s) => s.status !== "CANCELLED") ?? null;
                        const stats = ev.majorCsvStats ?? [];
                        const rowLocked =
                          !isRunning &&
                          (ev.status === "COMPLETED" ||
                            ev.status === "ARCHIVED" ||
                            Boolean(control?.votingSystemLocked) ||
                            Boolean(
                              control?.activeMode &&
                                !evSessions.some((s) => s.id === control.activeSessionId),
                            ));

                        return (
                          <tr
                            key={ev.id}
                            className={`is-clickable${selectedEventId === ev.id ? " is-selected" : ""}`}
                            onClick={() => loadEventIntoEditor(ev)}
                          >
                            <td className="em-event-name-cell">
                              <strong>{ev.name}</strong>
                              {ev.electionMode === "BY_MAJOR" ? (
                                <small className={ev.hasCsvImport ? "is-ready" : "is-warn"}>
                                  {stats.length > 0
                                    ? stats
                                        .map((s) => `${s.majorCode}: ${s.boyCount}B/${s.girlCount}G`)
                                        .join(" · ")
                                    : "No CSV uploaded"}
                                </small>
                              ) : (
                                <small>
                                  {ev.majorCount ?? 0} major{ev.majorCount === 1 ? "" : "s"} ·{" "}
                                  {ev.candidateCount} candidates
                                </small>
                              )}
                            </td>
                            <td className="em-session-type">
                              {ev.electionMode === "BY_MAJOR"
                                ? "CSV Upload (15+ / gender)"
                                : "Text Box (2 / major)"}
                            </td>
                            <td>
                              <span className={`cc-badge ${statusInfo.className}`}>
                                <span aria-hidden="true" />
                                {statusInfo.label}
                              </span>
                            </td>
                            <td className="cc-tabular" style={{ textAlign: "right", fontWeight: 700 }}>
                              {(ev.votesCast ?? 0).toLocaleString()}
                            </td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <div className="em-row-actions">
                                {canWrite && (
                                  <button
                                    type="button"
                                    className="st-icon-btn"
                                    aria-label={`Edit ${ev.name}`}
                                    onClick={() => loadEventIntoEditor(ev)}
                                  >
                                    <IconEdit width={15} height={15} />
                                  </button>
                                )}
                                {canWrite && (
                                  <button
                                    type="button"
                                    className="st-icon-btn"
                                    disabled={rowLocked || sessionBusyId !== ""}
                                    aria-label={isRunning ? `Pause ${ev.name}` : `Start ${ev.name}`}
                                    title={isRunning ? "Pause active session" : "Start session"}
                                    onClick={() => void handleQuickEventPlayPause(ev)}
                                  >
                                    {isRunning ? (
                                      <IconPauseCircle width={16} height={16} />
                                    ) : (
                                      <IconPlayCircle width={16} height={16} />
                                    )}
                                  </button>
                                )}
                                {isSuperAdmin && (
                                  <button
                                    type="button"
                                    className="st-icon-btn"
                                    disabled={!resettableSess || sessionBusyId !== ""}
                                    aria-label={`Reset ${ev.name}`}
                                    title={resettableSess ? "Archive & reset votes" : "No session to reset"}
                                    onClick={() => {
                                      if (!resettableSess) return;
                                      setResetTarget(resettableSess);
                                      setResetName(`${resettableSess.name.slice(0, 247)} (Reset)`);
                                    }}
                                  >
                                    <IconReset width={15} height={15} />
                                  </button>
                                )}
                                {canWrite && (
                                  <button
                                    type="button"
                                    className="st-icon-btn is-danger"
                                    aria-label={`Delete ${ev.name}`}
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

            {/* Card 2: Major Categories */}
            <section className="cc-content-card em-card">
              <div className="em-card-head">
                <div className="em-card-title-group">
                  <span className="em-icon-tile is-gold" aria-hidden="true">
                    <IconCategory width={18} height={18} />
                  </span>
                  <div>
                    <h2>Major Categories</h2>
                    <p>Engineering departments eligible for Major &amp; Whole Gala ballots</p>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="em-pill-count">
                    {activeMajorsCount} Active {activeMajorsCount === 1 ? "Major" : "Majors"}
                  </span>
                  {canWrite && (
                    <button
                      type="button"
                      className="cc-secondary"
                      style={{ minHeight: 34, padding: "0 12px", fontSize: 12 }}
                      onClick={() => {
                        resetMajorEditor();
                        setEditorTab("major");
                        setDrawerOpen(true);
                      }}
                    >
                      + Add Major
                    </button>
                  )}
                </div>
              </div>

              {majors.length === 0 ? (
                <EmptyState>No majors yet. Add your first department in Major Editor.</EmptyState>
              ) : (
                <div className="em-major-grid">
                  {majors.map((major) => {
                    const badgeCls =
                      major.badgeStyle === "navy"
                        ? "cc-code is-navy"
                        : major.badgeStyle === "emerald"
                          ? "cc-code is-emerald"
                          : "cc-code";
                    const csvStat = savedStatsByMajorId.get(major.id);
                    const staged = stagedCsvByMajor[major.id];
                    const boys = staged?.boyCount ?? csvStat?.boyCount ?? 0;
                    const girls = staged?.girlCount ?? csvStat?.girlCount ?? 0;
                    const hasCsv = boys > 0 || girls > 0;
                    const csvOk = boys >= MIN_PER_GENDER && girls >= MIN_PER_GENDER;
                    const wholeLabel =
                      major.kingCandidate || major.queenCandidate
                        ? `${major.kingCandidate?.name ?? "—"} & ${major.queenCandidate?.name ?? "—"}`
                        : "Not set";

                    return (
                      <article
                        key={major.id}
                        className={`em-major-card${editorTab === "major" && editingMajorId === major.id ? " is-selected" : ""}`}
                      >
                        <div className="em-major-card-top">
                          <span className={badgeCls}>{major.code}</span>
                          <button
                            type="button"
                            role="switch"
                            className="st-switch"
                            aria-checked={major.isActive}
                            aria-label={`Toggle ${major.code} active status`}
                            disabled={!canWrite || majorStatusBusyId !== ""}
                            onClick={() => {
                              if (!canWrite) return;
                              if (major.isActive) setDeactivateMajorTarget(major);
                              else void handleToggleMajorActive(major);
                            }}
                          >
                            <span className="st-switch-thumb">
                              {major.isActive && <IconCheck width={11} height={11} />}
                            </span>
                          </button>
                        </div>

                        <h3>{major.name}</h3>

                        <div className="em-major-meta">
                          <span className={hasCsv ? (csvOk ? "is-valid" : "is-short") : undefined}>
                            CSV: {boys} Boys • {girls} Girls
                          </span>
                          <span>Whole: {wholeLabel}</span>
                        </div>

                        {canWrite && (
                          <div className="em-major-card-actions">
                            <button
                              type="button"
                              className="st-icon-btn"
                              aria-label={`Edit ${major.code}`}
                              onClick={() => loadMajorIntoEditor(major)}
                            >
                              <IconEdit width={15} height={15} />
                            </button>
                            <button
                              type="button"
                              className="st-icon-btn is-danger"
                              aria-label={`Delete ${major.code}`}
                              disabled={majorStatusBusyId !== ""}
                              onClick={() => setDeleteMajorTarget(major)}
                            >
                              <IconDelete width={15} height={15} />
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Card 3: Voting Sessions (preserves complete lifecycle & results) */}
            <section className="cc-content-card em-card">
              <div className="em-card-head">
                <div>
                  <h2 style={{ margin: 0, fontSize: 17 }}>Voting Sessions</h2>
                  <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "#5f6e84" }}>
                    Manage session lifecycle, prepare, complete, or inspect results.
                  </p>
                </div>
                {canWrite && events.length > 0 && (
                  <button
                    type="button"
                    className="cc-secondary"
                    style={{ minHeight: 34, padding: "0 12px", fontSize: 12 }}
                    onClick={() => {
                      const target =
                        events.find((e) => e.id === selectedEventId && e.status !== "COMPLETED" && e.status !== "ARCHIVED") ??
                        events.find((e) => e.status !== "COMPLETED" && e.status !== "ARCHIVED");
                      if (!target) {
                        setError("No open or draft event available to create a session.");
                        return;
                      }
                      setSessionFormError("");
                      setNewSessionEventId(target.id);
                      setNewSessionName(`${target.name} Session`.slice(0, 255));
                    }}
                  >
                    + Add Session
                  </button>
                )}
              </div>

              {sessions.length === 0 ? (
                <EmptyState>No voting sessions created yet.</EmptyState>
              ) : (
                <>
                  <DataTable label="Unified sessions">
                    <thead>
                      <tr>
                        <th scope="col">Session</th>
                        <th scope="col">Mode</th>
                        <th scope="col">Status</th>
                        <th scope="col" style={{ textAlign: "right" }}>
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedSessions.items.map((s) => {
                        const modeBlocked = Boolean(
                          control?.votingSystemLocked ||
                            (control?.activeMode && control.activeSessionId !== s.id),
                        );
                        return (
                          <tr key={s.id}>
                            <td>
                              <strong style={{ display: "block" }}>{s.name}</strong>
                              <small style={{ color: "#5f6e84" }}>{s.eventName}</small>
                            </td>
                            <td>
                              <span className="cc-code">
                                {s.electionMode === "BY_MAJOR" ? "Major" : "Whole"}
                              </span>
                            </td>
                            <td>
                              <StatusBadge
                                status={
                                  s.status as
                                    | "DRAFT"
                                    | "READY"
                                    | "RUNNING"
                                    | "PAUSED"
                                    | "COMPLETED"
                                    | "CANCELLED"
                                }
                              />
                            </td>
                            <td>
                              <div className="em-row-actions" style={{ flexWrap: "wrap" }}>
                                {canWrite && s.status === "DRAFT" && (
                                  <button
                                    className="cc-secondary"
                                    style={{ minHeight: 30, padding: "0 10px", fontSize: 12 }}
                                    disabled={sessionBusyId !== ""}
                                    onClick={() => void actSession(s.id, "ready")}
                                    type="button"
                                  >
                                    Prepare
                                  </button>
                                )}
                                {canWrite && s.status === "READY" && (
                                  <button
                                    type="button"
                                    className="st-icon-btn"
                                    aria-label="Start session"
                                    disabled={modeBlocked || sessionBusyId !== ""}
                                    onClick={() => void actSession(s.id, "start")}
                                  >
                                    <IconPlayCircle width={16} height={16} />
                                  </button>
                                )}
                                {canWrite && s.status === "RUNNING" && (
                                  <button
                                    type="button"
                                    className="st-icon-btn"
                                    aria-label="Pause session"
                                    disabled={sessionBusyId !== ""}
                                    onClick={() => void actSession(s.id, "pause")}
                                  >
                                    <IconPauseCircle width={16} height={16} />
                                  </button>
                                )}
                                {canWrite && s.status === "PAUSED" && (
                                  <button
                                    type="button"
                                    className="st-icon-btn"
                                    aria-label="Resume session"
                                    disabled={Boolean(control?.votingSystemLocked) || sessionBusyId !== ""}
                                    onClick={() => void actSession(s.id, "resume")}
                                  >
                                    <IconPlayCircle width={16} height={16} />
                                  </button>
                                )}
                                {canWrite && (s.status === "RUNNING" || s.status === "PAUSED") && (
                                  <button
                                    className="cc-secondary"
                                    style={{ minHeight: 30, padding: "0 10px", fontSize: 12 }}
                                    disabled={sessionBusyId !== ""}
                                    onClick={() => void actSession(s.id, "complete")}
                                    type="button"
                                  >
                                    Complete
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="st-icon-btn"
                                  aria-label="View results"
                                  onClick={() => void openResults(s.id)}
                                >
                                  <IconBarChart width={16} height={16} />
                                </button>
                                {isSuperAdmin && s.status !== "CANCELLED" && (
                                  <button
                                    type="button"
                                    className="st-icon-btn"
                                    aria-label="Archive & Reset"
                                    disabled={sessionBusyId !== ""}
                                    onClick={() => {
                                      setResetTarget(s);
                                      setResetName(`${s.name.slice(0, 247)} (Reset)`);
                                    }}
                                  >
                                    <IconReset width={15} height={15} />
                                  </button>
                                )}
                                {canWrite && ["DRAFT", "READY", "PAUSED"].includes(s.status) && (
                                  <button
                                    type="button"
                                    className="st-icon-btn is-danger"
                                    aria-label="Cancel session"
                                    disabled={sessionBusyId !== ""}
                                    onClick={() => setCancelSessionTarget(s)}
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
                    page={pagedSessions.page}
                    total={pagedSessions.total}
                    onPageChange={setSessionsPage}
                    label="Voting sessions pagination"
                  />
                </>
              )}
            </section>

            {/* Results & Tie Resolution Panel */}
            {(resultsLoading || resultsData) && (
              <section className="cc-content-card em-card" aria-label="Unified session results">
                <div className="em-card-head">
                  <div>
                    <h2 style={{ margin: 0, fontSize: 17 }}>
                      Results{resultsData ? ` — ${resultsData.session.name}` : ""}
                    </h2>
                    {resultsData && (
                      <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "#5f6e84" }}>
                        {resultsData.session.ballotsCast} ballots ·{" "}
                        {resultsData.session.distinctParticipants} participants
                        {resultsData.votesHidden ? " · Live counts masked" : ""}
                      </p>
                    )}
                  </div>
                  {resultsData && (
                    <button
                      type="button"
                      className="cc-secondary"
                      style={{ minHeight: 34, padding: "0 12px", fontSize: 12 }}
                      onClick={() => setResultsData(null)}
                    >
                      Close
                    </button>
                  )}
                </div>

                {resultsLoading ? (
                  <LoadingState>Calculating results…</LoadingState>
                ) : resultsData?.scopes.length === 0 ? (
                  <EmptyState>No result scopes yet for this session.</EmptyState>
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
                              {scope.majorName ? `${scope.majorName} · ` : "University-wide · "}
                              {scope.category === "KING" ? "King" : "Queen"}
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
                                ? "Administratively resolved tie"
                                : "Direct"}
                              )
                              {scope.winner.overrideReason
                                ? ` — Reason: ${scope.winner.overrideReason}`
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
                                  <td className="cc-tabular">{c.rank !== null ? `#${c.rank}` : "—"}</td>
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
                                          className="cc-secondary"
                                          style={{ minHeight: 32, padding: "0 12px", fontSize: 12 }}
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
                                          className="cc-primary"
                                          style={{ minHeight: 32, padding: "0 12px", fontSize: 12 }}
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
          </div>

          {/* Slide-Over Drawer: Event Editor | Major Editor */}
          {canWrite && drawerOpen && (
            <FormDrawer
              title={
                editorTab === "event"
                  ? selectedEventId
                    ? "Edit Event"
                    : "Create Event"
                  : editingMajorId
                    ? "Edit Major"
                    : "Add Major"
              }
              onClose={closeEditorDrawer}
            >
              <div className="st-side-panel st-drawer-form em-drawer-editor">
                <div className="em-tabs" role="tablist" aria-label="Editor tabs">
                  <button
                    type="button"
                    role="tab"
                    className="em-tab-btn"
                    aria-selected={editorTab === "event"}
                    onClick={() => {
                      setEditorTab("event");
                      setEditorError("");
                    }}
                  >
                    Event Editor
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="em-tab-btn"
                    aria-selected={editorTab === "major"}
                    onClick={() => {
                      setEditorTab("major");
                      setEditorError("");
                    }}
                  >
                    Major Editor
                  </button>
                </div>

                {editorError && <ErrorState>{editorError}</ErrorState>}

                {editorTab === "event" ? (
                  <>
                    {selectedEventIsImmutable && (
                      <p className="em-inline-note">
                        This event is <strong>{selectedEvent?.status}</strong> and can no longer be
                        edited.
                      </p>
                    )}

                    <form className="em-form" onSubmit={(e) => void handleSaveEvent(e)}>
                      <label>
                        Event Type
                        <select
                          value={mode}
                          disabled={selectedEventModeLocked || selectedEventIsImmutable}
                          onChange={(e) => {
                            const next = e.currentTarget.value as ElectionMode;
                            setMode(next);
                            setEditorError("");
                            if (next === "WHOLE" && wholeRows.length === 0) {
                              setWholeRows([makeWholeRow(activeMajors[0]?.id ?? "")]);
                            }
                          }}
                        >
                          <option value="BY_MAJOR">Major King &amp; Queen (CSV)</option>
                          <option value="WHOLE">The Whole King &amp; Queen (Text Box)</option>
                        </select>
                      </label>

                      <label>
                        Event Title
                        <input
                          ref={titleInputRef}
                          type="text"
                          required
                          maxLength={255}
                          disabled={selectedEventIsImmutable}
                          placeholder="Major King & Queen"
                          value={title}
                          onChange={(e) => setTitle(e.currentTarget.value)}
                        />
                      </label>

                      {mode === "BY_MAJOR" ? (
                        <div className="em-csv-box">
                          <label>
                            Target Major Category
                            <select
                              value={targetMajorId}
                              disabled={selectedEventRosterLocked || csvBusy || activeMajors.length === 0}
                              onChange={(e) => {
                                setTargetMajorId(e.currentTarget.value);
                                setEditorError("");
                              }}
                            >
                              {activeMajors.length === 0 ? (
                                <option value="">No active majors</option>
                              ) : (
                                activeMajors.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.code} — {m.name}
                                  </option>
                                ))
                              )}
                            </select>
                          </label>

                          <label
                            className={`em-upload-zone${selectedEventRosterLocked || csvBusy || !targetMajorId ? " is-disabled" : ""}`}
                          >
                            <input
                              key={csvInputKey}
                              type="file"
                              accept=".csv,text/csv"
                              disabled={selectedEventRosterLocked || csvBusy || !targetMajorId}
                              onChange={(e) => void handleCsvFileSelected(e.currentTarget.files?.[0])}
                            />
                            <IconUpload width={20} height={20} />
                            <strong>
                              {csvBusy ? "Validating CSV…" : "Upload Category CSV File"}
                            </strong>
                            {selectedMajorCsv ? (
                              <small className={selectedMajorCsv.meetsMinimum ? "is-ok" : "is-err"}>
                                {selectedMajorCsv.filename ?? `${selectedMajorCsv.majorCode}.csv`} •{" "}
                                {selectedMajorCsv.boyCount} Boys, {selectedMajorCsv.girlCount} Girls
                                {selectedMajorCsv.meetsMinimum
                                  ? ""
                                  : ` (min. ${MIN_PER_GENDER} each)`}
                              </small>
                            ) : (
                              <small>
                                Columns: Serial No., Roll No., Name, Gender (min. {MIN_PER_GENDER}{" "}
                                Boys &amp; {MIN_PER_GENDER} Girls)
                              </small>
                            )}
                          </label>

                          {currentMajorCsvMap.size > 0 && (
                            <div className="em-chip-list" aria-label="Uploaded major CSV pools">
                              {[...currentMajorCsvMap.values()].map((item) => (
                                <button
                                  key={item.majorId}
                                  type="button"
                                  className={`em-major-chip ${item.meetsMinimum ? "is-ok" : "is-err"}${item.majorId === targetMajorId ? " is-active" : ""}`}
                                  onClick={() => setTargetMajorId(item.majorId)}
                                >
                                  {item.majorCode}: {item.boyCount}B/{item.girlCount}G
                                  {item.staged ? " *" : ""}
                                </button>
                              ))}
                            </div>
                          )}

                          {selectedEventRosterLocked && (
                            <small style={{ color: "#ba1a1a", fontSize: 11.5 }}>
                              CSV uploads are locked after an event leaves DRAFT or has
                              READY/active/completed sessions.
                            </small>
                          )}
                          {selectedEvent && (
                            <button
                              type="button"
                              className="em-link-btn"
                              onClick={() => void openRoster(selectedEvent)}
                            >
                              View uploaded roster ({selectedEvent.candidateCount})
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="em-csv-box">
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            <button
                              type="button"
                              className="cc-secondary"
                              style={{ minHeight: 32, padding: "0 10px", fontSize: 12 }}
                              disabled={selectedEventRosterLocked || wholeRowsLoading}
                              onClick={addWholeRow}
                            >
                              + Add Major
                            </button>
                            <button
                              type="button"
                              className="cc-secondary"
                              style={{ minHeight: 32, padding: "0 10px", fontSize: 12 }}
                              disabled={selectedEventRosterLocked || wholeRowsLoading}
                              onClick={loadWholeFromMajorCategories}
                            >
                              Load from Majors
                            </button>
                          </div>

                          {wholeRowsLoading ? (
                            <small style={{ color: "#5f6e84" }}>Loading existing entries…</small>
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
                                  <span style={{ fontSize: 12, fontWeight: 700 }}>
                                    Major #{idx + 1}
                                  </span>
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
                                <select
                                  aria-label={`Major for row ${idx + 1}`}
                                  required
                                  disabled={selectedEventRosterLocked}
                                  value={row.majorId}
                                  onChange={(e) =>
                                    updateWholeRow(row.key, { majorId: e.currentTarget.value })
                                  }
                                >
                                  <option value="">Select major…</option>
                                  {activeMajors.map((m) => (
                                    <option
                                      key={m.id}
                                      value={m.id}
                                      disabled={wholeRows.some(
                                        (o) => o.key !== row.key && o.majorId === m.id,
                                      )}
                                    >
                                      {m.code} — {m.name}
                                    </option>
                                  ))}
                                </select>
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

                      <label>
                        Event Detail
                        <textarea
                          rows={3}
                          maxLength={10_000}
                          disabled={selectedEventIsImmutable}
                          placeholder="Departmental King & Queen voting from CSV candidate pools (at least 15 boys & 15 girls per major)."
                          value={description}
                          onChange={(e) => setDescription(e.currentTarget.value)}
                        />
                      </label>

                      <div style={{ display: "grid", gap: 6 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 600 }}>Session Timer</span>
                        <div className="st-grid-2">
                          <label>
                            <span className="st-sub-label">Hours</span>
                            <input
                              className="cc-tabular"
                              type="number"
                              min={0}
                              max={12}
                              disabled={selectedEventIsImmutable}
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
                              disabled={selectedEventIsImmutable}
                              value={minutes}
                              onChange={(e) => setMinutes(e.currentTarget.value)}
                            />
                          </label>
                        </div>
                      </div>

                      <div className="st-grid-2">
                        <button
                          type="button"
                          className="cc-secondary"
                          disabled={savingEvent}
                          onClick={closeEditorDrawer}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="cc-primary"
                          disabled={savingEvent || csvBusy || wholeRowsLoading || selectedEventIsImmutable}
                        >
                          {savingEvent ? "Saving…" : "Save Event"}
                        </button>
                      </div>
                    </form>
                  </>
                ) : (
                  <form className="em-form" onSubmit={(e) => void handleSaveMajor(e)}>
                    <label>
                      Major Name
                      <input
                        required
                        maxLength={255}
                        placeholder="Computer Engineering & IT"
                        value={majorName}
                        onChange={(e) => setMajorName(e.currentTarget.value)}
                      />
                    </label>

                    <label>
                      Short Code
                      <input
                        required
                        maxLength={50}
                        placeholder="CEIT"
                        value={majorCode}
                        onChange={(e) => setMajorCode(e.currentTarget.value.toUpperCase())}
                      />
                    </label>

                    <label>
                      Badge Tag Style
                      <select
                        value={majorBadgeStyle}
                        onChange={(e) => setMajorBadgeStyle(e.currentTarget.value as MajorBadgeStyle)}
                      >
                        <option value="gold">Champagne Gold</option>
                        <option value="navy">Midnight Navy</option>
                        <option value="emerald">Emerald Active</option>
                      </select>
                    </label>

                    <div style={{ display: "grid", gap: 6 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                        King Candidate{" "}
                        <small style={{ fontWeight: 400, color: "#5f6e84" }}>(Whole default)</small>
                      </span>
                      <div className="em-pair-grid">
                        <input
                          maxLength={255}
                          placeholder="Htet Aung"
                          value={majorKingName}
                          onChange={(e) => setMajorKingName(e.currentTarget.value)}
                        />
                        <input
                          className="cc-tabular"
                          maxLength={20}
                          placeholder="#12"
                          value={majorKingBib}
                          onChange={(e) => setMajorKingBib(e.currentTarget.value)}
                        />
                      </div>
                    </div>

                    <div style={{ display: "grid", gap: 6 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                        Queen Candidate{" "}
                        <small style={{ fontWeight: 400, color: "#5f6e84" }}>(Whole default)</small>
                      </span>
                      <div className="em-pair-grid">
                        <input
                          maxLength={255}
                          placeholder="Hsu Myat"
                          value={majorQueenName}
                          onChange={(e) => setMajorQueenName(e.currentTarget.value)}
                        />
                        <input
                          className="cc-tabular"
                          maxLength={20}
                          placeholder="#19"
                          value={majorQueenBib}
                          onChange={(e) => setMajorQueenBib(e.currentTarget.value)}
                        />
                      </div>
                    </div>

                    <div className="st-grid-2">
                      <button
                        type="button"
                        className="cc-secondary"
                        disabled={savingMajor}
                        onClick={closeEditorDrawer}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="cc-primary" disabled={savingMajor}>
                        {savingMajor ? "Saving…" : "Save Major"}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </FormDrawer>
          )}
        </div>
      )}

      {/* Create Session Drawer */}
      {canWrite && newSessionEventId && (
        <FormDrawer
          title="Create Voting Session"
          onClose={() => {
            if (!creatingSessionRef.current) {
              setNewSessionEventId("");
              setSessionFormError("");
            }
          }}
        >
          <div className="st-drawer-body">
            {sessionFormError && <ErrorState>{sessionFormError}</ErrorState>}
            <form onSubmit={(e) => void handleCreateSession(e)} style={{ display: "grid", gap: 14 }}>
              <label style={{ display: "grid", gap: 6, fontSize: 13, fontWeight: 600 }}>
                Session Name
                <input
                  required
                  minLength={1}
                  maxLength={255}
                  disabled={creatingSession}
                  value={newSessionName}
                  onChange={(e) => {
                    setNewSessionName(e.currentTarget.value);
                    if (sessionFormError) setSessionFormError("");
                  }}
                />
              </label>
              <div className="st-grid-2">
                <button
                  className="cc-secondary"
                  type="button"
                  disabled={creatingSession}
                  onClick={() => {
                    setNewSessionEventId("");
                    setSessionFormError("");
                  }}
                >
                  Cancel
                </button>
                <button className="cc-primary" type="submit" disabled={creatingSession}>
                  {creatingSession ? "Creating…" : "Create"}
                </button>
              </div>
            </form>
          </div>
        </FormDrawer>
      )}

      {/* Roster Drawer */}
      {rosterEvent && (
        <FormDrawer
          title={`Candidate Roster — ${rosterEvent.name}`}
          onClose={() => setRosterEvent(null)}
        >
          <div className="st-drawer-body">
            <div style={{ display: "grid", gap: 8, maxHeight: 420, overflowY: "auto" }}>
              {rosterLoading ? (
                <LoadingState>Loading roster…</LoadingState>
              ) : rosterCandidates.length === 0 ? (
                <EmptyState>No candidates configured yet.</EmptyState>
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
      {canWrite && deleteEventTarget && (
        <ConfirmDialog
          title="Delete voting event"
          onCancel={() => setDeleteEventTarget(null)}
          onConfirm={() => void handleDeleteEvent()}
        >
          Delete <strong>{deleteEventTarget.name}</strong>? Events with active sessions, locks, or
          recorded ballots cannot be deleted.
        </ConfirmDialog>
      )}

      {canWrite && deactivateMajorTarget && (
        <ConfirmDialog
          title="Deactivate major"
          onCancel={() => setDeactivateMajorTarget(null)}
          onConfirm={() => void handleToggleMajorActive(deactivateMajorTarget)}
        >
          Deactivate <strong>{deactivateMajorTarget.name}</strong>? Students will no longer be able
          to select it during registration.
        </ConfirmDialog>
      )}

      {canWrite && deleteMajorTarget && (
        <ConfirmDialog
          title="Delete major"
          onCancel={() => setDeleteMajorTarget(null)}
          onConfirm={() => void handleDeleteMajor()}
        >
          Permanently delete <strong>{deleteMajorTarget.name}</strong>? Majors referenced by
          voters, candidates, events, or ballots cannot be deleted (deactivate instead).
        </ConfirmDialog>
      )}

      {canWrite && cancelSessionTarget && (
        <ConfirmDialog
          title="Cancel voting session"
          onCancel={() => setCancelSessionTarget(null)}
          onConfirm={() => {
            const targetId = cancelSessionTarget.id;
            setCancelSessionTarget(null);
            void actSession(targetId, "cancel");
          }}
        >
          Cancel <strong>{cancelSessionTarget.name}</strong>? This releases any active mode lock.
        </ConfirmDialog>
      )}

      {isSuperAdmin && resetTarget && (
        <ConfirmDialog
          title="Archive & Reset Votes"
          onCancel={() => setResetTarget(null)}
          onConfirm={() => void handleArchiveReset()}
        >
          Archive <strong>{resetTarget.name}</strong> (historical ballots remain preserved) and
          create a fresh DRAFT session named <strong>{resetName}</strong>?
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
                  placeholder="Cite committee resolution or tie-break policy decision…"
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
                  {overriding ? "Confirming…" : "Confirm Resolution"}
                </button>
              </div>
            </form>
          </div>
        </FormDrawer>
      )}
    </AdminLayout>
  );
}
