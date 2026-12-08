import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConflictException } from "@nestjs/common";
import { tmpdir } from "node:os";
import type { AuditService } from "../audit/public";
import { CommissionFileModel, CommissionRunFileModel } from "./commissions.model";
import type { CommissionsRepository } from "./commissions.repository";
import { CommissionsService } from "./commissions.service";

const fileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const actor = { tenantId: "tenant", userId: "user", role: "operator" as const };

test("used files cannot be deleted and unused files are deleted with a transactional audit", async () => {
  const transaction = { LOCK: { UPDATE: Symbol("UPDATE") } };
  const row = { fileId, sourceType: "ASF", deletedAt: null as Date | null, validationState: "ready", storageKey: `commission-files/${fileId}.blob` };
  let used = true;
  let saves = 0;
  let audits = 0;
  const repository = {
    transaction: async (fn: (tx: typeof transaction) => Promise<unknown>) => fn(transaction),
    findOne: async (model: unknown, options: { transaction: unknown; lock?: unknown }) => {
      assert.equal(options.transaction, transaction);
      if (model === CommissionFileModel) { assert.equal(options.lock, transaction.LOCK.UPDATE); return row; }
      if (model === CommissionRunFileModel) return used ? {} : null;
      throw new Error("unexpected model");
    },
    save: async (_value: unknown, options: { transaction: unknown }) => { assert.equal(options.transaction, transaction); saves += 1; },
  } as unknown as CommissionsRepository;
  const audit = { record: async (_event: unknown, tx: unknown) => { assert.equal(tx, transaction); audits += 1; } } as unknown as AuditService;
  const service = new CommissionsService(repository, audit);
  await assert.rejects(service.deleteFile(actor, fileId), ConflictException);
  assert.equal(saves, 0);
  assert.equal(audits, 0);
  used = false;
  const previous = process.env.API_EXPORT_DIR;
  process.env.API_EXPORT_DIR = tmpdir();
  try {
    assert.deepEqual(await service.deleteFile(actor, fileId), { deleted: true });
    assert.equal(row.validationState, "deleted");
    assert.ok(row.deletedAt instanceof Date);
    assert.equal(saves, 1);
    assert.equal(audits, 1);
  } finally {
    if (previous === undefined) delete process.env.API_EXPORT_DIR;
    else process.env.API_EXPORT_DIR = previous;
  }
});
