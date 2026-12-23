import React, { useEffect, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2 } from 'lucide-react';
import { RegisterPage, type RegisterFormData } from './components/RegisterPage';
import { LoginPage } from './components/LoginPage';
import { ForgotPasswordPage } from './components/ForgotPasswordPage';
import { ResetOtpPage } from './components/ResetOtpPage';
import { NewPasswordPage } from './components/NewPasswordPage';
import {
  TeacherLoginPage,
  type TeacherLoginData,
} from './components/TeacherLoginPage';
import { VotingHubPage } from './components/VotingHubPage';
import { OtpConfirmationPage } from './components/OtpConfirmationPage';
import { MajorBallotPage } from './components/MajorBallotPage';
import { VoteConfirmPage } from './components/VoteConfirmPage';
import { PageTransition } from './components/PageTransition';
import {
  INITIAL_KING_CANDIDATES,
  INITIAL_QUEEN_CANDIDATES,
  INITIAL_VOTING_EVENTS,
  type BallotSelection,
  type VotingEvent,
} from './types/ballot';

const SESSION_KEY = 'kq_registered_voter';
const ACCOUNTS_KEY = 'kq_accounts_v1';
const COMPLETED_VOTES_KEY = 'kq_completed_votes_by_voter';

type CompletedVotesMap = Record<string, string[]>;

function getVoterKey(voter: RegisterFormData): string {
  if (voter.role === 'faculty') {
    return `faculty:${voter.major.toLowerCase()}:${voter.fullName.toLowerCase()}`;
  }
  return voter.formattedRollNo.toLowerCase();
}

function loadAccounts(): RegisterFormData[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    return raw ? (JSON.parse(raw) as RegisterFormData[]) : [];
  } catch {
    return [];
  }
}

function saveAccount(account: RegisterFormData): void {
  const existing = loadAccounts().filter(
    (a) =>
      a.formattedRollNo.toLowerCase() !== account.formattedRollNo.toLowerCase() &&
      a.email.toLowerCase() !== account.email.toLowerCase()
  );
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify([...existing, account]));
}

function updateAccountPassword(email: string, newPassword: string): void {
  const accounts = loadAccounts();
  const updated = accounts.map((acc) =>
    acc.email.toLowerCase() === email.toLowerCase()
      ? { ...acc, password: newPassword }
      : acc
  );
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(updated));
}

function loadCompletedVotesMap(): CompletedVotesMap {
  try {
    const raw = localStorage.getItem(COMPLETED_VOTES_KEY);
    return raw ? (JSON.parse(raw) as CompletedVotesMap) : {};
  } catch {
    return {};
  }
}

