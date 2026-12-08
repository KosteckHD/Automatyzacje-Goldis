import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseModule } from "../../infrastructure/database";
import { NotificationsModule } from "../notifications/public";
import { BusinessLeadController } from "./business-leads.controller";
import { BusinessLeadService } from "./business-leads.service";
import { LeadsModule } from "./leads.module";
import { PzuVehicleJobsController, WorkerPzuVehicleJobsController } from "./pzu-vehicle-jobs.controller";
import { PzuVehicleJobs } from "./pzu-vehicle-jobs.service";
import { LeadRecyclingService } from "./lead-recycling.service";

test("LeadsModule owns lead routes and service", () => {
  assert.deepEqual(Reflect.getMetadata("imports", LeadsModule), [DatabaseModule, NotificationsModule]);
  assert.deepEqual(Reflect.getMetadata("controllers", LeadsModule), [BusinessLeadController, PzuVehicleJobsController, WorkerPzuVehicleJobsController]);
  assert.deepEqual(Reflect.getMetadata("providers", LeadsModule), [BusinessLeadService, PzuVehicleJobs, LeadRecyclingService]);
  assert.deepEqual(Reflect.getMetadata("exports", LeadsModule), [BusinessLeadService]);
  assert.equal(Reflect.getMetadata("path", BusinessLeadController), "leads");
});
