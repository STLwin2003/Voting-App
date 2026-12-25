import { useEffect, useMemo, useRef, useState } from "react";
import { Mail, Square } from "lucide-react";
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  StatusBadge,
  TablePagination,
} from "./AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "./pagination";
import { CustomSelect } from "../ui/CustomSelect";
import {
  IconReset,
  IconSearch,
  IconShieldLock,
  IconTable,
} from "../icons/StitchIcons";
import {
  compareYearLabels,
  downloadGeneratedCodesCsv,
  extractYearFromRollNumber,
  generateVotingCodes,
  listVotingCodes,
  regenerateStudentVotingCode,
  resendVotingCodesBatch,
  sendVotingCodesBatch,
  VOTING_CODE_EMAIL_BATCH_SIZE,
  type GeneratedVotingCode,
  type ResendVotingCodeReason,
  type VotingCodeEmailStatus,
  type VotingCodeEventSummary,
  type VotingCodeGenerateMode,
  type VotingCodeRow,
  type VotingCodeStats,
} from "../../services/voting-codes";
import { unifiedElectionApi, type UnifiedEvent } from "../../services/unified-election";

type RegenerateScope = "failed" | "pending" | "all";
type RegenerateConfirmMode = "regenerate_failed" | "regenerate_pending" | "regenerate_all";

type EmailDeliveryStatus =
  | { status: "sending" }
  | { status: "sent" }
  | { status: "failed"; error: string };

interface ResendConfirmation {
  source: "panel" | "drawer";
  reason: ResendVotingCodeReason;
  userIds: string[];
  label: string;
  codeHint?: string | null;
}

function renderEmailStatusBadge(
  status: VotingCodeEmailStatus | null,
  hasEmail: boolean,
  hasCode: boolean,
  error?: string | null,
) {
  if (!hasCode) {
    return <span style={{ color: "#94a3b8", fontSize: 12 }}>—</span>;
  }
  if (!hasEmail) {
    return <span className="cc-badge is-pending"><span aria-hidden="true" />No Email</span>;
  }
  if (status === "SENT") {
    return <span className="cc-badge is-active"><span aria-hidden="true" />Sent</span>;
  }
  if (status === "FAILED") {
    return (
      <span className="cc-badge is-suspended" title={error ?? "Email delivery failed"}>
        <span aria-hidden="true" />Failed
      </span>
    );
  }
  return <span className="cc-badge is-pending"><span aria-hidden="true" />Pending</span>;
}

