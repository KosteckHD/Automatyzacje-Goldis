import "reflect-metadata";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { BadRequestException, Controller, Get, Module } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR, NestFactory } from "@nestjs/core";
import { PublicExceptionFilter, PublicOutputInterceptor, sanitizePublicFileName, sanitizePublicOutput, sanitizePublicText } from "./public-output";

const syntheticPesel = "12345678901";

@Controller("public-output-test")
class PublicOutputController {
  @Get("payload") payload() {
    return {
      companyName: `Synthetic ${syntheticPesel}`,
      person: { pesel: syntheticPesel, name: "Synthetic Person" },
      path: "C:\\private\\input.xlsx",
      storageKey: "runs/private.xlsx",
      fileName: "C:\\Users\\synthetic\\12345678901.xlsx",
      nested: { filePath: "/srv/goldis/private.xlsx", note: "Keep this label" },
      selectionFingerprint: `${"a".repeat(10)}12345678901${"b".repeat(43)}`,
      sourceFingerprint: `${"c".repeat(10)}12345678901${"d".repeat(43)}`,
      snapshotFingerprint: `${"e".repeat(10)}12345678901${"f".repeat(43)}`,
    };
  }

  @Get("bad-request") badRequest(): never {
    throw new BadRequestException(`Niepoprawne dane ${syntheticPesel} z C:\\private\\input.xlsx`);
  }

  @Get("internal-error") internalError(): never {
    throw new Error(`database path /srv/goldis/private ${syntheticPesel}`);
  }
}

@Module({
  controllers: [PublicOutputController],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: PublicOutputInterceptor },
    { provide: APP_FILTER, useClass: PublicExceptionFilter },
  ],
})
class PublicOutputHttpTestModule {}

test("public JSON usuwa PESEL i ścieżki oraz maskuje ich wystąpienia w tekście", () => {
  const output = sanitizePublicOutput({
    pesel: syntheticPesel,
    nested: { absolutePath: "C:\\private\\artifact.xlsx", text: `Person ${syntheticPesel}` },
    unchanged: "Synthetic label",
  }) as Record<string, unknown>;
  const serialized = JSON.stringify(output);
  assert.equal(serialized.includes(syntheticPesel), false);
  assert.equal(serialized.includes("C:\\private"), false);
  assert.equal("pesel" in output, false);
  assert.deepEqual(output.nested, { text: "Person [ukryto]" });
  assert.equal(output.unchanged, "Synthetic label");
  assert.equal(sanitizePublicFileName("C:\\temp\\12345678901.xlsx"), "[ukryto].xlsx");
});

test("maskowanie PESEL nie uszkadza UUID zawierającego jedenaście kolejnych cyfr", () => {
  const id = "969c8581-9277-49c3-ab0f-12345678901a";
  assert.equal(sanitizePublicText(`Zadanie ${id}, osoba ${syntheticPesel}`), `Zadanie ${id}, osoba [ukryto]`);
  assert.equal(sanitizePublicOutput({ challengeId: id }).challengeId, id);
});

test("maskowanie nie zmienia poprawnego SHA-256 zawierającego ciąg 11 cyfr", () => {
  const sha256 = `${"a".repeat(10)}12345678901${"b".repeat(43)}`;
  assert.equal(sanitizePublicOutput({ sha256 }).sha256, sha256);
  const output = sanitizePublicOutput({
    selectionFingerprint: sha256,
    sourceFingerprint: sha256,
    snapshotFingerprint: sha256,
    snapshotSha256: sha256,
    resultSha256: sha256,
    label: sha256,
    invalidFingerprint: syntheticPesel,
  });
  assert.equal(output.selectionFingerprint, sha256);
  assert.equal(output.sourceFingerprint, sha256);
  assert.equal(output.snapshotFingerprint, sha256);
  assert.equal(output.snapshotSha256, sha256);
  assert.equal(output.resultSha256, sha256);
  assert.match(output.label, /\[ukryto\]/);
  assert.equal(output.invalidFingerprint, "[ukryto]");
  assert.equal(sanitizePublicOutput({ selectionFingerprint: syntheticPesel }).selectionFingerprint, "[ukryto]");
});

test("globalny interceptor i filter nie zwracają PESEL-i, ścieżek ani błędów wewnętrznych", async () => {
  const app = await NestFactory.create(PublicOutputHttpTestModule, { logger: false });
  try {
    app.setGlobalPrefix("api");
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address() as AddressInfo;
    const root = `http://127.0.0.1:${address.port}/api/public-output-test`;

    const payloadResponse = await fetch(`${root}/payload`);
    assert.equal(payloadResponse.status, 200);
    const payloadText = await payloadResponse.text();
    const payload = JSON.parse(payloadText);
    assert.equal(payload.selectionFingerprint, `${"a".repeat(10)}12345678901${"b".repeat(43)}`);
    assert.equal(payload.sourceFingerprint, `${"c".repeat(10)}12345678901${"d".repeat(43)}`);
    assert.equal(payload.snapshotFingerprint, `${"e".repeat(10)}12345678901${"f".repeat(43)}`);
    assert.equal(payload.companyName.includes(syntheticPesel), false);
    assert.equal(payload.fileName.includes(syntheticPesel), false);
    assert.equal(payloadText.includes("C:\\Users"), false);
    assert.equal(payloadText.includes("/srv/goldis"), false);
    assert.equal(payloadText.includes('"pesel"'), false);
    assert.equal(payloadText.includes('"filePath"'), false);
    assert.match(payloadText, /Keep this label/);

    const badRequest = await fetch(`${root}/bad-request`);
    assert.equal(badRequest.status, 400);
    const badRequestText = await badRequest.text();
    assert.equal(badRequestText.includes(syntheticPesel), false);
    assert.equal(badRequestText.includes("C:\\private"), false);

    const internalError = await fetch(`${root}/internal-error`);
    assert.equal(internalError.status, 500);
    const internalErrorText = await internalError.text();
    assert.equal(internalErrorText.includes(syntheticPesel), false);
    assert.equal(internalErrorText.includes("/srv/goldis"), false);
    assert.equal(internalErrorText.includes("database path"), false);
    assert.match(internalErrorText, /Wystąpił błąd serwera/);
  } finally {
    await app.close();
  }
});
