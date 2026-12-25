import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router";
import { motion } from "framer-motion";
import { ShieldCheck } from "lucide-react";
import { CustomSelect } from "../components/ui/CustomSelect";
import { PageTransition } from "../components/voter/PageTransition";
import { CrownEmblem } from "../components/voter/VoterEmblems";
import { fadeUpItem } from "../components/voter/motion";
import {
  getAccessToken,
  getAuthenticatedUser,
  listLoginTeachers,
  loginTeacher,
  type LoginTeacherOption,
} from "../services/auth";

export function TeacherLoginPage() {
  const existingUser = getAuthenticatedUser();
  if (getAccessToken() && existingUser) {
    if (existingUser.role === "ADMIN" || existingUser.role === "SUPER_ADMIN") {
      return <Navigate replace to="/admin/dashboard" />;
    }
    return <Navigate replace to="/vote" />;
  }
  return <TeacherLoginForm />;
}

function TeacherLoginForm() {
  const navigate = useNavigate();
  const [teachers, setTeachers] = useState<LoginTeacherOption[]>([]);
  const [loadingTeachers, setLoadingTeachers] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [department, setDepartment] = useState("");
  const [teacherName, setTeacherName] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void listLoginTeachers()
      .then((list) => {
        if (!active) return;
        setTeachers(list);
        setLoadError("");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setLoadError(
          cause instanceof Error
            ? cause.message
            : "Could not load faculty list.",
        );
      })
      .finally(() => {
        if (active) setLoadingTeachers(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const teacher of teachers) {
      if (teacher.departmentName.trim()) set.add(teacher.departmentName.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [teachers]);

  const departmentTeachers = useMemo(
    () =>
      teachers
        .filter((t) => t.departmentName.trim() === department)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [teachers, department],
  );

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");

    if (!department) {
      setError("Please select your department.");
      return;
    }
    if (!teacherName) {
      setError("Please select your name.");
      return;
    }

    setSubmitting(true);
    try {
      const user = await loginTeacher({ department, name: teacherName });
      if (user.role === "ADMIN" || user.role === "SUPER_ADMIN") {
        navigate("/admin/dashboard", { replace: true });
        return;
      }
      navigate("/vote", { replace: true });
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not sign in with the selected department and name.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageTransition>
      <div
        className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
        style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
      >
        <main className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[440px] mx-auto">
          <motion.div
            variants={fadeUpItem}
            initial="hidden"
            animate="visible"
            custom={0.04}
            className="text-center mb-6 sm:mb-8"
          >
            <CrownEmblem />

            <h1
              className="mt-5 text-[26px] sm:text-[32px] font-bold text-[#0F172A] tracking-tight leading-tight"
              style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
            >
              Faculty &amp; Teacher Portal
            </h1>

            <p className="mt-2.5 text-[13px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[310px] sm:max-w-[350px] mx-auto">
              Select your department and name to vote in The Whole King &amp;
              Queen election.
            </p>
          </motion.div>

          <motion.div
            variants={fadeUpItem}
            initial="hidden"
            animate="visible"
            custom={0.12}
            className="w-full bg-white rounded-[22px] sm:rounded-[24px] border border-[#E6EAF0] shadow-[0_8px_30px_rgba(15,23,42,0.04)] p-5 sm:p-7"
          >
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-4 sm:space-y-5"
              noValidate
            >
              {(error || loadError) && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"
                >
                  {error || loadError}
                </div>
              )}

              {!loadingTeachers && !loadError && departments.length === 0 && (
                <p
                  role="status"
                  className="px-3.5 py-2.5 rounded-xl bg-[#FDF4DC] border border-[#E6CA8A] text-[#6B4E16] text-xs font-medium"
                >
                  No faculty records available yet. Please contact the election
                  administrator.
                </p>
              )}

              <div>
                <label
                  htmlFor="teacher-department"
                  className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
                >
                  Department
                </label>
                <CustomSelect
                  id="teacher-department"
                  variant="voter"
                  value={department}
                  disabled={loadingTeachers || departments.length === 0}
                  placeholder={
                    loadingTeachers
                      ? "Loading departments…"
                      : "Select your department"
                  }
                  onChange={(nextDept) => {
                    setDepartment(nextDept);
                    setTeacherName("");
                    if (error) setError("");
                  }}
                  options={departments.map((dept) => ({
                    value: dept,
                    label: dept,
                  }))}
                />
              </div>

              <div>
                <label
                  htmlFor="teacher-name"
                  className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
                >
                  Name
                </label>
                <CustomSelect
                  id="teacher-name"
                  variant="voter"
                  value={teacherName}
                  disabled={!department || departmentTeachers.length === 0}
                  placeholder={
                    !department
                      ? "Select your department first"
                      : "Select your name"
                  }
                  onChange={(nextName) => {
                    setTeacherName(nextName);
                    if (error) setError("");
                  }}
                  options={departmentTeachers.map((teacher) => ({
                    value: teacher.name,
                    label: teacher.name,
                  }))}
                />
              </div>

              <button
                type="submit"
                disabled={
                  submitting || loadingTeachers || departments.length === 0
                }
                className="w-full h-12 sm:h-[52px] !mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all cursor-pointer"
              >
                {submitting ? "Signing in…" : "Sign In"}
              </button>
            </form>
          </motion.div>
        </main>

        <footer className="pt-8 sm:pt-10 pb-1 flex items-center justify-center gap-2 text-[11.5px] sm:text-[12px] text-[#64748B] text-center max-w-[360px] mx-auto leading-snug">
          <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
          <span>Department-verified faculty access • 2026 University Gala</span>
        </footer>
      </div>
    </PageTransition>
  );
}
