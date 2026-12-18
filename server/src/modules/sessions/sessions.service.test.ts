import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SessionRecord, SessionRepository } from "./sessions.repository.js";
import { InvalidSessionTransitionError, SessionAlreadyRunningError, SessionExpiredError } from "./sessions.repository.js";
import { SessionService } from "./sessions.service.js";
import type { SessionAction } from "./sessions.schemas.js";

const eventId = "04cf41cb-eef5-4260-8f36-df4c44772c59";
const baseSession: SessionRecord = {
  id: "9cf0f952-8975-4c6f-99d7-45a831ce5d8a",
  eventId,
  eventName: "Spring Election",
  name: "Round One",
  type: "ROUND_1",
  durationSeconds: 300,
  status: "DRAFT",
  remainingMs: 300_000,
  deadlineAt: null,
  startedAt: null,
  pausedAt: null,
  completedAt: null,
  cancelledAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

function createFixture() {
  let now = 1_000_000;
  const sessions = new Map<string, SessionRecord>();
  const otherRunningEvents = new Set<string>();
  const repository: SessionRepository = {
    listEvents: async () => [{ id: eventId, name: "Spring Election", status: "DRAFT" }],
    list: async () => ({ sessions: [...sessions.values()], total: sessions.size }),
    get: async (id) => {
      let session = sessions.get(id);
      if (!session) return undefined;
      if (session.status === "RUNNING" && session.deadlineAt && session.deadlineAt.getTime() <= now) {
        otherRunningEvents.delete(session.eventId);
        session = { ...session, status: "COMPLETED", remainingMs: 0, deadlineAt: null, completedAt: new Date(now) };
        sessions.set(id, session);
      }
      return { ...session };
    },
    create: async (input) => {
      if (input.eventId !== eventId) throw new Error("event foreign key");
      const session = {
        ...baseSession,
        ...input,
        id: randomUUID(),
        status: "DRAFT",
        remainingMs: input.durationSeconds * 1000,
        deadlineAt: null,
        startedAt: null,
      };
      sessions.set(session.id, session);
      return { ...session };
    },
    update: async (id, input) => {
      const current = sessions.get(id);
      if (!current) throw new Error("missing");
      if (current.status !== "DRAFT" && current.status !== "READY") throw new InvalidSessionTransitionError("edit");
      const session = { ...current, ...input, remainingMs: input.durationSeconds ? input.durationSeconds * 1000 : current.remainingMs };
      sessions.set(id, session);
      return { ...session };
    },
    transition: async (id, action: SessionAction) => {
      let session = sessions.get(id);
      if (!session) throw new Error("missing");
      if (session.status === "RUNNING" && session.deadlineAt && session.deadlineAt.getTime() <= now) {
        session = { ...session, status: "COMPLETED", remainingMs: 0, deadlineAt: null, completedAt: new Date(now) };
        sessions.set(id, session);
      }
      const current = session;
      const invalid = (): never => { throw new InvalidSessionTransitionError(action); };
      switch (action) {
        case "ready":
          if (current.status !== "DRAFT") invalid();
          session = { ...current, status: "READY", updatedAt: new Date(now) };
          break;
        case "start":
          if (current.status !== "READY") invalid();
          if (otherRunningEvents.has(current.eventId)) throw new SessionAlreadyRunningError();
          otherRunningEvents.add(current.eventId);
          session = { ...current, status: "RUNNING", startedAt: new Date(now), deadlineAt: new Date(now + (current.remainingMs || current.durationSeconds * 1000)), updatedAt: new Date(now) };
          break;
        case "pause":
          if (current.status !== "RUNNING" || !current.deadlineAt) invalid();
          otherRunningEvents.delete(current.eventId);
          session = { ...current, status: "PAUSED", remainingMs: Math.max(0, current.deadlineAt.getTime() - now), deadlineAt: null, pausedAt: new Date(now), updatedAt: new Date(now) };
          if (!session.remainingMs) session = { ...session, status: "COMPLETED", completedAt: new Date(now), pausedAt: null };
          break;
        case "resume":
          if (current.status !== "PAUSED" || !current.remainingMs) invalid();
          if (otherRunningEvents.has(current.eventId)) throw new SessionAlreadyRunningError();
          otherRunningEvents.add(current.eventId);
          session = { ...current, status: "RUNNING", deadlineAt: new Date(now + current.remainingMs), pausedAt: null, updatedAt: new Date(now) };
          break;
        case "complete":
          if (current.status !== "RUNNING") invalid();
          otherRunningEvents.delete(current.eventId);
          session = { ...current, status: "COMPLETED", remainingMs: 0, deadlineAt: null, completedAt: new Date(now), updatedAt: new Date(now) };
          break;
        case "cancel":
          if (!(current.status === "DRAFT" || current.status === "READY" || current.status === "PAUSED")) invalid();
          session = { ...current, status: "CANCELLED", remainingMs: 0, deadlineAt: null, cancelledAt: new Date(now), updatedAt: new Date(now) };
          break;
      }
      sessions.set(id, session);
      return { ...session };
    },
  };
  return {
    service: new SessionService(repository),
    advance(milliseconds: number) { now += milliseconds; },
    currentTime() { return now; },
    runningEvents: otherRunningEvents,
  };
}

describe("session service lifecycle contract (mock repository)", () => {
  it("maps a repository expiry error to HTTP 409", async () => {
    const repository = {
      transition: async () => { throw new SessionExpiredError(); },
    } as unknown as SessionRepository;
    const service = new SessionService(repository);
    await expect(service.transition(baseSession.id, "pause")).rejects.toMatchObject({ statusCode: 409 });
  });

  it("creates a draft without starting the timer and enforces edit/ready/start transitions", async () => {
    const fixture = createFixture();
    const created = await fixture.service.create({ eventId, name: "Round One", type: "ROUND_1", durationSeconds: 300 });
    expect(created).toMatchObject({ status: "DRAFT", startedAt: null, deadlineAt: null, remainingMs: 300_000 });
    await expect(fixture.service.update(created.id, { durationSeconds: 600 })).resolves.toMatchObject({ durationSeconds: 600, status: "DRAFT" });
    await expect(fixture.service.transition(created.id, "start")).rejects.toMatchObject({ statusCode: 409 });
    await fixture.service.transition(created.id, "ready");
    const running = await fixture.service.transition(created.id, "start");
    expect(running.status).toBe("RUNNING");
    expect(running.deadlineAt?.getTime()).toBe(running.startedAt!.getTime() + 600_000);
    await expect(fixture.service.update(created.id, { durationSeconds: 900 })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("persists remaining time across pause/resume and completes expired sessions", async () => {
    const fixture = createFixture();
    const created = await fixture.service.create({ eventId, name: "Round One", type: "ROUND_1", durationSeconds: 300 });
    await fixture.service.transition(created.id, "ready");
    await fixture.service.transition(created.id, "start");
    fixture.advance(12_345);
    const paused = await fixture.service.transition(created.id, "pause");
    expect(paused).toMatchObject({ status: "PAUSED", remainingMs: 287_655, deadlineAt: null });
    fixture.advance(60_000);
    const resumed = await fixture.service.transition(created.id, "resume");
    expect(resumed.deadlineAt?.getTime()).toBe(fixture.currentTime() + 287_655);
    fixture.advance(287_655);
    await expect(fixture.service.get(created.id)).resolves.toMatchObject({ status: "COMPLETED", remainingMs: 0 });
  });

  it("does not restart completed or cancelled sessions and prevents same-event concurrent starts", async () => {
    const fixture = createFixture();
    const first = await fixture.service.create({ eventId, name: "First", type: "ROUND_1", durationSeconds: 60 });
    const second = await fixture.service.create({ eventId, name: "Second", type: "ROUND_2", durationSeconds: 60 });
    await fixture.service.transition(first.id, "ready");
    await fixture.service.transition(second.id, "ready");
    await fixture.service.transition(first.id, "start");
    await expect(fixture.service.transition(second.id, "start")).rejects.toMatchObject({ statusCode: 409 });
    await fixture.service.transition(first.id, "complete");
    await expect(fixture.service.transition(first.id, "start")).rejects.toMatchObject({ statusCode: 409 });
    await fixture.service.transition(second.id, "cancel");
    await expect(fixture.service.transition(second.id, "start")).rejects.toMatchObject({ statusCode: 409 });
    expect(fixture.runningEvents.size).toBe(0);
  });
});
