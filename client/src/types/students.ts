export interface StudentProfile {
  id: string;
  name: string;
  rollNumber: string;
  majorId: string;
  majorName: string;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: string;
}

export interface StudentPage {
  students: StudentProfile[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}
