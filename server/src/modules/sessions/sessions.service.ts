import { HttpError } from "../../utils/http-error.js";
import type { SessionRepository } from "./sessions.repository.js";
import {
  InvalidSessionTransitionError,
  SessionAlreadyRunningError,
  SessionEventNotFoundError,
  SessionNotFoundError,
  SessionExpiredError,
  SessionNoActiveMajorsError,
  SessionRoundTwoResultsError,
  SessionRoundTwoSourceError,
} from "./sessions.repository.js";
import type {
  CreateSessionInput,
  SessionAction,
  SessionListQuery,
  UpdateSessionInput,
} from "./sessions.schemas.js";
import { TieBreakError } from "../voting/tie-break/tie-break.repository.js";

export class SessionService {
  constructor(private readonly repository: SessionRepository) {}

  listEvents() {
    return this.repository.listEvents();
  }

  list(query: SessionListQuery) {
    return this.repository.list(query);
  }

  async get(id: string) {
    const session = await this.repository.get(id);
    if (!session) throw new HttpError(404, "Voting session was not found");
    return session;
  }

  async create(input: CreateSessionInput) {
    try {
      return await this.repository.create(input);
    } catch (error: unknown) {
      this.mapRepositoryError(error);
      throw error;
    }
  }

  async update(id: string, input: UpdateSessionInput) {
    try {
      return await this.repository.update(id, input);
    } catch (error: unknown) {
      this.mapRepositoryError(error);
      throw error;
    }
  }

  async transition(id: string, action: SessionAction) {
    try {
      return await this.repository.transition(id, action);
    } catch (error: unknown) {
      this.mapRepositoryError(error);
      throw error;
    }
  }

  private mapRepositoryError(error: unknown): void {
    if (error instanceof TieBreakError) throw new HttpError(error.status, error.message);
    if (error instanceof SessionNotFoundError) throw new HttpError(404, error.message);
    if (error instanceof SessionEventNotFoundError) throw new HttpError(404, error.message);
    if (error instanceof InvalidSessionTransitionError) throw new HttpError(409, error.message);
    if (error instanceof SessionAlreadyRunningError) throw new HttpError(409, error.message);
    if (error instanceof SessionExpiredError) throw new HttpError(409, error.message);
    if (error instanceof SessionNoActiveMajorsError) throw new HttpError(409, error.message);
    if (error instanceof SessionRoundTwoSourceError) throw new HttpError(error.statusCode, error.message);
    if (error instanceof SessionRoundTwoResultsError) throw new HttpError(409, error.message);
  }
}
