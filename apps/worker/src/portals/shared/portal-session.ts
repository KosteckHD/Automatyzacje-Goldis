import type { Locator, Page } from "playwright";
import type { BrowserSession, Portal } from "../../infrastructure/browser/browser";

export type PortalSessionState =
  | "authenticated"
  | "login_required"
  | "waiting_for_sms"
  | "access_denied"
  | "navigation_error"
  | "unknown";

export type SmsSubmissionResult = "accepted" | "rejected" | "expired" | "uncertain" | "session_lost";

export type PortalSessionSelectors = Readonly<{
  authenticated: string;
  loginForm: string;
  usernameInput: string;
  passwordInput: string;
  loginSubmit: string;
  smsChallenge: string;
  smsFrame?: string;
  /** Observed frame path distinguishes SMS from other methods sharing the MFA shell. */
  smsFramePath?: string;
  smsCodeInput?: string;
  smsCodeSubmit?: string;
  smsRememberDevice?: string;
  smsResendCode?: string;
  /** Explicit portal markers; a retained SMS form alone is never treated as rejection. */
  smsCodeRejected?: string;
  smsCodeExpired?: string;
  accessDenied: string;
  /** Visible marker on an SSO landing page that must return to the configured application URL. */
  postLoginLanding?: string;
  /** A verified informational notice, scoped to its title and own dismiss action. */
  optionalOverlay?: Readonly<{ container: string; dismissButton: string }>;
}>;

export type PortalSessionOptions = Readonly<{
  entryUrl: string;
  /** Explicit HTTPS origins are needed if the portal redirects between its application and login host. */
  allowedOrigins?: readonly string[];
  selectors: PortalSessionSelectors;
  transitionTimeoutMs?: number;
  /** Fenced per-run authorization checked immediately before an external portal action. */
  beforeAction?: () => Promise<void>;
}>;

export type PortalCredentials = Readonly<{ username: string; password: string }>;

/** Shared session boundary for an explicitly configured portal; never reads or solves MFA challenges. */
export class PortalSession {
  private loginAttempted = false;

  constructor(
    private readonly browser: BrowserSession,
    private readonly portal: Portal,
    private readonly options: PortalSessionOptions,
    configErrorCode = `${portal.toUpperCase()}_SESSION_CONFIG_INVALID`,
  ) {
    let url: URL;
    try {
      url = new URL(options.entryUrl);
    } catch {
      throw new Error(configErrorCode);
    }
    const allowedOrigins = options.allowedOrigins ?? [url.origin];
    const requiredSelectors = [options.selectors.authenticated, options.selectors.loginForm, options.selectors.usernameInput,
      options.selectors.passwordInput, options.selectors.loginSubmit, options.selectors.smsChallenge, options.selectors.accessDenied];
    const optionalSmsSelectorInvalid = Boolean(options.selectors.smsCodeInput) !== Boolean(options.selectors.smsCodeSubmit)
      || (options.selectors.smsFramePath !== undefined
        && (!options.selectors.smsFrame || !/^\/(?!\/)[A-Za-z0-9/_-]+$/.test(options.selectors.smsFramePath)))
      || [options.selectors.smsFrame, options.selectors.smsFramePath, options.selectors.smsCodeInput, options.selectors.smsCodeSubmit,
        options.selectors.smsRememberDevice, options.selectors.smsResendCode,
        options.selectors.smsCodeRejected, options.selectors.smsCodeExpired, options.selectors.postLoginLanding]
        .some((selector) => selector !== undefined && !selector.trim());
    const timeout = options.transitionTimeoutMs ?? 10_000;
    const overlay = options.selectors.optionalOverlay;
    if (url.protocol !== "https:" || requiredSelectors.some((selector) => !selector.trim()) || optionalSmsSelectorInvalid
      || (overlay !== undefined && (!overlay.container?.trim() || !overlay.dismissButton?.trim()))
      || allowedOrigins.length === 0 || allowedOrigins.some((origin) => {
        try {
          return new URL(origin).protocol !== "https:" || new URL(origin).origin !== origin;
        } catch {
          return true;
        }
      })
      || !Number.isInteger(timeout) || timeout < 100 || timeout > 30_000) {
      throw new Error(configErrorCode);
    }
  }

  /** Reuses the persistent page and recognizes its current screen before navigating or logging in. */
  async openApplicationEntry(): Promise<PortalSessionState> {
    const page = await this.browser.page(this.portal);
    try {
      await this.options.beforeAction?.();
      await page.goto(this.options.entryUrl, { waitUntil: "domcontentloaded" });
    } catch { return "navigation_error"; }
    return this.ensureAuthenticated();
  }

