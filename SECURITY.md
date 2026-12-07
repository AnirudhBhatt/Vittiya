# Security Policy

## Supported versions

Only the latest version on the `main` branch, deployed at https://vittiya.vercel.app, receives fixes.

## Reporting a vulnerability

Please do not open a public issue for security problems. Report them privately through
[GitHub's private vulnerability reporting](https://github.com/AnirudhBhatt/Vittiya/security/advisories/new)
with a description, steps to reproduce and the affected endpoint or screen. You can expect an
acknowledgement within a few days.

## How the project handles secrets and data

- API keys (`GROQ_API_KEY`, `IPOGURU_API_KEY`, `DATABASE_URL` and others) are read only from the
  server environment and are never sent to the browser or committed. `.env` files are ignored by git.
- The browser calls only the project's own `/api`; third-party sources are reached server to server.
- User data (watchlist, holdings, tracked IPOs, paper trades, activity) is stored under a random
  private sync code, without names, emails or passwords.
- The API applies per-IP rate limits, a size limit on saved data and a restricted CORS origin list.
