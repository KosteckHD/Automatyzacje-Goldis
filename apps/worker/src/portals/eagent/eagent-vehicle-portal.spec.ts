import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { EagentVehiclePortal } from "./eagent-vehicle-portal";

test("eAgent reads the expanded vehicle and distinguishes a missing vehicle", {
  skip: process.env.PLAYWRIGHT_INTEGRATION !== "1",
}, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(3_000);
    await page.route("https://cas.warta.pl/**", (route) => route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `
        <form action="https://eagent.warta.pl/view360/login/cas">
          <label>Login: <input></label>
          <label>Hasło: <input type="password"></label>
          <button id="submitBtn">ZALOGUJ</button>
        </form>`,
    }));
    await page.route("https://eagent.warta.pl/**", (route) => route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `
        <a class="bookmarks__bookmark__link" href="#" onclick="showSales(); return false">Sprzedaż</a>
        <main></main>
        <template id="search">
          <div class="row"><span>APK poza systemem Warty?</span><button onclick="this.classList.add('active')">Tak</button></div>
          <input id="fast-input-registration-number">
          <button id="fast-input-check" onclick="lookup()">SPRAWDŹ</button>
          <section></section>
        </template>
        <template id="compressed">
          <div class="row"><span>Dane pojazdu AC</span><button onclick="this.classList.add('active')">Tak</button></div>
          <span class="moto-calculation-vehicle-tile__body__vehicle-cost-label--strong"> 10 100 zł </span>
          <button id="calculation-client-edit-all-client-data" onclick="expand()">EDYTUJ WSZYSTKIE DANE</button>
        </template>
        <template id="expanded">
          <input id="calculation-vehicle-registration-number" value="TEST123">
          <input id="calculation-vehicle-type-select-search" value="Testowy samochód">
          <input id="calculation-vehicle-ie-make-text" value="Marka">
          <input id="calculation-vehicle-ie-model-text" value="Model">
          <input id="calculation-vehicle-vin" value="TESTVIN0000000000">
          <input id="calculation-vehicle-ie-production-year-text" value="2022">
          <div class="row"><span class="widget-input-label">Pojemność</span><input id="calculation-vehicle-capacity" value="1600"></div>
          <input id="calculation-vehicle-payload" value="450">
        </template>
        <script>
          const main = document.querySelector("main");
          function showSales() { main.innerHTML = '<button onclick="showForm()">Komunikacyjne</button>'; }
          function showForm() { main.replaceChildren(document.querySelector("#search").content.cloneNode(true)); }
          function lookup() {
            const section = document.querySelector("section");
            if (!main.querySelector("button.active")) throw new Error("Missing APK option");
            if (document.querySelector("#fast-input-registration-number").value === "MISSING") {
              section.textContent = "Nie znaleziono pojazdu.";
            } else {
              section.replaceChildren(document.querySelector("#compressed").content.cloneNode(true));
            }
          }
          function expand() {
            const section = document.querySelector("section");
            if (!section.querySelector("button.active")) throw new Error("Missing AC option");
            section.replaceChildren(document.querySelector("#expanded").content.cloneNode(true));
            if (document.querySelector("#fast-input-registration-number").value === "OVERSIZED") {
              document.querySelector("#calculation-vehicle-registration-number").value = "OVERSIZED";
              document.querySelector("#calculation-vehicle-ie-model-text").value = "x".repeat(513);
            }
          }
        </script>`,
    }));
    const portal = new EagentVehiclePortal(page);
    await portal.signIn({
      url: "https://cas.warta.pl/cas/login?service=https%3A%2F%2Feagent.warta.pl%2Fview360%2Flogin%2Fcas",
      login: "test",
      password: "fixture",
    });
    assert.deepEqual(await portal.readVehicle("TEST123"), {
      kind: "found",
      vehicle: {
        registration: "TEST123", vehicleType: "Testowy samochód", make: "Marka", model: "Model",
        vin: "TESTVIN0000000000", productionYear: "2022", engineCapacity: "1600", payload: "450",
        vehicleValue: "10 100 zł",
      },
    });
    assert.deepEqual(await portal.readVehicle("OTHER123"), { kind: "registration_mismatch" });
    assert.deepEqual(await portal.readVehicle("MISSING"), { kind: "not_found" });
    const oversized = await portal.readVehicle("OVERSIZED");
    assert.equal(oversized.kind, "found");
    assert.equal(oversized.vehicle.model, null);
  } finally {
    await browser.close();
  }
});
