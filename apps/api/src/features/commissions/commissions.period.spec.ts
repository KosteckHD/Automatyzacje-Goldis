import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException, ConflictException } from "@nestjs/common";
import type { AuditService } from "../audit/public";
import type { CommissionsRepository } from "./commissions.repository";
import { CommissionsService } from "./commissions.service";

test("commission periods require the end date to follow the start, including for past dates", async () => {
  const repository = { findOne: async () => null } as unknown as CommissionsRepository;
  const service = new CommissionsService(repository, {} as AuditService);
  const actor = { tenantId: "tenant", userId: "user", role: "operator" as const };
  const input = { start: "2025-02-01", end: "2025-02-05", fileIds: ["one", "two"], idempotencyKey: "period-test-1" };
  await assert.rejects(service.createRun(actor, { ...input, end: "2025-01-31" }), BadRequestException);
  await assert.rejects(service.createRun(actor, { ...input, end: "2025-02-01" }), BadRequestException);
  await assert.rejects(service.createRun(actor, input), ConflictException, "valid past period reaches dictionary check");
});

