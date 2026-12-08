import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, Param, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { readSessionPrincipal, SessionGuard, verifyCsrfRequest } from "../auth";
import { artifactDownloadHeaders } from "../results/public";
import { WorkerResultGuard } from "../results/public";
import { isPzuJobId, PzuVehicleJobs } from "./pzu-vehicle-jobs.service";

function actor(request: Request, mutating = false) {
  const principal = readSessionPrincipal(request);
  if (!principal || (mutating && !verifyCsrfRequest(request))) throw new ForbiddenException();
  return principal;
}

@Controller("leads/:leadId/snapshots/:runId/vehicles/pzu-exports")
@UseGuards(SessionGuard)
export class PzuVehicleJobsController {
  constructor(@Inject(PzuVehicleJobs) private readonly jobs: PzuVehicleJobs) {}

  @Post()
  @HttpCode(202)
  start(@Req() req: Request, @Param("leadId") leadId: string, @Param("runId") runId: string, @Body() body: { requestKey?: unknown }) {
    return this.jobs.start(actor(req, true), leadId, runId, body?.requestKey);
  }

  @Get()
  list(@Req() req: Request, @Param("leadId") leadId: string, @Param("runId") runId: string) {
    return this.jobs.list(actor(req), leadId, runId);
  }

  @Get(":id")
  status(@Req() req: Request, @Param("leadId") leadId: string, @Param("runId") runId: string, @Param("id") id: string) {
    return this.jobs.status(actor(req), leadId, runId, id);
  }

  @Post(":id/resume")
  @HttpCode(202)
  resume(@Req() req: Request, @Param("leadId") leadId: string, @Param("runId") runId: string, @Param("id") id: string) {
    return this.jobs.resume(actor(req, true), leadId, runId, id);
  }

  @Get(":id/workbook")
  async workbook(@Req() req: Request, @Res() res: Response, @Param("leadId") leadId: string, @Param("runId") runId: string, @Param("id") id: string) {
    const file = await this.jobs.workbook(actor(req), leadId, runId, id);
    for (const [name, value] of Object.entries(artifactDownloadHeaders(file.fileName, file.bytes.byteLength)))
      res.setHeader(name, value);
    res.send(file.bytes);
  }
}

@Controller("internal/worker-pzu-exports")
@UseGuards(WorkerResultGuard)
export class WorkerPzuVehicleJobsController {
  constructor(@Inject(PzuVehicleJobs) private readonly jobs: PzuVehicleJobs) {}

  @Post(":id/:action")
  @HttpCode(200)
  update(@Param("id") id: string, @Param("action") action: string, @Body() body: Record<string, unknown> | undefined) {
    if (!isPzuJobId(id) || !body || !this.jobs.enabled) throw new BadRequestException();
    if (action === "claim" && typeof body.generation === "number" && Number.isSafeInteger(body.generation)) {
      return this.jobs.claim(id, body.generation);
    }
    if (!isPzuJobId(body.leaseId)) throw new BadRequestException();
    if (action === "next") return this.jobs.next(id, body.leaseId);
    if (action === "finish") return this.jobs.finish(id, body.leaseId);
    if (action === "checkpoint" && isPzuJobId(body.itemId)) return this.jobs.checkpoint(id, body.leaseId, body.itemId, body.outcome);
    if (action === "pause" && (body.reason === "configuration" || body.reason === "portal_unavailable"
      || body.reason === "portal_authentication_failed" || body.reason === "checkpoint_failed" || body.reason === "publication_failed")) {
      return this.jobs.pause(id, body.leaseId, body.reason);
    }
    throw new BadRequestException();
  }
}
