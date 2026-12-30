---
trigger: model_decision
description: "Apply whenever setting up, configuring, or deploying Firebase Hosting or CI/CD for a Firebase project (especially new projects created after October 15, 2026)."
---
## Firebase Hosting (applies only when the project uses Firebase)

**Change from October 15, 2026:** new Firebase projects no longer get a default
Hosting site at creation. The site is created on demand instead.
Existing projects and sites are not affected.

**Consequence:** the first `firebase deploy` to a *new* project from CI/CD
(e.g. GitHub Actions) fails with `404 Site Not Found` if no site exists.

**Rule:** when setting up deploy for a new Firebase project, create the site
explicitly before the first deploy:

```bash
firebase hosting:sites:create <site-id> --project=<project-id>
```

- `<site-id>` is usually the same as `<project-id>`. If that subdomain is taken, pick a unique one.
- REST alternative: `POST https://firebasehosting.googleapis.com/v1beta1/projects/<project-id>/sites?siteId=<site-id>`
- Deploying only via the Firebase console needs no action.
