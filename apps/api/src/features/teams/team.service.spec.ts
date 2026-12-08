import assert from "node:assert/strict";
import { test } from "node:test";
import { BadRequestException } from "@nestjs/common";
import type { TeamRepository } from "./team.repository";
import { TeamService } from "./team.service";

test("team access reports the actual download grant, not just active membership", async () => {
  for (const canDownloadResults of [false, true]) {
    const repository = {
      findEmployeeMembership: async () => ({ status: "active" }),
      findTool: async () => ({ displayName: "OC" }),
      findGrant: async () => ({ canExecute: true, canDownloadResults, version: 1 }),
    } as unknown as TeamRepository;
    const service = new TeamService({ record: async () => undefined } as never, repository, {} as never);
    const result = await service.access({ tenantId: "tenant" } as never, "11111111-1111-4111-8111-111111111111");
    assert.equal(result.resultsShared, true);
    assert.equal(result.canDownloadResults, canDownloadResults);
  }
});

test("TeamService rejects invalid search input before querying persistence", async () => {
  let calls = 0;
  const repository = {
    async listMembers() {
      calls += 1;
      return [];
    },
  } as unknown as TeamRepository;
  const service = new TeamService({ record: async () => undefined } as never, repository, {} as never);

  await assert.rejects(service.list({ tenantId: "tenant" } as never, "bad\u0000query"), BadRequestException);
  assert.equal(calls, 0);
});

test("TeamService normalizes a valid search and formats repository rows", async () => {
  let query = "";
  const repository = {
    async listMembers(_tenantId: string, _toolId: string, value: string) {
      query = value;
      return [
        {
          userId: "user-1",
          username: "Operator",
          status: "active",
          membershipStatus: "active",
          createdAt: new Date("2026-01-02T03:04:05.000Z"),
          lastLoginAt: null,
          activeSessionCount: "2",
          leadCount: 3,
          canExecuteOc: 1,
          hasVerifiedRecoveryEmail: false,
        },
      ];
    },
  } as unknown as TeamRepository;
  const service = new TeamService({ record: async () => undefined } as never, repository, {} as never);

  const result = await service.list({ tenantId: "tenant" } as never, "  OpErAtOr  ");

  assert.equal(query, "operator");
  assert.deepEqual(result.items[0], {
    userId: "user-1",
    username: "Operator",
    status: "active",
    membershipStatus: "active",
    createdAt: "2026-01-02T03:04:05.000Z",
    lastLoginAt: null,
    activeSessionCount: 2,
    leadCount: 3,
    canExecuteOc: true,
    hasVerifiedRecoveryEmail: false,
  });
});

test("commission access grants and revokes the capabilities needed for the complete workflow", async (t) => {
  const previousKey = process.env.PRIVILEGED_ACTION_BINDING_KEY;
  process.env.PRIVILEGED_ACTION_BINDING_KEY = "synthetic-privileged-action-binding-key-32-bytes";
  t.after(() => { if (previousKey === undefined) delete process.env.PRIVILEGED_ACTION_BINDING_KEY; else process.env.PRIVILEGED_ACTION_BINDING_KEY = previousKey; });
  const target = "11111111-1111-4111-8111-111111111111";
  const actor = { tenantId: "tenant-a", userId: "manager", role: "manager", sessionId: "session" } as never;
  const grants = new Map<string, any>();
  const auditEvents: any[] = [];
  const repository = {
    transaction: async (fn: (transaction: object) => unknown) => fn({}),
    lockManagerChanges: async () => ({ user: { status: "active", credentialRevision: 1 }, membership: {}, session: { expiresAt: new Date(Date.now() + 100000), credentialRevision: 1 } }),
    findEmployeeMembership: async (tenant: string) => tenant === "tenant-a" ? { status: "active" } : null,
    findTool: async (id: string) => ({ displayName: id }),
    findGrant: async (tenant: string, user: string, tool: string) => grants.get(`${tenant}:${user}:${tool}`),
    buildGrant: (value: object) => ({ ...value }),
    saveGrant: async (grant: any) => { grants.set(`${grant.tenantId}:${grant.userId}:${grant.toolId}`, grant); },
  } as unknown as TeamRepository;
  const persistence = { consume: async () => ({ kind: "execute", confirmationId: "confirmation" }), complete: async () => undefined };
  const service = new TeamService({ record: async (event: unknown) => { auditEvents.push(event); } } as never, repository, persistence as never);
  const input = { toolId: "commission-comparison", canExecute: true, expectedVersion: 0, confirmationToken: `22222222-2222-4222-8222-222222222222.${"a".repeat(40)}`, idempotencyKey: "33333333-3333-4333-8333-333333333333" };
  await service.setAccess(actor, target, input);
  const grant = grants.get(`tenant-a:${target}:commission-comparison`);
  assert.deepEqual([grant.canDiscover, grant.canExecute, grant.canViewResults, grant.canDownloadResults, grant.version], [true, true, true, true, 1]);
  assert.equal((await service.access(actor, target, "commission-comparison")).resultsShared, false);
  await assert.rejects(service.setAccess(actor, target, input));
  await service.setAccess(actor, target, { ...input, canExecute: false, expectedVersion: 1 });
  assert.deepEqual([grant.canDiscover, grant.canExecute, grant.canViewResults, grant.canDownloadResults, grant.version], [false, false, false, false, 2]);
  assert.equal(grants.has(`tenant-a:${target}:oc-policy-verification`), false);
  assert.equal(auditEvents.length, 2);
  await assert.rejects(service.access({ tenantId: "tenant-b" } as never, target, "commission-comparison"));
  await assert.rejects(service.access(actor, target, "other-tool"), BadRequestException);
});
