export const pzuVehicleFields = [
  "registration", "vehicleType", "make", "model", "vin", "productionYear", "engineCapacity", "payload",
] as const;

export type PzuVehicleField = typeof pzuVehicleFields[number];
export type PzuVehicleInput = Record<PzuVehicleField, string | null> & { vehicleValue?: string | null };
export type PzuVehicleLookup =
  | { kind: "found"; vehicle: PzuVehicleInput }
  | { kind: "not_found" }
  | { kind: "registration_mismatch" };

export const pzuVehicleQueue = "pzu-vehicle-export";
export const pzuVehicleFieldMaxLength = 512;

export function normalizeVehicleRegistration(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase();
}
