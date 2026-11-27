export type WorkerRuntimeStatus = Readonly<{ mode: "off" | "live"; portalConfigValid: boolean; observedAt: Date }>;

export function automationReadiness(input: {
  servicesReady: boolean;
  worker: WorkerRuntimeStatus | null;
  profileConflictAt?: Date | null;
  now?: number;
  freshnessMs?: number;
}) {
  const now = input.now ?? Date.now();
  const observedAt = input.worker ? new Date(input.worker.observedAt).getTime() : Number.NaN;
  const fresh = Boolean(
    input.worker &&
      Number.isFinite(observedAt) &&
      now >= observedAt &&
      now - observedAt <= (input.freshnessMs ?? 30_000),
  );
  const automationReady =
    input.servicesReady && fresh && input.worker?.mode === "live" && input.worker.portalConfigValid;
  const conflictAt = input.profileConflictAt ? new Date(input.profileConflictAt).getTime() : Number.NaN;
  const profileConflict = !fresh && Number.isFinite(conflictAt) && now >= conflictAt && now - conflictAt <= 120_000;
  return {
    status: automationReady ? "ready" : "waiting",
    automationReady,
    servicesReady: input.servicesReady,
    worker: fresh ? "online" : "offline",
    profileConflict,
    portalMode: fresh && input.worker ? input.worker.mode : "unknown",
    portalConfig: fresh && input.worker?.portalConfigValid ? "valid" : "unavailable",
    message: !input.servicesReady
      ? "Sprawdź dostępność API, bazy i kolejki."
      : !fresh
        ? profileConflict
          ? "Profil przeglądarki jest zajęty. Skontaktuj się z administratorem."
          : "Worker automatyzacji nie odpowiada."
        : input.worker?.mode === "off"
          ? "Portale wyłączone."
          : !input.worker?.portalConfigValid
            ? "Konfiguracja portali nie jest gotowa."
            : "Worker i konfiguracja portali są gotowe. Portal może poprosić o logowanie lub kod SMS.",
  } as const;
}
