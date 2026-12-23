import { Navigate, createBrowserRouter } from "react-router";
import { HomePage } from "../pages/home-page";
import { LoginPage } from "../pages/login-page";
import { RegistrationPage } from "../pages/registration-page";
import {
  AdminAnalyticsPage,
  AdminDashboardPage,
  AdminLoginPage,
  AdminSettingsPage,
  ClientManagementPage,
  ContestantImportPage,
  ForgotPasswordPage,
  LiveLeaderboardPage,
  MajorManagementPage,
  ResetPasswordPage,
  RouteLoader,
  UnifiedElectionPage,
  UnifiedVotingPage,
  AdminManagementPage,
  StudentManagementPage,
  VerifyOtpPage,
  VotingHubPage,
} from "./lazy-routes";

export const router = createBrowserRouter([
  { path: "/", element: <HomePage /> },
  { path: "/register", element: <RegistrationPage /> },
  { path: "/login", element: <LoginPage /> },
  { path: "/forgot-password", element: <RouteLoader><ForgotPasswordPage /></RouteLoader> },
  { path: "/verify-otp", element: <RouteLoader><VerifyOtpPage /></RouteLoader> },
  { path: "/reset-password", element: <RouteLoader><ResetPasswordPage /></RouteLoader> },
  { path: "/vote", element: <RouteLoader><VotingHubPage /></RouteLoader> },
  { path: "/vote/unified/:sessionId", element: <RouteLoader><UnifiedVotingPage /></RouteLoader> },
  { path: "/admin/login", element: <RouteLoader><AdminLoginPage /></RouteLoader> },
  { path: "/admin/majors", element: <RouteLoader><MajorManagementPage /></RouteLoader> },
  { path: "/admin/dashboard", element: <RouteLoader><AdminDashboardPage /></RouteLoader> },
  { path: "/admin/leaderboard", element: <RouteLoader><LiveLeaderboardPage /></RouteLoader> },
  { path: "/admin/unified", element: <RouteLoader><UnifiedElectionPage /></RouteLoader> },
  { path: "/admin/settings", element: <RouteLoader><AdminSettingsPage /></RouteLoader> },
  { path: "/admin/analytics", element: <RouteLoader><AdminAnalyticsPage /></RouteLoader> },
  { path: "/admin/students", element: <RouteLoader><StudentManagementPage /></RouteLoader> },
  { path: "/admin/users", element: <Navigate replace to="/admin/students" /> },
  { path: "/admin/clients", element: <RouteLoader><ClientManagementPage /></RouteLoader> },
  { path: "/admin/staff", element: <Navigate replace to="/admin/clients" /> },
  { path: "/admin/admins", element: <RouteLoader><AdminManagementPage /></RouteLoader> },
  { path: "/admin/contestants", element: <RouteLoader><ContestantImportPage /></RouteLoader> },
]);
