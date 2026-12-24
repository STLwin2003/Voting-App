export const TABLE_PAGE_SIZE = 20;

export function paginateRows<T>(
  rows: readonly T[],
  page: number,
  pageSize = TABLE_PAGE_SIZE,
): {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: T[];
} {
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (safePage - 1) * pageSize;
  return {
    page: safePage,
    pageSize,
    total,
    totalPages,
    items: rows.slice(startIndex, startIndex + pageSize),
  };
}
