import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
  CallHandler,
} from "@nestjs/common";
import type { Response } from "express";
import { map, type Observable } from "rxjs";

const peselLike = /(?<!\d)\d{11}(?!\d)/g;
const uuidLike = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
const windowsAbsolutePath = /(^|[\s("'=])(?:[A-Za-z]:[\\/]|\\\\[^\\/\s]+\\[^\\/\s]+\\)[^\r\n"'<>]*/g;
const posixAbsolutePath = /(^|[\s("'=])\/(?!\/)(?:[^\s/"'<>]+\/)*[^\s/"'<>]*/g;
const privateField = /pesel|path|storagekey|artifactroot/i;
const routeUuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const safeInternalHref = new RegExp(
  `^(?:/tools/oc-policy-verification\\?resultSetId=${routeUuid}&step=results|/(?:imports|submissions)/${routeUuid})$`,
  "i",
);
const publicDigestFields = new Set([
  "sha256",
  "sourceFingerprint",
  "selectionFingerprint",
  "snapshotFingerprint",
  "snapshotSha256",
  "resultSha256",
]);

function maskPeselsOutsideUuids(value: string): string {
  let result = "";
  let cursor = 0;
  for (const match of value.matchAll(uuidLike)) {
    const index = match.index;
    if (index === undefined) continue;
    result += value.slice(cursor, index).replace(peselLike, "[ukryto]");
    result += match[0];
    cursor = index + match[0].length;
  }
  return result + value.slice(cursor).replace(peselLike, "[ukryto]");
}

export function sanitizePublicText(value: string): string {
  return maskPeselsOutsideUuids(value)
    .replace(windowsAbsolutePath, (_match, prefix: string) => `${prefix}[ścieżka ukryta]`)
    .replace(posixAbsolutePath, (_match, prefix: string) => `${prefix}[ścieżka ukryta]`);
}

export function sanitizePublicPhone(value: string): string {
  const text = value.trim();
  const digits = text.replace(/\D/g, "");
  const formattedPolishNumber = /^(?:\+?48[\s()./-]*)?\d{3}[\s()./-]*\d{3}[\s()./-]*\d{3}$/.test(text)
    && (digits.length === 9 || (digits.length === 11 && digits.startsWith("48")));
  const formattedInternationalNumber = text.startsWith("+") && /^[+\d\s()./-]+$/.test(text)
    && digits.length >= 8 && digits.length <= 15;
  return formattedPolishNumber || formattedInternationalNumber ? text : sanitizePublicText(value);
}

export function sanitizePublicFileName(value: string, fallback = "plik.xlsx"): string {
  const basename = value.replace(/\\/g, "/").split("/").at(-1) ?? "";
  const safe = sanitizePublicText(basename)
    .replace(/[\u0000-\u001f\u007f\r\n"\\/]/g, "_")
    .trim()
    .slice(0, 180);
  return safe && safe !== "." && safe !== ".." ? safe : fallback;
}

/** Removes sensitive fields and masks sensitive/path-like values from public JSON. */
export function sanitizePublicOutput<T>(value: T, keyHint = ""): T {
  if (typeof value === "string") {
    if (publicDigestFields.has(keyHint) && /^[0-9a-f]{64}$/i.test(value)) return value as T;
    if (keyHint === "href" && safeInternalHref.test(value)) return value as T;
    return (keyHint === "phone" ? sanitizePublicPhone(value) : sanitizePublicText(value)) as T;
  }
  if (!value || typeof value !== "object" || value instanceof Date || value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return value.map((item) => sanitizePublicOutput(item)) as T;

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;

  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (privateField.test(key)) continue;
    const phoneValue = key === "phone" || (key === "value" && (value as Record<string, unknown>).type === "phone");
    result[key] = sanitizePublicOutput(item, phoneValue ? "phone" : key);
  }
  return result as T;
}

@Injectable()
export class PublicOutputInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((value) => sanitizePublicOutput(value)));
  }
}

@Catch()
export class PublicExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const body = exception instanceof HttpException
      ? sanitizePublicOutput(exception.getResponse())
      : { statusCode: 500, message: "Wystąpił błąd serwera" };
    response.status(status).json(sanitizePublicOutput({
      ...(typeof body === "object" && body !== null && !Array.isArray(body) ? body : { message: body }),
    }));
  }
}