  async ensureAuthenticated(verifyExisting = false): Promise<PortalSessionState> {
    const page = await this.browser.page(this.portal);
    if (page.url().startsWith("chrome-error://")) return "navigation_error";
    if (verifyExisting && page.url() !== "about:blank") {
      const state = await this.readState(page);
      if (state === "authenticated" || state === "waiting_for_sms") return state;
    }
    if (page.url() === "about:blank" || verifyExisting) {
      try {
        await this.options.beforeAction?.();
        await page.goto(this.options.entryUrl, { waitUntil: "domcontentloaded" });
      } catch {
        return "navigation_error";
      }
    }
    const allowedOrigins = this.options.allowedOrigins ?? [new URL(this.options.entryUrl).origin];
    try {
      if (!allowedOrigins.includes(new URL(page.url()).origin)) return "access_denied";
    } catch {
      return "navigation_error";
    }
    const deadline = Date.now() + (this.options.transitionTimeoutMs ?? 10_000);
    let state = await this.readState(page);
    while (state === "unknown" && Date.now() < deadline) {
      await page.waitForTimeout(100);
      state = await this.readState(page);
    }
    return state;
  }

  /** Makes one credential attempt only after the configured login marker is visible. */
  async signIn(credentials?: PortalCredentials, verifyExisting = false): Promise<PortalSessionState> {
    const currentState = await this.ensureAuthenticated(verifyExisting);
    if (currentState === "authenticated") this.loginAttempted = false;
    if (currentState !== "login_required" || !credentials?.username || !credentials.password || this.loginAttempted) return currentState;
    this.loginAttempted = true;

    const page = await this.browser.page(this.portal);
    try {
      const username = page.locator(this.options.selectors.usernameInput).filter({ visible: true });
      const password = page.locator(this.options.selectors.passwordInput).filter({ visible: true });
      const submit = page.locator(this.options.selectors.loginSubmit).filter({ visible: true });
      for (const target of [username, password, submit]) {
        if (await target.count() !== 1 || !await target.isEnabled()) return "unknown";
      }
      await this.options.beforeAction?.();
      await username.fill(credentials.username);
      await password.fill(credentials.password);
      await this.options.beforeAction?.();
      await submit.click();
    } catch {
      return "unknown";
    }
    const outcome = await this.waitForOutcome(page);
    if (outcome === "authenticated") this.loginAttempted = false;
    return outcome;
  }

  /** A new explicit login cycle may start after the portal has rejected a prior attempt. */
  resetLoginAttempt(): void {
    this.loginAttempted = false;
  }

  /** Reopens the portal entry for login recovery. A review can keep a verified application page. */
  async reopenAfterSmsTimeout(reuseAuthenticated = false): Promise<PortalSessionState> {
    const page = await this.browser.page(this.portal);
    try {
      if (reuseAuthenticated && await this.readState(page).catch(() => "unknown") === "authenticated") return "authenticated";
      this.resetLoginAttempt();
      await this.options.beforeAction?.();
      await page.goto(this.options.entryUrl, { waitUntil: "domcontentloaded" });
      const state = await this.ensureAuthenticated();
      if (this.portal === "pzu" && state === "unknown"
        && await page.getByRole("heading", { name: "Przetwarzanie w toku dla Twojej bieżącej sesji.", exact: true }).isVisible()) {
        // This is the portal's stalled access-policy page, not a pending SMS.
        // A single explicit retry gets a fresh F5 session and keeps the device token.
        await this.options.beforeAction?.();
        await this.browser.clearStalledPzuAccessSession();
        await page.goto(this.options.entryUrl, { waitUntil: "domcontentloaded" });
        return this.ensureAuthenticated();
      }
      return state;
    } catch { return "navigation_error"; }
  }

  /** One operator-requested resend; delayed DOM availability never triggers a fresh login. */
  async resendSmsCodeIfAvailable(waitTimeoutMs = 25_000): Promise<"resent" | "unavailable" | "error"> {
    const selector = this.options.selectors.smsResendCode;
    if (!selector) return "unavailable";
    const page = await this.browser.page(this.portal);
    if (await this.ensureAuthenticated() !== "waiting_for_sms") return "unavailable";
    try {
      if (!Number.isInteger(waitTimeoutMs) || waitTimeoutMs < 100 || waitTimeoutMs > 30_000) return "error";
      const deadline = Date.now() + waitTimeoutMs;
      while (true) {
        // This observes the current DOM only: no resend or login request while waiting.
        if (!await this.isVisible(page, this.options.selectors.smsChallenge)) return "error";
        const buttons = this.smsLocators(page, selector);
        const count = await buttons.count();
        if (count > 1) return "error";
        if (count === 1 && await buttons.isVisible() && await buttons.isEnabled()
          && await buttons.getAttribute("aria-disabled") !== "true") {
          await this.options.beforeAction?.();
          await buttons.click({ timeout: 1_000 });
          return "resent";
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) return "error";
        await page.waitForTimeout(Math.min(500, remaining));
      }
    } catch { return "error"; }
  }

