import { HttpError } from "../../../utils/http-error.js";
import { roundOneResultsRepository, RoundOneResultsError } from "./round-one-results.repository.js";

export type RoundOneResultsRepository = typeof roundOneResultsRepository;

export class RoundOneResultsService {
  constructor(private readonly repository: RoundOneResultsRepository) {}

  private async invoke<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof RoundOneResultsError) throw new HttpError(error.status, error.message);
      throw error;
    }
  }

  get(sessionId: string) {
    return this.invoke(() => this.repository.get(sessionId));
  }

  refresh(sessionId: string) {
    return this.invoke(() => this.repository.refresh(sessionId));
  }

  confirm(input: Parameters<RoundOneResultsRepository["confirm"]>[0]) {
    return this.invoke(() => this.repository.confirm(input));
  }
}
