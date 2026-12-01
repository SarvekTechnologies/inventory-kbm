import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/backend/http/guard";
import type { SessionUser } from "@/shared/roles";
import { adminDb } from "@/backend/firebase/admin";
import {
  createMasterRecord,
  updateMasterRecord,
} from "@/backend/master-data/service";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));

const PROJECT = "demo-kbm";
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const admin: SessionUser = {
  uid: "admin-1",
  email: "a@test.local",
  displayName: "Admin One",
  role: "admin",
};

beforeEach(async () => {
  await fetch(
    `http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    { method: "DELETE" },
  );
});

async function expectApiError(
  promise: Promise<unknown>,
  status: number,
  code: string,
) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(status);
  expect((error as ApiError).code).toBe(code);
}

async function auditActions(targetId: string) {
  const snap = await adminDb()
    .collection("auditLogs")
    .where("targetId", "==", targetId)
    .get();
  return snap.docs.map((d) => d.data());
}

describe("createMasterRecord", () => {
  it("creates an active record with normalised fields, metadata, key and audit entry", async () => {
    const { id } = await createMasterRecord(
      "companies",
      { name: "  Atom Ceramics " },
      admin,
    );
    const doc = (await adminDb().collection("companies").doc(id).get()).data()!;
    expect(doc).toMatchObject({
      name: "Atom Ceramics",
      nameNorm: "atom ceramics",
      status: "active",
      createdBy: "admin-1",
      updatedBy: "admin-1",
    });
    expect(doc.createdAt).toBeDefined();

    const key = await adminDb()
      .collection("uniqueKeys")
      .doc("companies__name__atom%20ceramics")
      .get();
    expect(key.data()).toMatchObject({ docId: id });

    const audit = await auditActions(id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "companies.create",
      actorId: "admin-1",
      actorName: "Admin One",
    });
  });

  it("rejects case/spacing duplicates", async () => {
    await createMasterRecord("companies", { name: "Atom" }, admin);
    await expectApiError(
      createMasterRecord("companies", { name: "  ATOM " }, admin),
      409,
      "duplicate",
    );
    expect((await adminDb().collection("companies").get()).size).toBe(1);
  });

  it("allows the same name in different types", async () => {
    await createMasterRecord("companies", { name: "Premium" }, admin);
    await expect(
      createMasterRecord("categories", { name: "Premium" }, admin),
    ).resolves.toHaveProperty("id");
  });

  it("canonicalises sizes and treats separator variants as duplicates", async () => {
    const { id } = await createMasterRecord(
      "sizes",
      { label: "12 x 18", sortOrder: 2 },
      admin,
    );
    const doc = (await adminDb().collection("sizes").doc(id).get()).data()!;
    expect(doc).toMatchObject({
      label: "12×18",
      labelNorm: "12x18",
      sortOrder: 2,
    });
    await expectApiError(
      createMasterRecord("sizes", { label: "12X18", sortOrder: 0 }, admin),
      409,
      "duplicate",
    );
  });

  it("enforces unique godown names and codes independently", async () => {
    await createMasterRecord(
      "godowns",
      { name: "Main", code: "main", address: "", description: "" },
      admin,
    );
    await expectApiError(
      createMasterRecord(
        "godowns",
        { name: "Other", code: "MAIN", address: "", description: "" },
        admin,
      ),
      409,
      "duplicate",
    );
    await expectApiError(
      createMasterRecord(
        "godowns",
        { name: "main", code: "B", address: "", description: "" },
        admin,
      ),
      409,
      "duplicate",
    );
    // A failed create must not leave a stray key behind.
    await expect(
      createMasterRecord(
        "godowns",
        { name: "Other", code: "B", address: "", description: "" },
        admin,
      ),
    ).resolves.toHaveProperty("id");
  });

  it("concurrent duplicate creates: exactly one succeeds", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        createMasterRecord(
          "categories",
          { name: i % 2 ? "Wall Tiles" : "wall tiles" },
          admin,
        ),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await adminDb().collection("categories").get()).size).toBe(1);
  });

  it("rejects invalid input and ignores client-supplied system fields", async () => {
    await expectApiError(
      createMasterRecord("companies", { name: "" }, admin),
      400,
      "validation-error",
    );
    const { id } = await createMasterRecord(
      "companies",
      { name: "Florex", status: "inactive", createdBy: "intruder" },
      admin,
    );
    const doc = (await adminDb().collection("companies").doc(id).get()).data()!;
    expect(doc.status).toBe("active");
    expect(doc.createdBy).toBe("admin-1");
  });
});

describe("updateMasterRecord", () => {
  it("renames, moves the unique key, and audits the diff", async () => {
    const { id } = await createMasterRecord(
      "companies",
      { name: "Atom" },
      admin,
    );
    const res = await updateMasterRecord(
      "companies",
      id,
      { name: "Atom Tiles" },
      admin,
    );
    expect(res.changed).toEqual(["name"]);

    const doc = (await adminDb().collection("companies").doc(id).get()).data()!;
    expect(doc).toMatchObject({ name: "Atom Tiles", nameNorm: "atom tiles" });
    expect(
      (
        await adminDb()
          .collection("uniqueKeys")
          .doc("companies__name__atom")
          .get()
      ).exists,
    ).toBe(false);
    expect(
      (
        await adminDb()
          .collection("uniqueKeys")
          .doc("companies__name__atom%20tiles")
          .get()
      ).exists,
    ).toBe(true);

    // The old name is free again.
    await expect(
      createMasterRecord("companies", { name: "Atom" }, admin),
    ).resolves.toHaveProperty("id");

    const audit = (await auditActions(id)).find(
      (a) => a.action === "companies.update",
    );
    expect(audit?.changes).toEqual({
      name: { from: "Atom", to: "Atom Tiles" },
    });
  });

  it("allows changing only the letter case of a name", async () => {
    const { id } = await createMasterRecord(
      "companies",
      { name: "atom" },
      admin,
    );
    await expect(
      updateMasterRecord("companies", id, { name: "Atom" }, admin),
    ).resolves.toMatchObject({
      changed: ["name"],
    });
  });

  it("rejects a rename onto another record's name", async () => {
    await createMasterRecord("companies", { name: "Atom" }, admin);
    const { id } = await createMasterRecord(
      "companies",
      { name: "Florex" },
      admin,
    );
    await expectApiError(
      updateMasterRecord("companies", id, { name: "ATOM" }, admin),
      409,
      "duplicate",
    );
    expect(
      (await adminDb().collection("companies").doc(id).get()).get("name"),
    ).toBe("Florex");
  });

  it("deactivates and reactivates with distinct audit actions", async () => {
    const { id } = await createMasterRecord(
      "godowns",
      { name: "Main", code: "M", address: "", description: "" },
      admin,
    );
    await updateMasterRecord("godowns", id, { status: "inactive" }, admin);
    expect(
      (await adminDb().collection("godowns").doc(id).get()).get("status"),
    ).toBe("inactive");
    await updateMasterRecord("godowns", id, { status: "active" }, admin);
    const actions = (await auditActions(id)).map((a) => a.action).sort();
    expect(actions).toEqual([
      "godowns.create",
      "godowns.deactivate",
      "godowns.reactivate",
    ]);
  });

  it("an inactive record still reserves its name", async () => {
    const { id } = await createMasterRecord(
      "categories",
      { name: "Outdoor" },
      admin,
    );
    await updateMasterRecord("categories", id, { status: "inactive" }, admin);
    await expectApiError(
      createMasterRecord("categories", { name: "outdoor" }, admin),
      409,
      "duplicate",
    );
  });

  it("is a no-op when nothing changes", async () => {
    const { id } = await createMasterRecord(
      "companies",
      { name: "Atom" },
      admin,
    );
    await expect(
      updateMasterRecord("companies", id, { name: "Atom" }, admin),
    ).resolves.toEqual({ id, changed: [] });
    expect(await auditActions(id)).toHaveLength(1);
  });

  it("404 for a missing record; 400 for unknown fields", async () => {
    await expectApiError(
      updateMasterRecord("companies", "missing", { name: "X" }, admin),
      404,
      "not-found",
    );
    const { id } = await createMasterRecord(
      "companies",
      { name: "Atom" },
      admin,
    );
    await expectApiError(
      updateMasterRecord("companies", id, { createdBy: "x" }, admin),
      400,
      "validation-error",
    );
  });
});

describe("routes", () => {
  it("staff are refused with 403 before any write", async () => {
    vi.resetModules();
    vi.doMock("@/backend/auth/session", async (orig) => ({
      ...(await orig<typeof import("@/backend/auth/session")>()),
      verifySession: async () => ({
        uid: "s1",
        email: null,
        displayName: "Staff",
        role: "staff",
      }),
    }));
    const { POST } = await import("@/app/api/master/[type]/route");
    const res = await POST(
      new NextRequest("http://localhost:3000/api/master/companies", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "content-type": "application/json",
          cookie: "__session=x",
        },
        body: JSON.stringify({ name: "Sneaky" }),
      }),
      { params: Promise.resolve({ type: "companies" }) },
    );
    expect(res.status).toBe(403);
    expect((await adminDb().collection("companies").get()).size).toBe(0);
    vi.doUnmock("@/backend/auth/session");
  });

  it("admin create via route returns 201; unknown type returns 404", async () => {
    vi.resetModules();
    vi.doMock("@/backend/auth/session", async (orig) => ({
      ...(await orig<typeof import("@/backend/auth/session")>()),
      verifySession: async () => admin,
    }));
    const { POST } = await import("@/app/api/master/[type]/route");
    const make = (type: string) =>
      POST(
        new NextRequest(`http://localhost:3000/api/master/${type}`, {
          method: "POST",
          headers: {
            host: "localhost:3000",
            origin: "http://localhost:3000",
            "content-type": "application/json",
            cookie: "__session=x",
          },
          body: JSON.stringify({ name: "Route Co" }),
        }),
        { params: Promise.resolve({ type }) },
      );
    expect((await make("companies")).status).toBe(201);
    expect((await make("users")).status).toBe(404);
    vi.doUnmock("@/backend/auth/session");
  });
});
