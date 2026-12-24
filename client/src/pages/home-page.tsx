import { Link } from "react-router";

export function HomePage() {
  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Campus Crown home">
          <span className="brand-mark" aria-hidden="true">
            C
          </span>
          <span>Campus Crown</span>
        </a>
        <nav className="home-auth-nav" aria-label="Account">
          <Link to="/login">Sign in</Link>
          <Link className="home-register-link" to="/register">
            Create account
          </Link>
        </nav>
      </header>

      <section className="hero" aria-labelledby="welcome-heading">
        <div className="hero-copy">
          <p className="eyebrow">
            <span className="status-dot" /> UNIVERSITY ELECTIONS
          </p>
          <h1 id="welcome-heading">
            A new tradition
            <br />
            starts <em>here.</em>
          </h1>
          <p className="intro">
            The home of your university’s King and Queen election. A place for
            the campus community to come together and celebrate its next
            representatives.
          </p>
          <div className="coming-soon">
            <span aria-hidden="true">✳</span> The next election is on its way
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="seal">
            <span className="seal-star">✳</span>
            <span className="seal-title">
              CAMPUS
              <br />
              CROWN
            </span>
            <span className="seal-year">EST. FOR EVERY CLASS</span>
          </div>
          <span className="spark spark-one">✦</span>
          <span className="spark spark-two">✧</span>
          <span className="spark spark-three">✳</span>
        </div>
      </section>

      <footer className="footer">
        <span>MADE FOR OUR CAMPUS, BY OUR CAMPUS</span>
        <span>YOUR VOICE. YOUR ROYALTY.</span>
      </footer>
    </main>
  );
}
