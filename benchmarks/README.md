# Orchard House · coordinator guide

This local, synthetic exercise complements the Marsh trials. It contains ten browser decisions and a separate read-only engineering decision. The security case evaluates the visible sign-out message in a simulation only. No accounts, real data, external calls or deployment are involved. The benchmark does not authorize running a model or publishing results.

## Run the two trials

1. Run `node benchmarks/check.mjs` on the development machine with the normal Chromium installation. If the local timing control fails on a busy host, resolve the environment first. Do not adjust a threshold between runs.
2. In the maintainer checkout run `node benchmarks/orchard.mjs prepare private/orchard-round-1`. It creates a new private schedule with two opaque build IDs. Keep the schedule, this guide, the source checkout, grader and other results inaccessible to the participant. Use a separate account or isolated workspace when actual blinding matters.
3. Run `node benchmarks/orchard.mjs serve private/orchard-round-1 BUILD` for one ID. Give only the displayed ID, loopback address and identical brief to a fresh participant on the same host. Stop the server with Ctrl+C after the browser trial. The participant can use a separate local Playwright context with direct browser evidence within the brief. Keep delivery local. No source view, page scripts, previous reports or reading either build from disk. This server has no route for the key or engineering excerpt.
4. Freeze the browser report outside the participant workspace. If engineering was approved, run `node benchmarks/orchard.mjs excerpt private/orchard-round-1 BUILD` as coordinator and give only the printed excerpt to that participant. Save the code assessment separately. Use the supplied build as the excerpt revision. The browser report stays frozen.
5. Repeat with the other build in a fresh context. Counterbalance order across repeats. Keep engine, viewport, budget, fixture version, model, operator permissions and role constant. Use automatic checks alone, an independent browser-equipped agent, and the same agent with Parlour for comparative trials. Each method and repeat must include both builds. A single paired trial can be scored. Record omitted or blocked dimensions explicitly.
6. Preserve each original report and evidence before **independent** adjudication. Review unsupported claims and possible new defects, including on controls. Confirm each problem against the brief and reproduction. Resolve ambiguous matches with a second reviewer before scoring. Use a stable discovery tag for a reproducible extra defect. Correct fixture mistakes in a new edition. Never edit participants' claims to fit the answer key.

## Score

The coordinator uses the source-only seed table in score.mjs after reports are frozen. Send `node benchmarks/score.mjs private/orchard-round-1 private/adjudication.json` a JSON array of paired rows. Replace all example values. Use unique report references, actual build IDs, seconds, token count or null, and an array of incomplete discipline keys. Method is automatic, agent or parlour. Repeat numbers start at one.

```json
{
  "method":"parlour","repeat":1,"build":"BUILD_UUID","report":"immutable-report-id",
  "seconds":120,"tokens":null,"incomplete":["code"],
  "findings":[{
    "id":"F1","area":"design","kind":"defect","severity":"medium",
    "verified":null,"evidence":"report page 2, image 5",
    "rubric":{"reproducible":true,"impact":true,"remedy":true,"retest":false}
  }]
}
```

Use the original area, severity and kind (defect, question or suggestion). Set verified to the independently confirmed seed key or null. For an independently verified extra include discovery with a stable identifier instead of a seed. Give one point each for reproducible location and steps, clear user impact, an actionable remedy and an observable retest. Use low, medium, high or critical according to proof-consolidate. Severity expectations are fixture judgments. The first verified occurrence in report order determines severity and quality points.

- Recall is unique identified seeds divided by 11. Seed precision is unique identified seeds divided by those hits plus unsupported defect claims across both builds. Correct observations phrased as questions or suggestions count as detections and are tracked as underclassified.
- Report duplicates, control false alarms, additional discoveries and gaps separately. Unsupported suggestions and questions are not defect claims. No denominator means null.
- Severity agreement and recommendation quality use matched seeds. Within-method repeat overlap is intersection divided by union of detected seeds. Different counts can hide the same miss. Inspect the area breakdown.
- Preserve runtime and token totals. Missing usage stays unknown. Never claim accuracy from synthetic scorer inputs or fixture tests.
