import { useEffect, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import { DataTable, EmptyState, ErrorState, FormDrawer, LoadingState, StatusBadge } from "../components/admin/AdminControls";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { listManagedMajors } from "../services/majors";
import { getStudent, listStudents } from "../services/students";
import type { ManagedMajor } from "../types/major-management";
import type { StudentProfile } from "../types/students";
import "./student-directory-page.css";

function message(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed";
}

function registrationDate(date: string) {
  return new Date(date).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

async function loadMajorOptions() {
  const first = await listManagedMajors({ page: 1, pageSize: 100, search: "", status: "all" });
  const majors = [...first.majors];
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const result = await listManagedMajors({ page, pageSize: 100, search: "", status: "all" });
    majors.push(...result.majors);
  }
  return majors;
}

export function StudentDirectoryPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <StudentDirectory />;
}

function StudentDirectory() {
  const [majors, setMajors] = useState<ManagedMajor[]>([]);
  const [majorError, setMajorError] = useState("");
  const [students, setStudents] = useState<StudentProfile[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [majorId, setMajorId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [profile, setProfile] = useState<StudentProfile>();
  const [profileError, setProfileError] = useState("");
  const [profileLoading, setProfileLoading] = useState(false);

  useEffect(() => {
    let current = true;
    void loadMajorOptions().then((result) => { if (current) setMajors(result); })
      .catch((cause: unknown) => { if (current) setMajorError(message(cause)); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    void listStudents({ page, search, majorId }).then((result) => {
      if (!current) return;
      setStudents(result.students); setPages(result.pagination.totalPages);
      setTotal(result.pagination.total); setError("");
    }).catch((cause: unknown) => { if (current) setError(message(cause)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [page, search, majorId, reload]);

  useEffect(() => {
    if (!selectedId) return;
    let current = true;
    void getStudent(selectedId).then((result) => { if (current) setProfile(result); })
      .catch((cause: unknown) => { if (current) setProfileError(message(cause)); })
      .finally(() => { if (current) setProfileLoading(false); });
    return () => { current = false; };
  }, [selectedId]);

  function openProfile(id: string) {
    setProfile(undefined); setProfileError(""); setProfileLoading(true); setSelectedId(id);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSearch(input.trim()); setPage(1); setLoading(true);
    setReload((value) => value + 1);
  }

  function clearFilters() {
    setInput(""); setSearch(""); setMajorId(""); setPage(1); setLoading(true);
    setReload((value) => value + 1);
  }

  const profileButton = (student: StudentProfile) => <button className="cc-text-button" type="button"
    onClick={() => openProfile(student.id)} aria-label={`View profile for ${student.name}`}>View profile</button>;

  return <AdminLayout title="Student Directory">
    <div className="cc-page-heading">
      <div><p className="cc-eyebrow">University roster</p><h1>Student Directory</h1>
        <p>Browse registered students and their academic information.</p></div>
    </div>
    <section className="cc-content-card cc-student-directory" aria-label="Student directory">
      <div className="cc-list-toolbar"><div><h2>Students</h2><p>{total} {total === 1 ? "student" : "students"}</p></div></div>
      <div className="cc-student-filters">
        <form className="cc-search" role="search" onSubmit={submitSearch}>
          <label className="visually-hidden" htmlFor="student-search">Search students</label>
          <input id="student-search" value={input} maxLength={100} placeholder="Search name or roll number"
            onChange={(event) => setInput(event.target.value)} />
          <button className="cc-secondary" type="submit">Search</button>
        </form>
        <label>Major<select value={majorId} onChange={(event) => {
          setMajorId(event.target.value); setPage(1); setLoading(true);
        }}><option value="">All majors</option>
          {majors.map((major) => <option key={major.id} value={major.id}>{major.name}</option>)}
        </select></label>
        <button className="cc-secondary" type="button" onClick={clearFilters}>Clear filters</button>
      </div>
      {majorError && <ErrorState>Could not load major filters. {majorError}</ErrorState>}
      {loading ? <LoadingState>Loading students…</LoadingState>
        : error ? <><ErrorState>{error}</ErrorState><button className="cc-secondary" type="button"
          onClick={() => { setLoading(true); setReload((value) => value + 1); }}>Retry</button></>
        : students.length === 0 ? <EmptyState>No students match your filters.</EmptyState>
        : <>
          <div className="cc-student-desktop"><DataTable label="Students">
            <thead><tr><th scope="col">Student</th><th scope="col">Roll number</th><th scope="col">Major</th>
              <th scope="col">Status</th><th scope="col">Registered</th><th scope="col">Profile</th></tr></thead>
            <tbody>{students.map((student) => <tr key={student.id}><td><strong>{student.name}</strong></td>
              <td>{student.rollNumber}</td><td>{student.majorName}</td><td><StatusBadge status={student.status} /></td>
              <td>{registrationDate(student.createdAt)}</td><td>{profileButton(student)}</td></tr>)}</tbody>
          </DataTable></div>
          <div className="cc-student-mobile">{students.map((student) => <article className="cc-major-card" key={student.id}>
            <div className="cc-card-top"><span className="cc-code">{student.rollNumber}</span><StatusBadge status={student.status} /></div>
            <h3>{student.name}</h3><p>{student.majorName}</p><small>Registered {registrationDate(student.createdAt)}</small>
            <div className="cc-row-actions">{profileButton(student)}</div>
          </article>)}</div>
        </>}
      <footer className="cc-pagination"><span>Page {pages ? page : 0} of {pages}</span><div>
        <button className="cc-secondary" type="button" disabled={page <= 1 || loading}
          onClick={() => { setLoading(true); setPage((value) => value - 1); }}>Previous</button>
        <button className="cc-secondary" type="button" disabled={page >= pages || loading}
          onClick={() => { setLoading(true); setPage((value) => value + 1); }}>Next</button>
      </div></footer>
    </section>
    {selectedId && <FormDrawer title="Student profile" onClose={() => setSelectedId(undefined)}>
      <div className="cc-student-profile">
        {profileLoading ? <LoadingState>Loading profile…</LoadingState>
          : profileError ? <ErrorState>{profileError}</ErrorState>
          : profile && <><h3>{profile.name}</h3><StatusBadge status={profile.status} />
            <dl><dt>Roll number</dt><dd>{profile.rollNumber}</dd><dt>Major</dt><dd>{profile.majorName}</dd>
              <dt>Registered</dt><dd>{registrationDate(profile.createdAt)}</dd></dl></>}
      </div>
    </FormDrawer>}
  </AdminLayout>;
}
