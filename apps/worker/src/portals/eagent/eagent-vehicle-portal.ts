import { normalizeVehicleRegistration, pzuVehicleFieldMaxLength, type PzuVehicleInput, type PzuVehicleLookup } from "@goldis/core";
import type { Locator, Page } from "playwright";

const casOrigin = "https://cas.warta.pl";
const eagentOrigin = "https://eagent.warta.pl";

export type EagentLogin = { url: string; login: string; password: string };

export function readEagentLogin(environment: NodeJS.ProcessEnv): EagentLogin {
  const { EAGENT_LOGIN_URL: url, EAGENT_LOGIN: login, EAGENT_PASSWORD: password } = environment;
  if (!url || !login || !password) throw new Error("EAGENT_CONFIG_MISSING");
  return { url, login, password };
}

export class EagentVehiclePortal {
  constructor(private readonly page: Page) {}

  async signIn(credentials: EagentLogin): Promise<void> {
    const entry = new URL(credentials.url);
    const application = new URL(entry.searchParams.get("service") ?? "");
    if (entry.origin !== casOrigin || entry.pathname !== "/cas/login" || entry.username || entry.password
      || application.origin !== eagentOrigin || application.pathname !== "/view360/login/cas"
      || application.username || application.password) throw new Error("EAGENT_LOGIN_DESTINATION_INVALID");
    await this.page.goto(entry.href, { waitUntil: "domcontentloaded" });
    if (new URL(this.page.url()).origin === casOrigin) {
      await this.page.getByLabel(/Login:/i).fill(credentials.login);
      await this.page.locator('input[type="password"]:visible').fill(credentials.password);
      await this.page.locator("#submitBtn").click();
    }
    await this.salesLink().waitFor({ state: "visible" });
    this.assertApplication();
    await this.dismissCookiePreferences();
  }

  async readVehicle(registration: string): Promise<PzuVehicleLookup> {
    this.assertApplication();
    const key = normalizeVehicleRegistration(registration);
    if (!key || key === "BRAK") throw new Error("EAGENT_REGISTRATION_REQUIRED");
    await this.salesLink().click();
    await this.page.getByText("Komunikacyjne", { exact: true }).filter({ visible: true }).click();
    await this.setYes("APK poza systemem Warty?");
    await this.page.locator("#fast-input-registration-number:visible").fill(registration);
    await this.page.locator("#fast-input-check:visible").click();

    const vehicleAc = this.page.getByText("Dane pojazdu AC", { exact: true }).filter({ visible: true });
    const notFound = this.page.getByText(/^Nie znaleziono pojazdu[.!]?$/i).filter({ visible: true });
    await vehicleAc.or(notFound).waitFor({ state: "visible" });
    if (await notFound.isVisible()) return { kind: "not_found" };

    await this.setYes("Dane pojazdu AC");
    const edit = this.page.locator("#calculation-client-edit-all-client-data");
    await edit.waitFor({ state: "visible" });
    const collapsedValue = await this.readVehicleValue();
    await edit.click();
    await edit.waitFor({ state: "hidden" });
    const vehicleRegistration = this.page.locator("#calculation-vehicle-registration-number:visible");
    await vehicleRegistration.waitFor({ state: "visible" });
    const verifiedRegistration = (await vehicleRegistration.inputValue()).trim();
    if (verifiedRegistration.length > pzuVehicleFieldMaxLength || normalizeVehicleRegistration(verifiedRegistration) !== key) {
      return { kind: "registration_mismatch" };
    }
    const vehicle: PzuVehicleInput = {
      registration: verifiedRegistration,
      vehicleType: await this.readInput("#calculation-vehicle-type-select-search"),
      make: await this.readInput("#calculation-vehicle-ie-make-text", /^Marka$/i),
      model: await this.readInput("#calculation-vehicle-ie-model-text", /^Model$/i),
      vin: await this.readInput("#calculation-vehicle-vin"),
      productionYear: await this.readInput("#calculation-vehicle-ie-production-year-text", /^Rok produkcji$/i),
      engineCapacity: await this.readInput("#calculation-vehicle-capacity", /^Pojemność(?: silnika)?(?:\s*(?:\[cm[³3]\]|\(cm[³3]\)))?$/i),
      payload: await this.readInput("#calculation-vehicle-payload"),
      vehicleValue: await this.readVehicleValue() ?? collapsedValue,
    };
    return { kind: "found", vehicle };
  }

  private assertApplication(): void {
    if (new URL(this.page.url()).origin !== eagentOrigin) throw new Error("EAGENT_SESSION_UNAVAILABLE");
  }

  private salesLink(): Locator {
    return this.page.locator("a.bookmarks__bookmark__link").filter({ hasText: /^\s*Sprzedaż\s*$/ }).filter({ visible: true });
  }

  private async dismissCookiePreferences(): Promise<void> {
    const dialog = this.page.getByRole("dialog").filter({ hasText: "Twoje preferencje cookies", visible: true });
    if (!await dialog.isVisible()) return;
    await dialog.getByRole("button", { name: "Zmieniam ustawienia", exact: true }).click();
    for (const checkbox of await dialog.locator('input[type="checkbox"]:checked:enabled').all()) {
      await checkbox.uncheck();
    }
    await dialog.getByRole("button", { name: "Zatwierdź", exact: true }).click();
  }

  private async setYes(label: string): Promise<void> {
    const caption = this.page.getByText(label, { exact: true }).filter({ visible: true });
    const row = caption.locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' row ')][1]");
    await row.getByText(/^\s*TAK\s*$/i).filter({ visible: true }).click();
  }

  private async readVehicleValue(): Promise<string | null> {
    const labels = await this.page.locator("span.moto-calculation-vehicle-tile__body__vehicle-cost-label--strong:visible").allTextContents();
    const value = labels.length === 1 ? labels[0].trim() : "";
    return value && value.length <= pzuVehicleFieldMaxLength ? value : null;
  }

  private async readInput(selector: string, caption?: RegExp): Promise<string | null> {
    let input = this.page.locator(selector).filter({ visible: true });
    if (!await input.count()) {
      if (!caption) return null;
      const label = this.page.locator(".widget-input-label").filter({ hasText: caption, visible: true });
      const row = label.locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' row ')][1]");
      input = row.locator("input:visible");
      if (!await input.count()) return null;
    }
    const value = (await input.inputValue()).trim();
    return value.length <= pzuVehicleFieldMaxLength ? value || null : null;
  }
}
