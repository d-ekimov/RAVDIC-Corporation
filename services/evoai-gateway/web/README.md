# Dedicated first-party EvoAI browser login adapter

This is a website-side module, not a deployed page. The existing RAVDIC website should instantiate it with its pinned official Supabase SDK, verified public Auth URL/key and exact allowed HTTPS return path. Use a separate tab-scoped storage namespace rather than the ordinary site session. Google launches via official PKCE and forces account selection. Email login uses the existing CAPTCHA token if required; no CAPTCHA bypass or SMTP registration/recovery is introduced.

UI should show the chosen account, request TOTP from the user if the account requires AAL2, and render explicit Approve/Cancel buttons. The gateway independently verifies the actual provider bearer and live session; browser logic is not the security authority. The successful consent response is a same-origin JSON loopback URL containing only the one-time desktop code and state. No provider token is passed to the desktop.

The short-lived pilot does not yet retain upstream refresh in the server. On successful consent clear only dedicated tab storage; do not call provider signOut, which would revoke the desktop authority. Longer-lived renewal awaits the encrypted server-side PKCE/BFF path. Actual Google OAuth redirect allowlist and real website UI are deployment-gated and have not been changed.
