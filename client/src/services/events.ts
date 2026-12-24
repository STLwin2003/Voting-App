import { config } from "../lib/config";
import { getAccessToken } from "./auth";
import type { EventDetail, EventPage, EventRecord, EventSessionSummary, EventStatus, ManagedEvent } from "../types/events";
function record(v: unknown): v is Record<string, unknown> { return typeof v === "object" && v !== null; }
async function request(path: string, init: RequestInit = {}) {
  const token = getAccessToken(); if (!token) throw new Error("Sign in with an administrator account to continue");
  const response = await fetch(`${config.apiBaseUrl}${path}`, { ...init, credentials: "include", headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers } });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(record(body) && typeof body.message === "string" ? body.message : "The request could not be completed");
  return body;
}
function isEventFields(v: unknown): v is EventRecord & Record<string, unknown> { return record(v) && typeof v.id === "string" && typeof v.name === "string" && (typeof v.description === "string" || v.description === null) && ["DRAFT","ACTIVE","COMPLETED","ARCHIVED"].includes(String(v.status)) && typeof v.createdAt === "string" && typeof v.updatedAt === "string"; }
function isSessionSummary(session: unknown): session is EventSessionSummary {
  return record(session) && typeof session.id === "string" && typeof session.name === "string" &&
    typeof session.type === "string" && typeof session.status === "string" && typeof session.createdAt === "string";
}
function isListItem(v: unknown): v is ManagedEvent { return record(v) && isEventFields(v) && typeof v.sessionCount === "number" && typeof v.runningSessionCount === "number"; }
export async function listEvents(input: {page:number; pageSize:number; search:string; status:"all"|EventStatus}): Promise<EventPage> { const q=new URLSearchParams({page:String(input.page),page_size:String(input.pageSize),search:input.search,status:input.status}); const b=await request(`/events?${q}`); if(!record(b)||!Array.isArray(b.events)||!b.events.every(isListItem)||!record(b.pagination)) throw new Error("Invalid event list response"); return {events:b.events,pagination:b.pagination as EventPage["pagination"]}; }
export async function getEvent(id: string): Promise<EventDetail> {
  const body = await request(`/events/${encodeURIComponent(id)}`);
  if (!record(body) || !isEventFields(body.event) || !record(body.event) ||
    !Array.isArray(body.event.sessions) || !body.event.sessions.every(isSessionSummary)) {
    throw new Error("Invalid event response");
  }
  return { ...body.event, sessions: body.event.sessions };
}
export async function saveEvent(input:{name:string;description:string|null}, id?:string):Promise<EventRecord> { const b=await request(id?`/events/${encodeURIComponent(id)}`:"/events",{method:id?"PATCH":"POST",body:JSON.stringify(input)}); if(!record(b)||!isEventFields(b.event)) throw new Error("Invalid event response"); return b.event; }
export async function setEventStatus(id:string,status:EventStatus):Promise<EventRecord> { const b=await request(`/events/${encodeURIComponent(id)}/status`,{method:"PATCH",body:JSON.stringify({status})}); if(!record(b)||!isEventFields(b.event)) throw new Error("Invalid event response"); return b.event; }
