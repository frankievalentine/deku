# Security Policy

Deku runs as root on your server, controls Docker, and stores your apps' secrets, so security reports get priority over other work.

## Report a vulnerability

Do not open a public issue. Use GitHub's private reporting instead:

[Report a vulnerability](https://github.com/frankievalentine/deku/security/advisories/new)

Include the Deku version (`deku version`), how the server is set up, the steps to reproduce the problem, and what an attacker gains from it. Remove tokens, keys and config values from any output you attach.

Deku is maintained by one person. Expect a first reply within a week. You will hear whether the report is confirmed, and the published advisory credits you unless you ask otherwise.

## Supported versions

Only the latest release gets security fixes. Update with `deku update`.

## What counts

Reports about any of these are welcome:

- Reaching the dashboard, the API or the daemon socket without the right credentials
- A deploy token doing more than deploying its own app
- An app reaching another app's config values, or a managed service it was not given access to
- Config values or backups readable without the encryption key
- The installer or `deku update` accepting a release it should refuse

Some access is trusted by design and is not a vulnerability by itself: root on the host, access to the Docker or Deku socket, and holding the dashboard token. Code you deploy runs in ordinary Docker containers, so do not use Deku to run code you do not trust.
