# Security

Please report vulnerabilities privately through GitHub's "Report a vulnerability" on this repository, not in a public issue.

Design notes:
- Write keys are public by design (they ship in your web app) and can only add activity.
- The dashboard and read API require `adminToken`; `lapse serve` refuses to listen beyond localhost without one. Put lapse behind HTTPS.
- lapse stores user ids, active days, and optional account and plan names. Use opaque ids if you do not want personal data in it.
