import { createBrowserRouter } from "react-router";
import { HomePage } from "../pages/home-page";
import { LoginPage } from "../pages/login-page";
import { MajorManagementPage } from "../pages/major-management-page";
import { ContestantImportPage } from "../pages/contestant-import-page";
import { RegistrationPage } from "../pages/registration-page";
import { SessionManagementPage } from "../pages/session-management-page";
import { RoundOneVotingPage } from "../pages/round-one-voting-page";
import { RoundOneResultsPage } from "../pages/round-one-results-page";
import { RoundTwoVotingPage } from "../pages/round-two-voting-page";
import { TieBreakVotingPage } from "../pages/tie-break-voting-page";
import { TieBreakManagementPage } from "../pages/tie-break-management-page";

export const router = createBrowserRouter([
  { path: "/", element: <HomePage /> },
  { path: "/register", element: <RegistrationPage /> },
  { path: "/login", element: <LoginPage /> },
  { path: "/vote/round-1", element: <RoundOneVotingPage /> },
  { path: "/vote/round-2", element: <RoundTwoVotingPage /> },
  { path: "/vote/tie-break", element: <TieBreakVotingPage /> },
  { path: "/admin/majors", element: <MajorManagementPage /> },
  { path: "/admin/contestants", element: <ContestantImportPage /> },
  { path: "/admin/sessions", element: <SessionManagementPage /> },
  { path: "/admin/results", element: <RoundOneResultsPage /> },
  { path: "/admin/tie-breaks", element: <TieBreakManagementPage /> },
]);
