import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { BusinessLeadService } from "./business-leads.service";
import { PzuVehicleJobRepository } from "./pzu-vehicle-job.repository";
import { PzuVehicleJobs } from "./pzu-vehicle-jobs.service";

const actor = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  role: "operator",
};
const leadId = "33333333-3333-4333-8333-333333333333";
const runId = "44444444-4444-4444-8444-444444444444";
const id = "55555555-5555-4555-8555-555555555555";

test("PZU status returns the skipped rows expected by the UI and keeps their counts consistent", async (t) => {
  const jobs = new PzuVehicleJobs(new BusinessLeadService());
  t.mock.method(jobs as unknown as { requireAccess(): Promise<void> }, "requireAccess", async () => {});
  const skipped = { ordinal: 3, registration: "TEST123", status: "incomplete", fields: ["make", "model"] };
  t.mock.method(PzuVehicleJobRepository.prototype, "items", async () => [
    { ordinal: 1, registration: "TEST456", status: "pending", fields: null },
    { ordinal: 2, registration: "TEST789", status: "complete", fields: null },
    skipped,
  ]);
  const scoped = t.mock.method(PzuVehicleJobRepository.prototype, "scoped", async () =>
    ({ id, status: "running", reason: null }));

  assert.deepEqual(await jobs.status(actor, leadId, runId, id), {
    id, status: "running", reason: null, total: 3, processed: 2, exported: 1, skipped: [skipped],
  });
  assert.deepEqual(scoped.mock.calls[0]?.arguments, [actor.tenantId, leadId, runId, id]);
});

test("PZU status does not read job data when access to the OC result is denied", async (t) => {
  const jobs = new PzuVehicleJobs(new BusinessLeadService());
  t.mock.method(jobs as unknown as { requireAccess(): Promise<void> }, "requireAccess", async () => {
    throw new ForbiddenException();
  });
  const read = t.mock.method(PzuVehicleJobRepository.prototype, "scoped");

  await assert.rejects(jobs.status(actor, leadId, runId, id), ForbiddenException);
  assert.equal(read.mock.callCount(), 0);
});
