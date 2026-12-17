export interface ManagedMajor {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MajorPage {
  majors: ManagedMajor[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export type MajorStatusFilter = "all" | "active" | "inactive";
