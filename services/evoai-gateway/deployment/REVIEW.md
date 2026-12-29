# Deployment review (not to execute until owner approval and verified restore)

Run the gateway behind an existing HTTPS reverse proxy on the same origin as the approved RAVDIC first-party login UI. It listens only on 127.0.0.1. On a Linux host use the reviewed systemd template or host-network container with no added capabilities, non-root, read-only FS. The container uses a pinned version tag and dependency lock; pin the actual image digest and complete security scan before deploying.

Reverse proxy requirements:
- Match exact approved hostname; preserve that Host header.
- Route /authorize, /v1/ and /evoai/consent paths to the loopback gateway. The actual configured login page is separately served on the same origin.
- Remove any externally supplied X-Ravdic-Proxy-Token and X-Ravdic-Client-IP and replace them with a private authenticated hop marker and the verified client address. If behind Cloudflare, trust real-client-IP only for connections from Cloudflare IP ranges obtained from their current official list. Do not trust an arbitrary inbound forwarding header.
- Never record Authorization, Cookie, Set-Cookie, proxy marker, request/response body, full query string or callback code in access logs. No cache. Use HTTPS/TLS, explicit body/time limits and network restrictions.

Do not put secrets in repo, image, workflow, command line or browser. Use server-managed readable-only secret files. The reviewed SQL creates a NOLOGIN execution role; a separately approved restricted login/password configuration is necessary. Do not use database superuser or Supabase service role for the gateway.

No actual user wallet, subscription, bot or paid model route is activated. The separate unfinished modules remain disabled. Long-lived upstream refresh and real login UI remain outstanding. Account-only initial pilot should be restricted to approved test users and product access, with an explicit switch and rollback plan.