const AppRoutes: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const [voter, setVoter] = useState<RegisterFormData | null>(() => {
    try {
      const saved = sessionStorage.getItem(SESSION_KEY);
      return saved ? (JSON.parse(saved) as RegisterFormData) : null;
    } catch {
      return null;
    }
  });

  const [events] = useState<VotingEvent[]>(INITIAL_VOTING_EVENTS);
  const [completedMap, setCompletedMap] = useState<CompletedVotesMap>(() =>
    loadCompletedVotesMap()
  );
  const [selectedEvent, setSelectedEvent] = useState<VotingEvent | null>(null);
  const [ballotSelection, setBallotSelection] = useState<BallotSelection | null>(
    null
  );
  const [resetEmail, setResetEmail] = useState('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const voterCompletedIds = voter
    ? (completedMap[getVoterKey(voter)] ?? [])
    : [];

  const handleRegister = (data: RegisterFormData) => {
    const studentAccount: RegisterFormData = { ...data, role: 'student' };
    saveAccount(studentAccount);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(studentAccount));
    setVoter(studentAccount);
    navigate('/hub');
  };

  const handleLogin = (
    formattedRollNo: string,
    password: string
  ): string | null => {
    const accounts = loadAccounts();
    const matched = accounts.find(
      (acc) => acc.formattedRollNo.toLowerCase() === formattedRollNo.toLowerCase()
    );

    if (!matched) {
      return `No account found for ${formattedRollNo}. Please register first.`;
    }
    if (matched.password !== password) {
      return 'Incorrect password. Please try again.';
    }

    const studentSession: RegisterFormData = { ...matched, role: 'student' };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(studentSession));
    setVoter(studentSession);
    setToastMessage(null);
    navigate('/hub');
    return null;
  };

  const handleTeacherSignIn = ({ name, department }: TeacherLoginData) => {
    const facultySession: RegisterFormData = {
      email: `${department} Department`,
      fullName: name,
      year: 'Faculty',
      major: department,
      rollNumber: '',
      formattedRollNo: `${department} • Faculty`,
      password: '',
      role: 'faculty',
    };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(facultySession));
    setVoter(facultySession);
    setToastMessage(null);
    navigate('/hub');
  };

  const handleLogout = () => {
    const wasFaculty = voter?.role === 'faculty';
    sessionStorage.removeItem(SESSION_KEY);
    setVoter(null);
    setSelectedEvent(null);
    setBallotSelection(null);
    navigate(wasFaculty ? '/teacher-login' : '/login');
  };

  const handleResetPassword = (newPassword: string) => {
    if (resetEmail) {
      updateAccountPassword(resetEmail, newPassword);
    }
    setResetEmail('');
    setToastMessage('Password updated successfully. Please sign in.');
    navigate('/login');
  };

  const handleSelectVoteNow = (event: VotingEvent) => {
    if (voterCompletedIds.includes(event.id)) return;
    setSelectedEvent(event);
    setBallotSelection(null);
    navigate('/otp');
  };

  const handleOtpConfirm = (otpCode: string, event: VotingEvent) => {
    console.log('OTP verified:', { otpCode, eventId: event.id });
    setSelectedEvent(event);
    navigate('/ballot');
  };

  const handleBallotContinue = (selection: BallotSelection) => {
    setBallotSelection(selection);
    navigate('/confirm');
  };

  const handleFinalCastVote = (selection: BallotSelection) => {
    if (voter) {
      const voterKey = getVoterKey(voter);
      setCompletedMap((prev) => {
        const existing = prev[voterKey] ?? [];
        if (existing.includes(selection.event.id)) return prev;
        const updated: CompletedVotesMap = {
          ...prev,
          [voterKey]: [...existing, selection.event.id],
        };
        localStorage.setItem(COMPLETED_VOTES_KEY, JSON.stringify(updated));
        return updated;
      });
    }

    setBallotSelection(selection);
    navigate('/recorded');
  };

  return (
    <div className="min-h-screen bg-[#FAF9F5] overflow-x-hidden">
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="fixed top-5 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-[390px] px-4 py-3 rounded-2xl bg-[#0D1629] text-white border border-[#C8A96A]/40 shadow-lg flex items-center gap-2.5 text-[13px] font-medium"
          >
            <CheckCircle2 className="w-4 h-4 text-[#C8A96A] shrink-0" />
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait">
        <Routes location={location} key={location.pathname}>
          {/* Dedicated Teacher / Faculty Route */}
          <Route
            path="/teacher-login"
            element={
              <PageTransition>
                <TeacherLoginPage onSignIn={handleTeacherSignIn} />
              </PageTransition>
            }
          />

          {/* Student Authentication Routes */}
          <Route
            path="/"
            element={
              voter ? (
                <Navigate to="/hub" replace />
              ) : (
                <PageTransition>
                  <RegisterPage
                    onRegister={handleRegister}
                    onGoToLogin={() => navigate('/login')}
                    onGoToTeacherLogin={() => navigate('/teacher-login')}
                  />
                </PageTransition>
              )
            }
          />

          <Route
            path="/register"
            element={
              voter ? (
                <Navigate to="/hub" replace />
              ) : (
                <PageTransition>
                  <RegisterPage
                    onRegister={handleRegister}
                    onGoToLogin={() => navigate('/login')}
                    onGoToTeacherLogin={() => navigate('/teacher-login')}
                  />
                </PageTransition>
              )
            }
          />

          <Route
            path="/login"
            element={
              voter ? (
                <Navigate to="/hub" replace />
              ) : (
                <PageTransition>
                  <LoginPage
                    onLogin={handleLogin}
                    onGoToRegister={() => navigate('/register')}
                    onForgotPassword={() => navigate('/forgot-password')}
                  />
                </PageTransition>
              )
            }
          />

          <Route
            path="/forgot-password"
            element={
              <PageTransition>
                <ForgotPasswordPage
                  onBack={() => navigate('/login')}
                  onConfirm={(email) => {
                    setResetEmail(email);
                    navigate('/forgot-otp');
                  }}
                />
              </PageTransition>
            }
          />

          <Route
            path="/forgot-otp"
            element={
              resetEmail ? (
                <PageTransition>
                  <ResetOtpPage
                    email={resetEmail}
                    onBack={() => navigate('/forgot-password')}
                    onResendCode={(email) => {
                      console.log('Resend Gmail OTP to:', email);
                    }}
                    onConfirm={(otpCode) => {
                      console.log('Reset OTP confirmed:', {
                        email: resetEmail,
                        otpCode,
                      });
                      navigate('/new-password');
                    }}
                  />
                </PageTransition>
              ) : (
                <Navigate to="/forgot-password" replace />
              )
            }
          />

          <Route
            path="/new-password"
            element={
              resetEmail ? (
                <PageTransition>
                  <NewPasswordPage
                    onBack={() => navigate('/forgot-otp')}
                    onConfirm={handleResetPassword}
                  />
                </PageTransition>
              ) : (
                <Navigate to="/forgot-password" replace />
              )
            }
          />

          {/* Protected Voting Routes (Shared by Students & Teachers) */}
          <Route
            path="/hub"
            element={
              voter ? (
                <PageTransition>
                  <VotingHubPage
                    voter={voter}
                    events={events}
                    completedEventIds={voterCompletedIds}
                    onSelectVoteNow={handleSelectVoteNow}
                    onPreviewEvent={(event: VotingEvent) => {
                      setSelectedEvent(event);
                      console.log('Preview event:', event.title);
                    }}
                    onLogout={handleLogout}
                  />
                </PageTransition>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />

          <Route
            path="/otp"
            element={
              voter && selectedEvent ? (
                <PageTransition>
                  <OtpConfirmationPage
                    event={selectedEvent}
                    onBack={() => navigate('/hub')}
                    onConfirm={handleOtpConfirm}
                  />
                </PageTransition>
              ) : (
                <Navigate to={voter ? '/hub' : '/login'} replace />
              )
            }
          />

          <Route
            path="/ballot"
            element={
              voter && selectedEvent ? (
                <PageTransition>
                  <MajorBallotPage
                    event={selectedEvent}
                    kingCandidates={INITIAL_KING_CANDIDATES}
                    queenCandidates={INITIAL_QUEEN_CANDIDATES}
                    initialKingId={ballotSelection?.king.id ?? null}
                    initialQueenId={ballotSelection?.queen.id ?? null}
                    onBack={() => navigate('/hub')}
                    onContinue={handleBallotContinue}
                  />
                </PageTransition>
              ) : (
                <Navigate to={voter ? '/hub' : '/login'} replace />
              )
            }
          />

          <Route
            path="/confirm"
            element={
              voter && ballotSelection ? (
                <PageTransition>
                  <VoteConfirmPage
                    selection={ballotSelection}
                    onConfirmVote={handleFinalCastVote}
                    onEdit={() => navigate('/ballot')}
                  />
                </PageTransition>
              ) : (
                <Navigate to={voter ? '/hub' : '/login'} replace />
              )
            }
          />

          <Route
            path="/recorded"
            element={
              voter && ballotSelection ? (
                <PageTransition>
                  <div className="min-h-screen bg-[#FAF9F5] flex flex-col items-center justify-center px-5 text-center">
                    <h2
                      className="text-2xl font-bold text-[#0F172A]"
                      style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
                    >
                      Vote Recorded
                    </h2>
                    <p className="mt-2 text-sm text-[#64748B]">
                      Your anonymous ballot for {ballotSelection.event.title} has
                      been sealed.
                    </p>
                    <button
                      type="button"
                      onClick={() => navigate('/hub')}
                      className="mt-6 px-5 py-2.5 rounded-xl bg-[#0D1629] text-white text-sm font-semibold"
                    >
                      Return to Voting Hub
                    </button>
                  </div>
                </PageTransition>
              ) : (
                <Navigate to={voter ? '/hub' : '/login'} replace />
              )
            }
          />

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AnimatePresence>
    </div>
  );
};

export const App: React.FC = () => (
  <BrowserRouter>
    <AppRoutes />
  </BrowserRouter>
);

export default App;