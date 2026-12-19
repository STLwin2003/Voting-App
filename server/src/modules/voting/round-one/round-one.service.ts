import { HttpError } from "../../../utils/http-error.js";
import { roundOneVotingRepository, RoundOneVotingError } from "./round-one.repository.js";

export type RoundOneVotingRepository = typeof roundOneVotingRepository;

export class RoundOneVotingService {
  constructor(private readonly repository: RoundOneVotingRepository) {}

  private async invoke<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error: unknown) {
      if (error instanceof RoundOneVotingError) throw new HttpError(error.status, error.message);
      throw error;
    }
  }

  listSessions(voterId: string) { return this.invoke(() => this.repository.listSessions(voterId)); }
  getProgress(voterId: string, sessionId: string) { return this.invoke(() => this.repository.getProgress(voterId, sessionId)); }
  listContestants(voterId: string, sessionId: string, majorId: string) {
    return this.invoke(() => this.repository.listContestants(voterId, sessionId, majorId));
  }
  submitBallot(input: Parameters<RoundOneVotingRepository["submitBallot"]>[0]) {
    return this.invoke(() => this.repository.submitBallot(input));
  }
}