  /** Submits an operator-provided code once, then clears both the browser field and caller-owned bytes. */
  async submitSmsCode(code: Buffer, expiresAt?: Date): Promise<SmsSubmissionResult> {
    const selectors = this.options.selectors;
    let filledInput: Locator | null = null;
    let phase = "validate_code";
    let outcome: SmsSubmissionResult = "uncertain";
    const finish = (value: SmsSubmissionResult) => { outcome = value; return value; };
    try {
      if (!Buffer.isBuffer(code) || !/^\d{4,10}$/.test(code.toString("ascii"))) return finish("uncertain");
      if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || Date.now() >= expiresAt.getTime())) return finish("expired");
      phase = "read_session";
      const state = await this.ensureAuthenticated();
      if (state === "access_denied" || state === "navigation_error" || state === "login_required") return finish("session_lost");
      if (state !== "waiting_for_sms") return finish("uncertain");
      if (!selectors.smsCodeInput || !selectors.smsCodeSubmit) return finish("uncertain");

      const page = await this.browser.page(this.portal);
      if (selectors.smsCodeExpired && await this.isVisibleInSmsFrame(page, selectors.smsCodeExpired)) return finish("expired");
      if (this.portal === "pzu" && selectors.smsRememberDevice) {
        const rememberMatches = this.smsLocators(page, selectors.smsRememberDevice);
        if (await rememberMatches.count() > 1) return finish("uncertain");
        const remember = rememberMatches.first();
        if (await remember.isVisible()) {
          if (await remember.evaluate((element) => element.tagName.toLowerCase()) !== "input"
            || await remember.getAttribute("type") !== "checkbox") return finish("uncertain");
          await this.options.beforeAction?.();
          phase = "remember_device";
          await remember.check();
        }
      }
      const input = this.smsLocators(page, selectors.smsCodeInput);
      if (await input.count() !== 1 || !await input.isVisible() || !await input.isEnabled()) return finish("uncertain");
      await this.options.beforeAction?.();
      if (expiresAt && Date.now() >= expiresAt.getTime()) return finish("expired");
      phase = "fill_code";
      await input.fill(code.toString("ascii"));
      filledInput = input;
      const submit = this.smsLocators(page, selectors.smsCodeSubmit);
      if (await submit.count() !== 1 || !await submit.first().isVisible() || !await submit.isEnabled()) return finish("uncertain");
      await this.options.beforeAction?.();
      if (expiresAt && Date.now() >= expiresAt.getTime()) return finish("expired");
      phase = "submit_code";
      await submit.click();
      phase = "wait_for_outcome";
      return finish(await this.waitForSmsSubmission(page));
    } catch {
      return finish("uncertain");
    } finally {
      console.warn("PORTAL_SMS_SUBMISSION", JSON.stringify({ portal: this.portal, phase, outcome,
        navigation: this.browser.navigationDiagnostics?.(this.portal) }));
      if (Buffer.isBuffer(code)) code.fill(0);
      if (filledInput) {
        try {
          await filledInput.evaluate((element) => {
            if ("value" in element) (element as HTMLInputElement).value = "";
          });
        } catch {
          // The portal may replace the MFA form after submission; the input buffer is still zeroed.
        }
      }
    }
  }

  private smsLocators(page: Page, selector: string): Locator {
    const frame = this.options.selectors.smsFrame;
    return frame ? page.frameLocator(frame).locator(selector) : page.locator(selector);
  }

  private async waitForOutcome(page: Page): Promise<PortalSessionState> {
    const deadline = Date.now() + (this.options.transitionTimeoutMs ?? 10_000);
    let state = await this.readState(page);
    while (state === "login_required" || state === "unknown") {
      if (Date.now() >= deadline) return state;
      await page.waitForTimeout(100);
      state = await this.readState(page);
    }
    return state;
  }

  private async waitForSmsOutcome(page: Page): Promise<PortalSessionState> {
    const deadline = Date.now() + (this.options.transitionTimeoutMs ?? 10_000);
    let state = await this.readState(page);
    while (state === "waiting_for_sms" || state === "unknown") {
      if (Date.now() >= deadline) return state;
      await page.waitForTimeout(100);
      state = await this.readState(page);
    }
    return state;
  }

  private async waitForSmsSubmission(page: Page): Promise<SmsSubmissionResult> {
    const selectors = this.options.selectors;
    const deadline = Date.now() + (this.options.transitionTimeoutMs ?? 10_000);
    while (Date.now() < deadline) {
      if (selectors.smsCodeExpired && await this.isVisibleInSmsFrame(page, selectors.smsCodeExpired)) return "expired";
      if (selectors.smsCodeRejected && await this.isVisibleInSmsFrame(page, selectors.smsCodeRejected)) return "rejected";
      const state = await this.readState(page);
      if (state === "authenticated") return "accepted";
      if (state === "access_denied" || state === "navigation_error" || state === "login_required") return "session_lost";
      await page.waitForTimeout(100);
    }
    return "uncertain";
  }

  private async isVisibleInSmsFrame(page: Page, selector: string): Promise<boolean> {
    try {
      const marker = this.smsLocators(page, selector).filter({ visible: true });
      return await marker.count() === 1 && await marker.isVisible();
    }
    catch { return false; }
  }

  private async readSmsState(page: Page): Promise<PortalSessionState> {
    const selectors = this.options.selectors;
    if (!selectors.smsFrame) return "waiting_for_sms";
    // A visible Secfense shell can still be loading or host a different MFA method.
    // Keep that screen unknown; never submit a login form behind the overlay.
    if (!selectors.smsCodeInput || !selectors.smsCodeSubmit
      || !await this.isVisibleInSmsFrame(page, selectors.smsCodeInput)
      || !await this.isVisibleInSmsFrame(page, selectors.smsCodeSubmit)) return "unknown";
    if (selectors.smsFramePath) {
      try {
        const matchesPath = await this.smsLocators(page, selectors.smsCodeInput).evaluate(
          (_input, expectedPath) => window.location.pathname === expectedPath,
          selectors.smsFramePath, { timeout: 1_000 },
        );
        if (!matchesPath) return "unknown";
      } catch { return "unknown"; }
    }
    return "waiting_for_sms";
  }

  private async readState(page: Page, allowLandingRedirect = true): Promise<PortalSessionState> {
    if (page.url().startsWith("chrome-error://")) return "navigation_error";
    const allowedOrigins = this.options.allowedOrigins ?? [new URL(this.options.entryUrl).origin];
    try {
      if (!allowedOrigins.includes(new URL(page.url()).origin)) return "access_denied";
    } catch {
      return "navigation_error";
    }
    // Some SSO/proxy errors use this standard heading instead of the portal's
    // configured "Access denied" marker. Never treat that page as a login form.
    if (await page.getByRole("heading", { name: "403 Forbidden", exact: true }).isVisible().catch(() => false)
      || await this.isVisible(page, this.options.selectors.accessDenied)) return "access_denied";
    await this.dismissKnownNotice(page);
    if (allowLandingRedirect && this.options.selectors.postLoginLanding
      && await this.isVisible(page, this.options.selectors.postLoginLanding)) {
      try {
        await this.options.beforeAction?.();
        await page.goto(this.options.entryUrl, { waitUntil: "domcontentloaded" });
      } catch {
        return "navigation_error";
      }
      return this.readState(page, false);
    }
    if (await this.isVisible(page, this.options.selectors.smsChallenge)) return this.readSmsState(page);
    if (await this.isVisible(page, this.options.selectors.loginForm)) return "login_required";
    if (await this.isVisible(page, this.options.selectors.authenticated)) return "authenticated";
    return "unknown";
  }

  private async dismissKnownNotice(page: Page): Promise<void> {
    const configured = this.options.selectors.optionalOverlay;
    if (!configured) return;
    const overlays = page.locator(configured.container).filter({ visible: true });
    // News may arrive just after the authenticated shell becomes visible.
    if (!await overlays.count() && await this.isVisible(page, this.options.selectors.authenticated)) {
      await overlays.first().waitFor({ state: "visible", timeout: 1000 }).catch(() => undefined);
    }
    if (!await overlays.count()) return;
    if (await overlays.count() !== 1) throw new Error("PORTAL_NOTICE_UNHANDLED");
    const dismiss = overlays.locator(configured.dismissButton).filter({ visible: true });
    await dismiss.first().waitFor({ state: "visible", timeout: 3000 }).catch(() => { throw new Error("PORTAL_NOTICE_UNHANDLED"); });
    if (await dismiss.count() !== 1 || !await dismiss.isEnabled()) throw new Error("PORTAL_NOTICE_UNHANDLED");
    await this.options.beforeAction?.();
    await dismiss.click();
    // Never click again when the first dismissal has an uncertain outcome.
    await overlays.waitFor({ state: "hidden", timeout: 3000 }).catch(() => { throw new Error("PORTAL_NOTICE_UNHANDLED"); });
  }

  private async isVisible(page: Page, selector: string): Promise<boolean> {
    try {
      const marker = page.locator(selector).filter({ visible: true });
      return await marker.count() === 1 && await marker.isVisible();
    } catch {
      return false;
    }
  }
}
