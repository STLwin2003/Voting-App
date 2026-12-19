import { HttpError } from "../../../utils/http-error.js";
import { roundTwoVotingRepository, RoundTwoVotingError } from "./round-two.repository.js";

export type RoundTwoVotingRepository = typeof roundTwoVotingRepository;

export class RoundTwoVotingService {
  constructor(private readonly repository: RoundTwoVotingRepository) {}

  private async invoke<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof RoundTwoVotingError) throw new HttpError(error.status, error.message);
      throw error;
    }
  }

  listSessions() {
    return this.invoke(() => this.repository.listSessions());
  }

  listFinalists(sessionId: string) {
    return this.invoke(() => this.repository.listFinalists(sessionId));
  }

  getParticipation(sessionId: string, voterId: string) {
    return this.invoke(() => this.repository.getParticipation(sessionId, voterId));
  }

  submitBallot(input: Parameters<RoundTwoVotingRepository["submitBallot"]>[0]) {
    return this.invoke(() => this.repository.submitBallot(input));
  }
}
