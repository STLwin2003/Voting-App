import { Suspense, lazy, type ReactNode } from "react";

export const MajorManagementPage = lazy(() =>
  import("../pages/major-management-page").then((m) => ({ default: m.MajorManagementPage })),
);
export const ContestantImportPage = lazy(() =>
  import("../pages/contestant-import-page").then((m) => ({ default: m.ContestantImportPage })),
);
export const AdminDashboardPage = lazy(() =>
  import("../pages/admin-dashboard-page").then((m) => ({ default: m.AdminDashboardPage })),
);
export const AdminAnalyticsPage = lazy(() =>
  import("../pages/admin-analytics-page").then((m) => ({ default: m.AdminAnalyticsPage })),
);
export const AdminSettingsPage = lazy(() =>
  import("../pages/admin-settings-page").then((m) => ({ default: m.AdminSettingsPage })),
);
export const LiveLeaderboardPage = lazy(() =>
  import("../pages/live-leaderboard-page").then((m) => ({ default: m.LiveLeaderboardPage })),
);
export const UnifiedElectionPage = lazy(() =>
  import("../pages/unified-election-page").then((m) => ({ default: m.UnifiedElectionPage })),
);
export const VotingHubPage = lazy(() =>
  import("../pages/voting-hub-page").then((m) => ({ default: m.VotingHubPage })),
);
export const UnifiedVotingPage = lazy(() =>
  import("../pages/unified-voting-page").then((m) => ({ default: m.UnifiedVotingPage })),
);
export const AdminLoginPage = lazy(() =>
  import("../pages/admin-login-page").then((m) => ({ default: m.AdminLoginPage })),
);
export const StudentManagementPage = lazy(() =>
  import("../pages/student-management-page").then((m) => ({ default: m.StudentManagementPage })),
);
export const ClientManagementPage = lazy(() =>
  import("../pages/client-management-page").then((m) => ({ default: m.ClientManagementPage })),
);
export const AdminManagementPage = lazy(() =>
  import("../pages/admin-management-page").then((m) => ({ default: m.AdminManagementPage })),
);
export const ForgotPasswordPage = lazy(() =>
  import("../pages/auth-recovery-pages").then((m) => ({ default: m.ForgotPasswordPage })),
);
export const VerifyOtpPage = lazy(() =>
  import("../pages/auth-recovery-pages").then((m) => ({ default: m.VerifyOtpPage })),
);
export const ResetPasswordPage = lazy(() =>
  import("../pages/auth-recovery-pages").then((m) => ({ default: m.ResetPasswordPage })),
);
export const TeacherLoginPage = lazy(() =>
  import("../pages/teacher-login-page").then((m) => ({ default: m.TeacherLoginPage })),
);
export const VotingHistoryPage = lazy(() =>
  import("../pages/voting-history-page").then((m) => ({ default: m.VotingHistoryPage })),
);

export function RouteLoader({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<p style={{ padding: 32, textAlign: "center" }} role="status">Loading page…</p>}>
      {children}
    </Suspense>
  );
}
