# Contributing

```bash
npm install
npm test && npm run typecheck
npm run bench
```

- Keep runtime dependencies at zero. Node's built-ins (`node:http`, `node:sqlite`, `fetch`) cover what lapse needs.
- Metrics in `src/metrics.ts` stay pure functions of an `Activity` and a day; give each one a test with numbers you can check by hand.
- A change to a rule or threshold includes the `npm run bench` table before and after.
- Alert copy is product surface: one-line titles that read well on a lock screen, details that give the number and the comparison.
