import { useEffect } from 'react';
import { FaDownload, FaEnvelope } from 'react-icons/fa';

interface ResumePageProps {
  /** PDF download URL, or the static file beside the site when unset. */
  downloadUrl: string;
}

const EMAIL = 'hello@nyxen.dev';
const PHONE_DISPLAY = '+1 (762) 435-4135';
const PHONE_HREF = 'tel:+17624354135';
const WEBSITE = 'https://nyxen.dev';
const GITHUB = 'https://github.com/developer51709';

/**
 * The public resume: a clean, print-ready page that matches the site's colour
 * and type, with a direct PDF download. The same markup prints to one Letter
 * page, so the on-site copy and the PDF never drift apart.
 */
const ResumePage = ({ downloadUrl }: ResumePageProps) => {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Nyxen — Full-Stack Developer Resume';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  return (
    <div className="resume-page">
      <div className="resume-toolbar">
        <span className="resume-availability">
          <span className="resume-availability-dot" aria-hidden="true" />
          Open to flexible full-stack roles
        </span>
        <div className="resume-actions">
          <a
            className="resume-action resume-action-ghost"
            href={`mailto:${EMAIL}?subject=Full-stack%20role`}
          >
            <FaEnvelope className="h-3.5 w-3.5" aria-hidden="true" />
            Email me
          </a>
          <a
            className="resume-action resume-action-primary"
            href={downloadUrl}
            download
          >
            <FaDownload className="h-3.5 w-3.5" aria-hidden="true" />
            Download PDF
          </a>
        </div>
      </div>

      <article className="resume-sheet" aria-label="Resume of Nyxen">
        <header className="resume-header">
          <div className="resume-identity">
            <h1 className="resume-name">Nyxen</h1>
            <p className="resume-role">Full-Stack Developer</p>
            <p className="resume-tagline">
              Web applications · APIs · Discord platforms
            </p>
          </div>

          <address className="resume-contact">
            <span>Georgia, United States</span>
            <span>
              <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
              <span className="resume-sep"> · </span>
              <a href={PHONE_HREF}>{PHONE_DISPLAY}</a>
            </span>
            <span>
              <a href={WEBSITE} target="_blank" rel="noopener noreferrer">
                nyxen.dev
              </a>
              <span className="resume-sep"> · </span>
              <a href={GITHUB} target="_blank" rel="noopener noreferrer">
                github.com/developer51709
              </a>
            </span>
            <span className="resume-preference">
              Remote preferred · Open to in-person roles within Georgia
            </span>
          </address>
        </header>

        <section className="resume-section">
          <h2>Summary</h2>
          <p>
            Self-taught full-stack developer with four years of hands-on
            experience building web applications, APIs, and Discord bots. Ships
            products end to end, from React and TypeScript interfaces to Python
            and Node.js backends, databases, and self-hosted deployments. Highly
            familiar with DNS management as well as hosting setup and
            management. Creator of Niko, a Discord bot and dashboard serving 88
            servers and 5,700+ members.
          </p>
        </section>

        <section className="resume-section">
          <h2>Education &amp; Availability</h2>
          <div className="resume-entry">
            <div className="resume-entry-head">
              <h3>Active High School Student</h3>
            </div>
            <p className="resume-entry-sub">
              Online school program with a very flexible schedule
            </p>
            <ul>
              <li>
                Seeking work opportunities that allow time for me to focus on
                school.
              </li>
            </ul>
          </div>
        </section>

        <section className="resume-section">
          <h2>Experience</h2>

          <div className="resume-entry">
            <div className="resume-entry-head">
              <h3>Independent Full-Stack Developer</h3>
              <span className="resume-date">2022 – Present</span>
            </div>
            <p className="resume-entry-sub">
              Self-employed · Georgia, United States
            </p>
            <ul>
              <li>
                Deliver commissioned Discord bots, web applications, backend
                services, and bug fixes for clients, owning scope, quotes,
                milestones, revisions, and post-launch support.
              </li>
              <li>
                Build and operate production systems end to end: React front
                ends, Python and Node.js APIs, databases, Linux hosting, and
                deployment tooling.
              </li>
              <li>
                Handle DNS management, hosting setup and management, and
                deployment for production projects and client work.
              </li>
            </ul>
          </div>
        </section>

        <section className="resume-section">
          <h2>Selected Projects</h2>

          <div className="resume-entry resume-project">
            <div className="resume-entry-head">
              <h3>Niko — Discord Bot &amp; Web Dashboard</h3>
              <span className="resume-project-links">
                <a
                  href="https://nikobot.cc"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  nikobot.cc
                </a>
                <span className="resume-sep"> · </span>
                <a
                  href="https://github.com/developer51709/Niko"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  GitHub
                </a>
              </span>
            </div>
            <p className="resume-stack">
              Python · Flask · React · TypeScript · Vite · MongoDB · SQLite
            </p>
            <ul>
              <li>
                Built a self-hosted Discord platform with moderation, music,
                tickets, leveling, economy, social feeds, and AI features. It
                currently serves 88 servers and 5,700+ members across 348
                commands.
              </li>
              <li>
                Architected a supervisor that runs the bot, Flask API, database
                process, and React dashboard as isolated services in one
                deployment, with health checks and an update/rollback path.
              </li>
              <li>
                Built a Discord OAuth dashboard for server settings, activity,
                moderation insights, and live command documentation.
              </li>
            </ul>
          </div>

          <div className="resume-entry resume-project">
            <div className="resume-entry-head">
              <h3>Personal Portfolio &amp; Client Platform</h3>
              <span className="resume-project-links">
                <a href={WEBSITE} target="_blank" rel="noopener noreferrer">
                  nyxen.dev
                </a>
                <span className="resume-sep"> · </span>
                <a
                  href="https://github.com/developer51709/Portfolio"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  GitHub
                </a>
              </span>
            </div>
            <p className="resume-stack">
              React · TypeScript · Node.js · MongoDB · Tailwind CSS
            </p>
            <ul>
              <li>
                Built nyxen.dev, a multi-page personal website and client
                platform with live Discord presence, GitHub stats, visitor
                reviews, and project pages, backed by a Node.js API and MongoDB.
              </li>
              <li>
                Shipped a Discord-authenticated admin console, commission and
                invoice tools with OxaPay checkout, an email client, a Git
                portal, and an MCP server for AI agents.
              </li>
              <li>
                Set up and manage domains, DNS, Cloudflare Tunnels, Linux
                hosting, and systemd services for the site and its client tools.
              </li>
            </ul>
          </div>
        </section>

        <section className="resume-section">
          <h2>Technical Skills</h2>
          <dl className="resume-skills">
            <div>
              <dt>Languages</dt>
              <dd>TypeScript, JavaScript, Python, Go, HTML, CSS</dd>
            </div>
            <div>
              <dt>Frontend</dt>
              <dd>React, Vite, Tailwind CSS, responsive UI</dd>
            </div>
            <div>
              <dt>Backend</dt>
              <dd>
                Node.js, Flask, REST APIs, Discord OAuth, WebSockets, MongoDB,
                SQLite
              </dd>
            </div>
            <div>
              <dt>Infrastructure</dt>
              <dd>
                DNS management, hosting setup and management, Linux, systemd,
                Cloudflare Tunnels, Git, GitHub, self-hosted deployment
              </dd>
            </div>
          </dl>
        </section>
      </article>
    </div>
  );
};

export default ResumePage;
