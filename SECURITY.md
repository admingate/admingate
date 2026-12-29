# Security

## Report a vulnerability

Please do not open a public issue. Use "Report a vulnerability" on the Security tab of the repository. We answer within 3 working days.

The latest release gets security fixes.

## Before you deploy

[Design](docs/design.md#security) describes how sessions, identities and the gateway work. These points are up to you:

- **Connect only systems you trust.** The frontends share an origin with the shell. Malicious code in one could act in the others as the person signed in.
- **Keep the systems on an internal network, or reach them over `https`.** A backend that checks the identity refuses requests that did not come through AdminGate; the files of a frontend have no such check. See [where the systems run](docs/deploy.md#where-the-systems-run).
- **Check `aud`** if your backend checks the identity without the SDK. Otherwise an identity made for another system works in yours.
- **Use HTTPS** and leave `ADMINGATE_COOKIE_SECURE` on.
- **Set `ADMINGATE_TRUST_PROXY` only behind your own proxy**, and have the proxy write `X-Forwarded-For`. Otherwise a visitor can make up an address and evade the sign-in limits.
- **Never set `ADMINGATE_DEV` on a server.** It turns the identity check off. The SDK then answers only requests from the same machine, but that is a safety net and not a setup.
- **Treat database backups as secrets.** They hold the key that signs identities.
