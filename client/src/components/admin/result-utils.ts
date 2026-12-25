export interface RankedEntry<T> {
  item: T;
  rank: number | null;
  isTopTied: boolean;
  isTopLeader: boolean;
}

/**
 * Standard competition ranking (1, 1, 3) for display only.
 * The backend remains the authoritative source for statuses and winners.
 * Zero-vote entries receive rank null. Never breaks ties automatically.
 */
export function rankByVotes<T>(
  items: T[],
  getVotes: (item: T) => number | null | undefined,
  getTieBreaker: (item: T) => string,
): RankedEntry<T>[] {
  const voteCounts = items.map((item) => getVotes(item) ?? null);
  const numericVotes = voteCounts.filter((count): count is number => typeof count === "number");
  const maxVotes = numericVotes.length > 0 ? Math.max(...numericVotes) : 0;
  const topCount = maxVotes > 0 ? numericVotes.filter((v) => v === maxVotes).length : 0;

  return items
    .map((item) => {
      const votes = getVotes(item);
      if (typeof votes !== "number") {
        return { item, rank: null, isTopTied: false, isTopLeader: false };
      }
      const ahead = numericVotes.filter((other) => other > votes).length;
      const rank = votes > 0 ? ahead + 1 : null;
      const isTop = votes === maxVotes && maxVotes > 0;
      return {
        item,
        rank,
        isTopTied: isTop && topCount > 1,
        isTopLeader: isTop && topCount === 1,
      };
    })
    .sort((a, b) => {
      const av = getVotes(a.item);
      const bv = getVotes(b.item);
      if (av === null || av === undefined) {
        return bv === null || bv === undefined
          ? getTieBreaker(a.item).localeCompare(getTieBreaker(b.item))
          : 1;
      }
      if (bv === null || bv === undefined) return -1;
      return bv - av || getTieBreaker(a.item).localeCompare(getTieBreaker(b.item));
    });
}

export function formatResultDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export interface CategoryTitleLabels {
  king: string;
  queen: string;
  pair: string;
}

export function getCategoryTitles(
  source?: {
    electionMode?: "BY_MAJOR" | "WHOLE";
    kingTitle?: string | null;
    queenTitle?: string | null;
  } | null,
): CategoryTitleLabels {
  if (source?.electionMode === "BY_MAJOR") {
    const customKing = source.kingTitle?.trim() || "";
    const customQueen = source.queenTitle?.trim() || "";
    if (customKing || customQueen) {
      return {
        king: customKing,
        queen: customQueen,
        pair: [customKing, customQueen].filter(Boolean).join(" & "),
      };
    }
  }
  return { king: "King", queen: "Queen", pair: "King & Queen" };
}
