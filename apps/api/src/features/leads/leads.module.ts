import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../infrastructure/database";
import { NotificationsModule } from "../notifications/public";
import { BusinessLeadController } from "./business-leads.controller";
import { BusinessLeadService } from "./business-leads.service";
import { PzuVehicleJobsController, WorkerPzuVehicleJobsController } from "./pzu-vehicle-jobs.controller";
import { PzuVehicleJobs } from "./pzu-vehicle-jobs.service";
import { LeadRecyclingService } from "./lead-recycling.service";

@Module({
  imports: [DatabaseModule, NotificationsModule],
  controllers: [BusinessLeadController, PzuVehicleJobsController, WorkerPzuVehicleJobsController],
  providers: [BusinessLeadService, PzuVehicleJobs, LeadRecyclingService],
  exports: [BusinessLeadService],
})
export class LeadsModule {}