export function VotingCodesPanel({
  isSuperAdmin,
  initialEventId,
  onCodesChanged,
}: {
  isSuperAdmin: boolean;
  initialEventId?: string;
  onCodesChanged?: () => void;
}) {
  const [events, setEvents] = useState<UnifiedEvent[]>([]);
  const [selectedEventId, setSelectedEventId] = useState(initialEventId ?? "");
  const [selectedEventSummary, setSelectedEventSummary] = useState<VotingCodeEventSummary | null>(null);
  const [eventsLoaded, setEventsLoaded] = useState(false);

  const [rows, setRows] = useState<VotingCodeRow[]>([]);
  const [stats, setStats] = useState<VotingCodeStats>({
    totalStudents: 0,
    activeStudents: 0,
    withCodes: 0,
    withoutCodes: 0,
    usedInAnyEvent: 0,
    remainingCodes: 0,
    emailsSent: 0,
    emailsFailed: 0,
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  const [search, setSearch] = useState("");
  const [assignedFilter, setAssignedFilter] = useState<"ALL" | "ASSIGNED" | "MISSING">("ALL");
  const [emailFilter, setEmailFilter] = useState<"ALL" | VotingCodeEmailStatus>("ALL");
  const [page, setPage] = useState(1);

  const [revealedCodes, setRevealedCodes] = useState<GeneratedVotingCode[] | null>(null);
  const [csvYearFilter, setCsvYearFilter] = useState("ALL");
  const [csvMajorFilter, setCsvMajorFilter] = useState("ALL");
  const [csvDownloaded, setCsvDownloaded] = useState(false);
  const [copiedId, setCopiedId] = useState("");
  const [regenerateScope, setRegenerateScope] = useState<RegenerateScope>("all");
  const [confirmRegenerateMode, setConfirmRegenerateMode] = useState<RegenerateConfirmMode | null>(null);
  const [confirmSingle, setConfirmSingle] = useState<VotingCodeRow | null>(null);
  const [confirmResend, setConfirmResend] = useState<ResendConfirmation | null>(null);

  const [emailStatuses, setEmailStatuses] = useState<Record<string, EmailDeliveryStatus>>({});
  const [sendingEmails, setSendingEmails] = useState(false);
  const [emailBatchProgress, setEmailBatchProgress] = useState<{
    currentBatch: number;
    totalBatches: number;
    processed: number;
    total: number;
    sent: number;
    failed: number;
  } | null>(null);
  const [emailNotice, setEmailNotice] = useState("");
  const [emailError, setEmailError] = useState("");
  const cancelEmailSendRef = useRef(false);
  const actionInFlightRef = useRef(false);

  function resetDrawerState() {
    cancelEmailSendRef.current = false;
    setCsvYearFilter("ALL");
    setCsvMajorFilter("ALL");
    setCsvDownloaded(false);
    setEmailStatuses({});
    setSendingEmails(false);
    setEmailBatchProgress(null);
    setEmailNotice("");
    setEmailError("");
  }

  function closeRevealedDrawer() {
    if (sendingEmails || confirmRegenerateMode || confirmSingle || confirmResend) return;
    setRevealedCodes(null);
    resetDrawerState();
  }

  useEffect(() => {
    let active = true;
    void unifiedElectionApi
      .events()
      .then((list) => {
        if (!active) return;
        setEvents(list);
        setSelectedEventId((prev) => {
          if (prev && list.some((e) => e.id === prev)) return prev;
          const activeEv = list.find((e) => e.status === "ACTIVE");
          const upcomingEv = list.find((e) => e.status === "DRAFT");
          return activeEv?.id ?? upcomingEv?.id ?? list[0]?.id ?? "";
        });
      })
      .catch(() => {
        if (active) setEvents([]);
      })
      .finally(() => {
        if (active) setEventsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  useEffect(() => {
    if (!eventsLoaded) return;
    let active = true;
    void listVotingCodes(selectedEventId ? { eventId: selectedEventId } : {})
      .then((data) => {
        if (!active) return;
        setSelectedEventSummary(data.event);
        setRows(data.votingCodes);
        setStats(data.stats);
        setError("");
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Could not load voting codes");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [eventsLoaded, selectedEventId, reload]);

  const canGenerateOtp = Boolean(selectedEventId && selectedEventSummary?.canGenerateOtp);

  const sentEligibleRows = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.accountStatus === "ACTIVE" &&
          r.hasCode &&
          Boolean(r.email?.trim()) &&
          r.emailStatus === "SENT",
      ),
    [rows],
  );

  const failedEligibleRows = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.accountStatus === "ACTIVE" &&
          r.hasCode &&
          Boolean(r.email?.trim()) &&
          r.emailStatus === "FAILED",
      ),
    [rows],
  );

  const failedCodeCount = useMemo(
    () =>
      rows.filter(
        (r) => r.accountStatus === "ACTIVE" && r.hasCode && r.emailStatus === "FAILED",
      ).length,
    [rows],
  );

  const pendingCodeCount = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.accountStatus === "ACTIVE" &&
          r.hasCode &&
          (r.emailStatus ?? "PENDING") === "PENDING",
      ).length,
    [rows],
  );

  const selectedRegenerateCount =
    regenerateScope === "failed"
      ? failedCodeCount
      : regenerateScope === "pending"
        ? pendingCodeCount
        : stats.activeStudents;

  const selectedRegenerateMode: RegenerateConfirmMode =
    regenerateScope === "failed"
      ? "regenerate_failed"
      : regenerateScope === "pending"
        ? "regenerate_pending"
        : "regenerate_all";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (assignedFilter === "ASSIGNED" && !r.hasCode) return false;
      if (assignedFilter === "MISSING" && r.hasCode) return false;
      if (emailFilter !== "ALL" && r.emailStatus !== emailFilter) return false;
      if (q) {
        const haystacks = [r.name, r.rollNumber ?? "", r.email ?? "", r.majorCode];
        if (!haystacks.some((v) => v.toLowerCase().includes(q))) return false;
      }
      return true;
    });
  }, [rows, search, assignedFilter, emailFilter]);

  const paged = paginateRows(filtered, page, TABLE_PAGE_SIZE);

  async function handleGenerate(mode: VotingCodeGenerateMode) {
    if (!isSuperAdmin || !canGenerateOtp || !selectedEventId || busy || sendingEmails || actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setConfirmRegenerateMode(null);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await generateVotingCodes(selectedEventId, mode);
      if (result.generatedCodes.length > 0) {
        resetDrawerState();
        setRevealedCodes(result.generatedCodes);
        const label =
          mode === "regenerate_all"
            ? "voting code"
            : mode === "regenerate_failed"
              ? "failed voting code"
              : mode === "regenerate_pending"
                ? "pending voting code"
                : "new voting code";
        const verb = mode === "missing" ? "Generated" : "Regenerated";
        setNotice(
          `${verb} ${result.generatedCount} ${label}${result.generatedCount === 1 ? "" : "s"}. Save or download the CSV (No, Roll, Name, Code) now — they are shown only once.`,
        );
      } else {
        setNotice(
          mode === "regenerate_failed"
            ? "No active students with Failed email status were found to regenerate."
            : mode === "regenerate_pending"
              ? "No active students with Pending email status were found to regenerate."
              : result.skippedAlreadyAssigned > 0
                ? "Every active registered student already has an assigned voting code."
                : "No eligible student accounts found to generate codes for.",
        );
      }
      setReload((n) => n + 1);
      onCodesChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate voting codes");
    } finally {
      actionInFlightRef.current = false;
      setBusy(false);
    }
  }

  async function handleRegenerateSingle() {
    if (!confirmSingle || !canGenerateOtp || !selectedEventId || busy || sendingEmails || actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    const target = confirmSingle;
    setConfirmSingle(null);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const generated = await regenerateStudentVotingCode(selectedEventId, target.userId);
      resetDrawerState();
      setRevealedCodes([generated]);
      setNotice(
        `Regenerated voting code for ${target.name}. The previous code is now invalid.`,
      );
      setReload((n) => n + 1);
      onCodesChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not regenerate voting code");
    } finally {
      actionInFlightRef.current = false;
      setBusy(false);
    }
  }

  async function handleSendCodesByEmail(
    targetMode: "pending" | "failed_current" | "single_current",
    singleUserId?: string,
  ) {
    if (!revealedCodes || !canGenerateOtp || !selectedEventId || sendingEmails || busy || actionInFlightRef.current) return;

    const queue = revealedCodes.filter((entry) => {
      if (!entry.email?.trim()) return false;
      const status = emailStatuses[entry.userId]?.status;
      if (targetMode === "single_current") {
        return entry.userId === singleUserId && status !== "sent";
      }
      if (targetMode === "failed_current") {
        return status === "failed";
      }
      return !status;
    });
    const missingEmailCount =
      targetMode === "pending"
        ? revealedCodes.filter((entry) => !entry.email?.trim()).length
        : 0;

    if (queue.length === 0) {
      if (targetMode === "pending" && missingEmailCount === revealedCodes.length) {
        setEmailError("None of the generated students have an email address on file.");
      }
      return;
    }

    actionInFlightRef.current = true;
    cancelEmailSendRef.current = false;
    setSendingEmails(true);
    setEmailError("");
    setEmailNotice("");

    const totalBatches = Math.ceil(queue.length / VOTING_CODE_EMAIL_BATCH_SIZE);
    let offset = 0;
    let processed = 0;
    let sent = 0;
    let failed = 0;
    let stoppedEarly = false;

    try {
      do {
        const batchNumber = Math.floor(offset / VOTING_CODE_EMAIL_BATCH_SIZE) + 1;
        const batch = queue.slice(offset, offset + VOTING_CODE_EMAIL_BATCH_SIZE);

        setEmailStatuses((prev) => {
          const next = { ...prev };
          for (const entry of batch) {
            next[entry.userId] = { status: "sending" };
          }
          return next;
        });
        setEmailBatchProgress({
          currentBatch: batchNumber,
          totalBatches,
          processed,
          total: queue.length,
          sent,
          failed,
        });

        const result = await sendVotingCodesBatch(selectedEventId, batch, { batchNumber, totalBatches });

        setEmailStatuses((prev) => {
          const next = { ...prev };
          const byId = new Map(result.results.map((r) => [r.userId, r]));
          for (const entry of batch) {
            const outcome = byId.get(entry.userId);
            if (outcome?.status === "sent") {
              next[entry.userId] = { status: "sent" };
            } else {
              next[entry.userId] = {
                status: "failed",
                error: outcome?.error ?? "Email delivery failed",
              };
            }
          }
          return next;
        });

        processed += batch.length;
        sent += result.sentCount;
        failed += result.failedCount;
        offset += VOTING_CODE_EMAIL_BATCH_SIZE;

        setEmailBatchProgress({
          currentBatch: batchNumber,
          totalBatches,
          processed,
          total: queue.length,
          sent,
          failed,
        });

        if (cancelEmailSendRef.current && offset < queue.length) {
          stoppedEarly = true;
          break;
        }
      } while (offset < queue.length);

      const skippedPart =
        missingEmailCount > 0 ? `, ${missingEmailCount} skipped (no email)` : "";
      if (stoppedEarly) {
        setEmailNotice(
          `Stopped after ${processed}/${queue.length} users: ${sent} sent, ${failed} failed${skippedPart}.`,
        );
      } else {
        setEmailNotice(
          `Finished sending ${queue.length} email${queue.length === 1 ? "" : "s"} in ${totalBatches} batch${totalBatches === 1 ? "" : "es"}: ${sent} sent, ${failed} failed${skippedPart}.`,
        );
      }
      setReload((n) => n + 1);
      onCodesChanged?.();
    } catch (cause) {
      // Revert only in-flight rows that never received a response back to their prior status.
      setEmailStatuses((prev) => {
        const next = { ...prev };
        for (const [id, entry] of Object.entries(next)) {
          if (entry.status === "sending") {
            if (targetMode === "failed_current" || targetMode === "single_current") {
              next[id] = { status: "failed", error: "Retry did not complete" };
            } else {
              delete next[id];
            }
          }
        }
        return next;
      });
      setEmailError(
        cause instanceof Error
          ? `Stopped at batch ${Math.floor(offset / VOTING_CODE_EMAIL_BATCH_SIZE) + 1} of ${totalBatches}: ${cause.message}`
          : "Could not send voting code emails.",
      );
      if (processed > 0) {
        setReload((n) => n + 1);
        onCodesChanged?.();
      }
    } finally {
      actionInFlightRef.current = false;
      setSendingEmails(false);
    }
  }

  async function handleConfirmResend() {
    if (!confirmResend || !canGenerateOtp || !selectedEventId || sendingEmails || busy || actionInFlightRef.current) return;
    const request = confirmResend;
    const uniqueUserIds = [...new Set(request.userIds)];
    if (uniqueUserIds.length === 0) {
      setConfirmResend(null);
      return;
    }

    actionInFlightRef.current = true;
    cancelEmailSendRef.current = false;
    setConfirmResend(null);
    setSendingEmails(true);
    setError("");
    setNotice("");
    setEmailError("");
    setEmailNotice("");

    const totalBatches = Math.ceil(uniqueUserIds.length / VOTING_CODE_EMAIL_BATCH_SIZE);
    let offset = 0;
    let processed = 0;
    let regenerated = 0;
    let sent = 0;
    let failed = 0;
    let stoppedEarly = false;
    const previousStatuses = request.source === "drawer" ? { ...emailStatuses } : {};
    const panelCollectedCodes: GeneratedVotingCode[] = [];
    const panelCollectedStatuses: Record<string, EmailDeliveryStatus> = {};

    try {
      do {
        const batchNumber = Math.floor(offset / VOTING_CODE_EMAIL_BATCH_SIZE) + 1;
        const batchIds = uniqueUserIds.slice(offset, offset + VOTING_CODE_EMAIL_BATCH_SIZE);

        if (request.source === "drawer") {
          setEmailStatuses((prev) => {
            const next = { ...prev };
            for (const id of batchIds) {
              next[id] = { status: "sending" };
            }
            return next;
          });
        }
        setEmailBatchProgress({
          currentBatch: batchNumber,
          totalBatches,
          processed,
          total: uniqueUserIds.length,
          sent,
          failed,
        });

        const result = await resendVotingCodesBatch(selectedEventId, batchIds, {
          reason: request.reason,
          batchNumber,
          totalBatches,
        });

        const generatedById = new Map(result.generatedCodes.map((c) => [c.userId, c]));
        const outcomeById = new Map(result.results.map((r) => [r.userId, r]));

        if (request.source === "drawer") {
          setRevealedCodes((prev) => {
            if (!prev) return result.generatedCodes;
            const existingIds = new Set(prev.map((item) => item.userId));
            const updated = prev.map((item) => generatedById.get(item.userId) ?? item);
            for (const codeEntry of result.generatedCodes) {
              if (!existingIds.has(codeEntry.userId)) {
                updated.push(codeEntry);
              }
            }
            return updated;
          });
          setEmailStatuses((prev) => {
            const next = { ...prev };
            for (const id of batchIds) {
              const outcome = outcomeById.get(id);
              if (outcome?.status === "sent") {
                next[id] = { status: "sent" };
              } else {
                next[id] = {
                  status: "failed",
                  error: outcome?.error ?? "Email delivery failed",
                };
              }
            }
            return next;
          });
          setCsvDownloaded(false);
        } else {
          for (const codeEntry of result.generatedCodes) {
            panelCollectedCodes.push(codeEntry);
          }
          for (const id of batchIds) {
            const outcome = outcomeById.get(id);
            if (outcome?.status === "sent") {
              panelCollectedStatuses[id] = { status: "sent" };
            } else {
              panelCollectedStatuses[id] = {
                status: "failed",
                error: outcome?.error ?? "Email delivery failed",
              };
            }
          }
          if (panelCollectedCodes.length > 0) {
            setRevealedCodes([...panelCollectedCodes]);
            setEmailStatuses({ ...panelCollectedStatuses });
            setCsvDownloaded(false);
          }
        }

        processed += batchIds.length;
        regenerated += result.regeneratedCount;
        sent += result.sentCount;
        failed += result.failedCount;
        offset += VOTING_CODE_EMAIL_BATCH_SIZE;

        setEmailBatchProgress({
          currentBatch: batchNumber,
          totalBatches,
          processed,
          total: uniqueUserIds.length,
          sent,
          failed,
        });

        if (cancelEmailSendRef.current && offset < uniqueUserIds.length) {
          stoppedEarly = true;
          break;
        }
      } while (offset < uniqueUserIds.length);

      const summary = stoppedEarly
        ? `Stopped after ${processed}/${uniqueUserIds.length}: ${regenerated} regenerated, ${sent} sent, ${failed} failed.`
        : `Regenerated ${regenerated} code${regenerated === 1 ? "" : "s"} and processed ${uniqueUserIds.length} email${uniqueUserIds.length === 1 ? "" : "s"}: ${sent} sent, ${failed} failed.`;
      if (failed > 0) {
        setEmailNotice(
          `${summary} Failed students keep their new code hash — use Retry Current to resend the new code without regenerating.`,
        );
      } else {
        setEmailNotice(summary);
      }
      if (request.source === "panel" && panelCollectedCodes.length === 0 && failed > 0) {
        setError(summary);
      } else if (request.source === "panel") {
        setNotice(summary);
      }
      setReload((n) => n + 1);
      onCodesChanged?.();
    } catch (cause) {
      if (request.source === "drawer") {
        setEmailStatuses((prev) => {
          const next = { ...prev };
          for (const [id, entry] of Object.entries(next)) {
            if (entry.status === "sending") {
              const oldStatus = previousStatuses[id];
              if (oldStatus) next[id] = oldStatus;
              else delete next[id];
            }
          }
          return next;
        });
      }
      const message =
        cause instanceof Error
          ? `Stopped at batch ${Math.floor(offset / VOTING_CODE_EMAIL_BATCH_SIZE) + 1} of ${totalBatches}: ${cause.message}`
          : "Could not resend voting code emails.";
      if (request.source === "panel" && panelCollectedCodes.length === 0) {
        setError(message);
      } else {
        setEmailError(message);
      }
      if (regenerated > 0) {
        setReload((n) => n + 1);
        onCodesChanged?.();
      }
    } finally {
      actionInFlightRef.current = false;
      setSendingEmails(false);
    }
  }

  const revealedEmailStats = useMemo(() => {
    if (!revealedCodes) {
      return {
        total: 0,
        withEmail: 0,
        missingEmail: 0,
        sent: 0,
        failed: 0,
        pending: 0,
        sentIds: [] as string[],
        failedIds: [] as string[],
      };
    }
    let withEmail = 0;
    let sent = 0;
    let failed = 0;
    let pending = 0;
    const sentIds: string[] = [];
    const failedIds: string[] = [];
    for (const entry of revealedCodes) {
      if (!entry.email?.trim()) continue;
      withEmail += 1;
      const st = emailStatuses[entry.userId]?.status;
      if (st === "sent") {
        sent += 1;
        sentIds.push(entry.userId);
      } else if (st === "failed") {
        failed += 1;
        failedIds.push(entry.userId);
      } else if (!st) {
        pending += 1;
      }
    }
    return {
      total: revealedCodes.length,
      withEmail,
      missingEmail: revealedCodes.length - withEmail,
      sent,
      failed,
      pending,
      sentIds,
      failedIds,
    };
  }, [revealedCodes, emailStatuses]);

  const revealedYearOptions = useMemo(() => {
    if (!revealedCodes) return [];
    const years = new Set<string>();
    for (const entry of revealedCodes) {
      const year = extractYearFromRollNumber(entry.rollNumber);
      if (year) years.add(year);
    }
    return [...years].sort(compareYearLabels);
  }, [revealedCodes]);

  const hasUnknownRevealedYear = useMemo(
    () =>
      Boolean(
        revealedCodes?.some((entry) => extractYearFromRollNumber(entry.rollNumber) === null),
      ),
    [revealedCodes],
  );

  const revealedMajorOptions = useMemo(() => {
    if (!revealedCodes) return [];
    const majors = new Set<string>();
    for (const entry of revealedCodes) {
      if (entry.majorCode) majors.add(entry.majorCode);
    }
    return [...majors].sort((a, b) => a.localeCompare(b));
  }, [revealedCodes]);

  const csvFilteredCodes = useMemo(() => {
    if (!revealedCodes) return [];
    return revealedCodes.filter((entry) => {
      if (csvYearFilter !== "ALL") {
        const year = extractYearFromRollNumber(entry.rollNumber);
        if (csvYearFilter === "UNKNOWN" && year !== null) return false;
        if (csvYearFilter !== "UNKNOWN" && year !== csvYearFilter) return false;
      }
      if (csvMajorFilter !== "ALL" && entry.majorCode !== csvMajorFilter) {
        return false;
      }
      return true;
    });
  }, [revealedCodes, csvYearFilter, csvMajorFilter]);

  async function copyCode(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(""), 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section className="cc-content-card" style={{ padding: 16, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <strong style={{ fontSize: 14 }}>Voting Event Scope</strong>
          <small style={{ color: "#5f6e84", fontSize: 12.5 }}>
            {selectedEventSummary
              ? selectedEventSummary.canGenerateOtp
                ? selectedEventSummary.status === "ACTIVE"
                  ? `Active event: ${selectedEventSummary.name}${selectedEventSummary.endDate ? ` · ends ${new Date(selectedEventSummary.endDate).toLocaleString()}` : ""}`
                  : `Upcoming event: ${selectedEventSummary.name} — OTP codes can be generated now${selectedEventSummary.endDate ? ` · ends ${new Date(selectedEventSummary.endDate).toLocaleString()}` : ""}.`
                : `${selectedEventSummary.name} is ${selectedEventSummary.status === "DRAFT" ? "Upcoming" : selectedEventSummary.status.charAt(0) + selectedEventSummary.status.slice(1).toLowerCase()} — OTP generation is disabled.`
              : "No open voting event found. Create a voting event before generating OTP codes."}
          </small>
        </div>
        <CustomSelect
          aria-label="Select voting event for OTP codes"
          block={false}
          menuMinWidth={240}
          style={{ minWidth: 220 }}
          value={selectedEventId}
          disabled={sendingEmails || busy || events.length === 0}
          placeholder="No voting events"
          onChange={(nextEventId) => {
            setSelectedEventId(nextEventId);
            setRevealedCodes(null);
            resetDrawerState();
            setLoading(true);
            setPage(1);
          }}
          options={
            events.length === 0
              ? [{ value: "", label: "No voting events" }]
              : events.map((ev) => {
                  const label =
                    ev.status === "DRAFT"
                      ? "Upcoming"
                      : ev.status === "ACTIVE"
                        ? "Active"
                        : ev.status === "COMPLETED"
                          ? "Completed"
                          : "Archived";
                  return {
                    value: ev.id,
                    label: `${ev.name} (${label})`,
                  };
                })
          }
        />
      </section>

      <section aria-label="Voting code summary" className="cc-dashboard-stats">
        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head"><h2>Registered Students</h2></div>
          <div>
            <strong className="st-kpi-num">{stats.totalStudents}</strong>
            <p>{stats.activeStudents} active accounts</p>
          </div>
        </article>
        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head"><h2>Total Generated OTP</h2></div>
          <div>
            <strong className="st-kpi-num">{stats.withCodes}</strong>
            <p>Stored as keyed HMAC-SHA256 hashes</p>
          </div>
        </article>
        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head"><h2>Used OTP Codes</h2></div>
          <div>
            <strong className="st-kpi-num">{stats.usedInAnyEvent}</strong>
            <p>Redeemed in selected event</p>
          </div>
        </article>
        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head"><h2>Remaining OTP Codes</h2></div>
          <div>
            <strong className="st-kpi-num">{stats.remainingCodes}</strong>
            <p>{stats.withoutCodes} active students missing a code</p>
          </div>
        </article>
      </section>

      <section className="cc-content-card" style={{ padding: 18, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Student Voting Code Generation</h2>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "#5f6e84" }}>
            Generates one cryptographically random, unique voting code per registered student for the selected Upcoming or Active event.
            Codes are automatically deleted from MongoDB when the event ends.
          </p>
        </div>
        {isSuperAdmin && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {sentEligibleRows.length > 0 && (
              <button
                type="button"
                className="cc-secondary"
                disabled={!canGenerateOtp || busy || sendingEmails}
                onClick={() =>
                  setConfirmResend({
                    source: "panel",
                    reason: "resend_sent",
                    userIds: sentEligibleRows.map((r) => r.userId),
                    label: `${sentEligibleRows.length} student${sentEligibleRows.length === 1 ? "" : "s"} whose emails were previously sent`,
                  })
                }
              >
                <Mail width={16} height={16} />
                <span>Resend Sent Emails ({sentEligibleRows.length})</span>
              </button>
            )}
            {failedEligibleRows.length > 0 && (
              <button
                type="button"
                className="cc-secondary"
                disabled={!canGenerateOtp || busy || sendingEmails}
                onClick={() =>
                  setConfirmResend({
                    source: "panel",
                    reason: "retry_failed",
                    userIds: failedEligibleRows.map((r) => r.userId),
                    label: `${failedEligibleRows.length} student${failedEligibleRows.length === 1 ? "" : "s"} whose previous email delivery failed`,
                  })
                }
              >
                <Mail width={16} height={16} />
                <span>Retry Failed Emails ({failedEligibleRows.length})</span>
              </button>
            )}
            <div style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <CustomSelect
                aria-label="Regenerate condition"
                block={false}
                menuMinWidth={165}
                value={regenerateScope}
                disabled={!canGenerateOtp || busy || sendingEmails}
                onChange={(next) => setRegenerateScope(next as RegenerateScope)}
                options={[
                  { value: "failed", label: `Failed (${failedCodeCount})` },
                  { value: "pending", label: `Pending (${pendingCodeCount})` },
                  { value: "all", label: `All (${stats.activeStudents})` },
                ]}
              />
              <button
                type="button"
                className="cc-secondary"
                disabled={!canGenerateOtp || busy || sendingEmails || selectedRegenerateCount === 0}
                onClick={() => setConfirmRegenerateMode(selectedRegenerateMode)}
              >
                <IconReset width={16} height={16} />
                <span>
                  {regenerateScope === "failed"
                    ? `Regenerate Failed (${failedCodeCount})`
                    : regenerateScope === "pending"
                      ? `Regenerate Pending (${pendingCodeCount})`
                      : `Regenerate All (${stats.activeStudents})`}
                </span>
              </button>
            </div>
            <button
              type="button"
              className="cc-primary"
              disabled={!canGenerateOtp || busy || sendingEmails || stats.totalStudents === 0}
              title={canGenerateOtp ? "Generate missing OTP codes for this event" : "Select an Upcoming or Active voting event to generate OTP codes"}
              onClick={() => void handleGenerate("missing")}
            >
              <IconShieldLock width={16} height={16} />
              <span>{busy ? "Generating…" : "Generate Codes"}</span>
            </button>
          </div>
        )}
      </section>

      <section className="cc-content-card st-student-filters" aria-label="Voting code filters" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)" }}>
        <div className="cm-search-wrap">
          <span className="cm-search-icon" aria-hidden="true">
            <IconSearch width={18} height={18} />
          </span>
          <input
            type="search"
            aria-label="Search voting codes"
            placeholder="Search student name, roll no., or email..."
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
          />
        </div>
        <CustomSelect
          aria-label="Filter by code assignment"
          value={assignedFilter}
          onChange={(next) => {
            setAssignedFilter(next as "ALL" | "ASSIGNED" | "MISSING");
            setPage(1);
          }}
          options={[
            { value: "ALL", label: "Code Status: All" },
            { value: "ASSIGNED", label: "Assigned" },
            { value: "MISSING", label: "Missing Code" },
          ]}
        />
        <CustomSelect
          aria-label="Filter by email delivery status"
          value={emailFilter}
          onChange={(next) => {
            setEmailFilter(next as "ALL" | VotingCodeEmailStatus);
            setPage(1);
          }}
          options={[
            { value: "ALL", label: "Email Status: All" },
            { value: "SENT", label: "Sent" },
            { value: "FAILED", label: "Failed" },
            { value: "PENDING", label: "Pending" },
          ]}
        />
      </section>

      {error && <ErrorState>{error}</ErrorState>}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {loading ? (
        <LoadingState>Loading voting code status…</LoadingState>
      ) : (
        <section className="cc-content-card" style={{ padding: 16 }}>
          {filtered.length === 0 ? (
            <EmptyState>
              {rows.length === 0
                ? "No registered student accounts yet."
                : "No student accounts match these filters."}
            </EmptyState>
          ) : (
            <>
              <DataTable label="Student voting codes">
                <thead>
                  <tr>
                    <th style={{ padding: "10px 6px" }}>Student</th>
                    <th style={{ padding: "10px 6px" }}>Roll No.</th>
                    <th style={{ padding: "10px 6px" }}>Account</th>
                    <th style={{ padding: "10px 6px" }}>Code Status</th>
                    <th style={{ padding: "10px 6px" }}>Email</th>
                    <th style={{ padding: "10px 6px" }}>Masked Hint</th>
                    <th style={{ padding: "10px 6px" }}>Events Voted</th>
                    {isSuperAdmin && (
                      <th style={{ padding: "10px 6px", textAlign: "right" }}>Action</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {paged.items.map((row) => {
                    const hasEmail = Boolean(row.email?.trim());
                    return (
                    <tr key={row.userId}>
                      <td style={{ padding: "12px 6px" }}>
                        <strong style={{ display: "block" }}>{row.name}</strong>
                        <small style={{ color: "#5f6e84", fontSize: 12 }}>
                          {row.email ?? "—"} · {row.majorCode}
                        </small>
                      </td>
                      <td className="cc-tabular" style={{ padding: "12px 6px", fontSize: 13 }}>
                        {row.rollNumber ?? "—"}
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <StatusBadge status={row.accountStatus} />
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <span className={`cc-badge ${row.hasCode ? "is-active" : "is-pending"}`}>
                          <span aria-hidden="true" />
                          {row.hasCode ? `Assigned (v${row.generationVersion})` : "Missing"}
                        </span>
                      </td>
                      <td style={{ padding: "12px 6px", fontSize: 12 }}>
                        {renderEmailStatusBadge(row.emailStatus, hasEmail, row.hasCode, row.emailLastError)}
                      </td>
                      <td className="cc-tabular" style={{ padding: "12px 6px", fontFamily: "monospace", fontSize: 12, color: "#475569" }}>
                        {row.codeHint ?? "—"}
                      </td>
                      <td className="cc-tabular" style={{ padding: "12px 6px", fontSize: 13 }}>
                        {row.usedEventsCount}
                      </td>
                      {isSuperAdmin && (
                        <td style={{ padding: "12px 6px", textAlign: "right" }}>
                          <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                            {row.hasCode && (
                              <button
                                type="button"
                                className="cc-secondary"
                                style={{ minHeight: 34, padding: "0 10px", fontSize: 12 }}
                                disabled={!canGenerateOtp || busy || sendingEmails || row.accountStatus !== "ACTIVE" || !hasEmail}
                                onClick={() =>
                                  setConfirmResend({
                                    source: "panel",
                                    reason: "individual",
                                    userIds: [row.userId],
                                    label: row.name,
                                    codeHint: row.codeHint,
                                  })
                                }
                              >
                                Resend
                              </button>
                            )}
                            <button
                              type="button"
                              className="cc-secondary"
                              style={{ minHeight: 34, padding: "0 10px", fontSize: 12 }}
                              disabled={!canGenerateOtp || busy || sendingEmails || row.accountStatus === "SUSPENDED"}
                              onClick={() => setConfirmSingle(row)}
                            >
                              {row.hasCode ? "Regenerate" : "Generate"}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                  })}
                </tbody>
              </DataTable>
              <TablePagination
                page={paged.page}
                total={paged.total}
                onPageChange={setPage}
                label="Voting codes pagination"
              />
            </>
          )}
        </section>
      )}

      {revealedCodes && (
        <FormDrawer
          title="One-Time Voting Codes"
          className="is-half"
          onClose={closeRevealedDrawer}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              {revealedEmailStats.withEmail === 0 ? (
                <button type="button" className="cc-primary" disabled>
                  <Mail width={16} height={16} />
                  <span>No Student Emails</span>
                </button>
              ) : (
                <>
                  {revealedEmailStats.pending > 0 && (
                    <button
                      type="button"
                      className="cc-primary"
                      disabled={sendingEmails || busy}
                      onClick={() => void handleSendCodesByEmail("pending")}
                    >
                      <Mail width={16} height={16} />
                      <span>
                        {sendingEmails
                          ? "Sending Emails…"
                          : `Send Codes via Email (${revealedEmailStats.pending})`}
                      </span>
                    </button>
                  )}
                  {revealedEmailStats.failed > 0 && (
                    <>
                      <button
                        type="button"
                        className="cc-primary"
                        disabled={sendingEmails || busy}
                        onClick={() =>
                          setConfirmResend({
                            source: "drawer",
                            reason: "retry_failed",
                            userIds: revealedEmailStats.failedIds,
                            label: `${revealedEmailStats.failed} student${revealedEmailStats.failed === 1 ? "" : "s"} whose previous email delivery failed`,
                          })
                        }
                      >
                        <Mail width={16} height={16} />
                        <span>Retry Failed Emails ({revealedEmailStats.failed})</span>
                      </button>
                      <button
                        type="button"
                        className="cc-secondary"
                        disabled={sendingEmails || busy}
                        onClick={() => void handleSendCodesByEmail("failed_current")}
                      >
                        <Mail width={16} height={16} />
                        <span>Retry Current Failed ({revealedEmailStats.failed})</span>
                      </button>
                    </>
                  )}
                  {revealedEmailStats.sent > 0 && (
                    <button
                      type="button"
                      className="cc-secondary"
                      disabled={sendingEmails || busy}
                      onClick={() =>
                        setConfirmResend({
                          source: "drawer",
                          reason: "resend_sent",
                          userIds: revealedEmailStats.sentIds,
                          label: `${revealedEmailStats.sent} student${revealedEmailStats.sent === 1 ? "" : "s"} whose emails were previously sent`,
                        })
                      }
                    >
                      <Mail width={16} height={16} />
                      <span>Resend Sent Emails ({revealedEmailStats.sent})</span>
                    </button>
                  )}
                </>
              )}
              {sendingEmails && (
                <button
                  type="button"
                  className="cc-secondary"
                  onClick={() => {
                    cancelEmailSendRef.current = true;
                  }}
                >
                  <Square width={14} height={14} />
                  <span>Stop After Batch</span>
                </button>
              )}
              <button
                type="button"
                className="cc-secondary"
                disabled={csvFilteredCodes.length === 0}
                onClick={() => {
                  downloadGeneratedCodesCsv(csvFilteredCodes, {
                    year: csvYearFilter,
                    major: csvMajorFilter,
                  });
                  setCsvDownloaded(true);
                }}
              >
                <IconTable width={16} height={16} />
                <span>
                  {csvDownloaded
                    ? `Export CSV Again (${csvFilteredCodes.length})`
                    : `Export Codes CSV (${csvFilteredCodes.length})`}
                </span>
              </button>
              <button
                type="button"
                className="cc-secondary"
                disabled={csvFilteredCodes.length === 0}
                onClick={() => {
                  const text = [
                    "No\tRoll\tName\tCode",
                    ...csvFilteredCodes.map(
                      (c, index) => `${index + 1}\t${c.rollNumber ?? ""}\t${c.name}\t${c.code}`,
                    ),
                  ].join("\n");
                  void copyCode(text, "ALL");
                }}
              >
                <span>{copiedId === "ALL" ? "Copied All" : "Copy All"}</span>
              </button>
            </div>
            <div
              aria-label="Filter CSV export by year and major"
              style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, alignItems: "center" }}
            >
              <CustomSelect
                aria-label="Filter CSV export by year"
                value={csvYearFilter}
                onChange={(nextYear) => {
                  setCsvYearFilter(nextYear);
                  setCsvDownloaded(false);
                }}
                options={[
                  { value: "ALL", label: "Year: All" },
                  ...revealedYearOptions.map((year) => ({
                    value: year,
                    label: `Year: ${year}`,
                  })),
                  ...(hasUnknownRevealedYear
                    ? [{ value: "UNKNOWN", label: "Year: Unknown" }]
                    : []),
                ]}
              />
              <CustomSelect
                aria-label="Filter CSV export by major"
                value={csvMajorFilter}
                onChange={(nextMajor) => {
                  setCsvMajorFilter(nextMajor);
                  setCsvDownloaded(false);
                }}
                options={[
                  { value: "ALL", label: "Major: All" },
                  ...revealedMajorOptions.map((code) => ({
                    value: code,
                    label: `Major: ${code === "—" ? "Unassigned" : code}`,
                  })),
                ]}
              />
            </div>
            <small style={{ color: "#5f6e84", fontSize: 12 }}>
              Showing {csvFilteredCodes.length} of {revealedCodes.length} code{revealedCodes.length === 1 ? "" : "s"} for CSV export.
              {" "}
              Emails are sent sequentially in batches of {VOTING_CODE_EMAIL_BATCH_SIZE} students.
              {revealedEmailStats.missingEmail > 0
                ? ` ${revealedEmailStats.missingEmail} student${revealedEmailStats.missingEmail === 1 ? "" : "s"} without email will be skipped.`
                : ""}
              {" "}
              {csvDownloaded ? "CSV exported (No, Roll, Name, Code)." : "CSV columns: No, Roll, Name, Code."}
            </small>
            {emailBatchProgress && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div
                  role="progressbar"
                  aria-valuenow={emailBatchProgress.processed}
                  aria-valuemin={0}
                  aria-valuemax={emailBatchProgress.total}
                  aria-label="Voting code email sending progress"
                  style={{ width: "100%", height: 8, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}
                >
                  <div
                    style={{
                      width: `${emailBatchProgress.total > 0 ? Math.round((emailBatchProgress.processed / emailBatchProgress.total) * 100) : 0}%`,
                      height: "100%",
                      background: emailBatchProgress.failed > 0 ? "#d97706" : "#005236",
                      transition: "width 200ms ease",
                    }}
                  />
                </div>
                <small className="cc-tabular" style={{ fontSize: 12, color: "#334155" }}>
                  Batch {emailBatchProgress.currentBatch} of {emailBatchProgress.totalBatches} ({VOTING_CODE_EMAIL_BATCH_SIZE} users/batch) ·{" "}
                  {emailBatchProgress.sent} sent · {emailBatchProgress.failed} failed ·{" "}
                  {Math.max(0, emailBatchProgress.total - emailBatchProgress.processed)} remaining
                </small>
              </div>
            )}
            {emailError && <ErrorState>{emailError}</ErrorState>}
            {emailNotice && <p className="cc-feedback" role="status">{emailNotice}</p>}
            <div style={{ maxHeight: "50vh", overflow: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
              <table className="cc-table" aria-label="Newly generated voting codes">
                <thead>
                  <tr>
                    <th style={{ padding: "8px 10px" }}>No</th>
                    <th style={{ padding: "8px 10px" }}>Roll</th>
                    <th style={{ padding: "8px 10px" }}>Name</th>
                    <th style={{ padding: "8px 10px" }}>Code</th>
                    <th style={{ padding: "8px 10px" }}>Email</th>
                    <th style={{ padding: "8px 10px", textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {csvFilteredCodes.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ padding: "18px 12px", textAlign: "center", fontSize: 13, color: "#5f6e84" }}>
                        No generated voting codes match the selected Year and Major filter.
                      </td>
                    </tr>
                  ) : (
                    csvFilteredCodes.map((entry, index) => {
                      const delivery = emailStatuses[entry.userId];
                      const hasEmail = Boolean(entry.email?.trim());
                      return (
                        <tr key={entry.userId}>
                          <td className="cc-tabular" style={{ padding: "8px 10px", fontSize: 12, color: "#5f6e84" }}>
                            {index + 1}
                          </td>
                          <td className="cc-tabular" style={{ padding: "8px 10px", fontSize: 12.5, whiteSpace: "nowrap" }}>
                            {entry.rollNumber ?? "—"}
                          </td>
                          <td style={{ padding: "8px 10px" }}>
                            <strong style={{ display: "block", fontSize: 13 }}>{entry.name}</strong>
                            <small style={{ color: "#5f6e84", fontSize: 11 }}>{entry.email ?? "No email"}</small>
                          </td>
                          <td style={{ padding: "8px 10px", fontFamily: "monospace", fontWeight: 700, fontSize: 13, letterSpacing: "0.08em", whiteSpace: "nowrap" }}>
                            {entry.code}
                          </td>
                          <td style={{ padding: "8px 10px", fontSize: 12 }}>
                            {!hasEmail ? (
                              <span className="cc-badge is-pending"><span aria-hidden="true" />No Email</span>
                            ) : delivery?.status === "sent" ? (
                              <span className="cc-badge is-active"><span aria-hidden="true" />Sent</span>
                            ) : delivery?.status === "sending" ? (
                              <span className="cc-badge is-pending"><span aria-hidden="true" />Sending…</span>
                            ) : delivery?.status === "failed" ? (
                              <span
                                className="cc-badge is-suspended"
                                title={delivery.error}
                              >
                                <span aria-hidden="true" />Failed
                              </span>
                            ) : (
                              <span className="cc-badge is-pending"><span aria-hidden="true" />Pending</span>
                            )}
                          </td>
                          <td style={{ padding: "8px 10px", textAlign: "right" }}>
                            <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                              {hasEmail && delivery?.status === "failed" && (
                                <button
                                  type="button"
                                  className="cc-secondary"
                                  style={{ minHeight: 30, padding: "0 10px", fontSize: 12 }}
                                  disabled={sendingEmails || busy}
                                  title="Retry sending the current newly generated code without regenerating"
                                  onClick={() => void handleSendCodesByEmail("single_current", entry.userId)}
                                >
                                  Retry
                                </button>
                              )}
                              <button
                                type="button"
                                className="cc-secondary"
                                style={{ minHeight: 30, padding: "0 10px", fontSize: 12 }}
                                onClick={() => void copyCode(entry.code, entry.userId)}
                              >
                                {copiedId === entry.userId ? "Copied" : "Copy"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              className="cc-secondary"
              disabled={sendingEmails}
              onClick={closeRevealedDrawer}
            >
              {sendingEmails ? "Wait or Stop Sending to Close" : "Done — Close Drawer"}
            </button>
          </div>
        </FormDrawer>
      )}

      {confirmRegenerateMode && (
        <ConfirmDialog
          title={
            confirmRegenerateMode === "regenerate_failed"
              ? "Regenerate failed voting codes"
              : confirmRegenerateMode === "regenerate_pending"
                ? "Regenerate pending voting codes"
                : "Regenerate all voting codes"
          }
          onCancel={() => setConfirmRegenerateMode(null)}
          onConfirm={() => void handleGenerate(confirmRegenerateMode)}
        >
          {confirmRegenerateMode === "regenerate_failed"
            ? `This will replace voting codes for ${failedCodeCount} active student${failedCodeCount === 1 ? "" : "s"} whose previous email delivery failed and immediately invalidate their old codes. Students with Sent or Pending emails remain unchanged.`
            : confirmRegenerateMode === "regenerate_pending"
              ? `This will replace voting codes for ${pendingCodeCount} active student${pendingCodeCount === 1 ? "" : "s"} whose email status is Pending and immediately invalidate their old codes. Students with Sent or Failed emails remain unchanged.`
              : `This will replace every active student's voting code (${stats.activeStudents}) and immediately invalidate all previously distributed codes. Students who already voted in an event remain blocked from voting again in that same event.`}
        </ConfirmDialog>
      )}

      {confirmSingle && (
        <ConfirmDialog
          title={confirmSingle.hasCode ? "Regenerate student voting code" : "Generate student voting code"}
          onCancel={() => setConfirmSingle(null)}
          onConfirm={() => void handleRegenerateSingle()}
        >
          {confirmSingle.hasCode
            ? `Generate a new code for ${confirmSingle.name}? Their previous code (${confirmSingle.codeHint ?? ""}) will be invalidated immediately. Existing event vote records remain intact.`
            : `Generate a unique voting code for ${confirmSingle.name}?`}
        </ConfirmDialog>
      )}

      {confirmResend && (
        <ConfirmDialog
          title={
            confirmResend.reason === "resend_sent"
              ? "Regenerate & resend sent emails"
              : confirmResend.reason === "retry_failed"
                ? "Regenerate & retry failed emails"
                : "Regenerate & resend voting code"
          }
          onCancel={() => setConfirmResend(null)}
          onConfirm={() => void handleConfirmResend()}
        >
          {confirmResend.reason === "individual"
            ? `Generate a brand-new voting code for ${confirmResend.label} and email it? Their previous code${confirmResend.codeHint ? ` (${confirmResend.codeHint})` : ""} will be invalidated immediately, and only the new code will work. If email delivery fails, the new code hash will stay saved and you can retry sending it without regenerating.`
            : `Generate brand-new voting codes and send emails to ${confirmResend.label}? All previous codes for these students will be invalidated immediately, and only the newly generated codes will work. If any email fails, its new code hash will stay saved and marked Failed so you can retry sending it without regenerating.`}
        </ConfirmDialog>
      )}
    </div>
  );
}
