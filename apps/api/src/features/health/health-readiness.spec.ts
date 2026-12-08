import assert from "node:assert/strict";
import { test } from "node:test";
import { automationReadiness } from "./health-readiness";

const now = Date.parse("2026-10-02T10:00:00.000Z");

test("automation is ready only with available services and fresh live worker config", () => {
  const ready = automationReadiness({
    servicesReady: true,
    now,
    worker: { mode: "live", portalConfigValid: true, observedAt: new Date(now - 10_000) },
  });
  assert.equal(ready.automationReady, true);
  assert.equal(ready.worker, "online");
  assert.equal(ready.portalConfig, "valid");
  assert.equal(ready.message, "Worker i konfiguracja portali są gotowe. Portal może poprosić o logowanie lub kod SMS.");
});

test("off, stale, future, invalid-config, or unavailable services report specific safe readiness", () => {
  const worker = { mode: "off" as const, portalConfigValid: false, observedAt: new Date(now) };
  assert.equal(automationReadiness({ servicesReady: true, worker, now }).message, "Portale wyłączone.");
  assert.equal(
    automationReadiness({ servicesReady: true, worker: { ...worker, mode: "live", portalConfigValid: false }, now })
      .message,
    "Konfiguracja portali nie jest gotowa.",
  );
  assert.equal(automationReadiness({ servicesReady: true, worker, now: now + 30_001 }).worker, "offline");
  assert.equal(automationReadiness({ servicesReady: true, worker, now: now - 1 }).worker, "offline");
  assert.equal(
    automationReadiness({ servicesReady: false, worker, now }).message,
    "Sprawdź dostępność API, bazy i kolejki.",
  );
});

test("profile conflict is shown only when no fresh worker is available", () => {
  const conflict = new Date(now - 60_000);
  assert.equal(
    automationReadiness({ servicesReady: true, worker: null, now, profileConflictAt: conflict }).profileConflict,
    true,
  );
  assert.equal(
    automationReadiness({ servicesReady: true, worker: null, now: now + 60_001, profileConflictAt: conflict })
      .profileConflict,
    false,
  );
  assert.equal(
    automationReadiness({
      servicesReady: true,
      worker: { mode: "live", portalConfigValid: true, observedAt: new Date(now) },
      now,
      profileConflictAt: conflict,
    }).profileConflict,
    false,
  );
});
