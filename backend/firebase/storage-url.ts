// Cloud Storage disabled (Spark plan).
// import "server-only";
// import { randomUUID } from "node:crypto";
// import type { getStorage } from "firebase-admin/storage";
//
// type File = ReturnType<ReturnType<ReturnType<typeof getStorage>["bucket"]>["file"]>;
//
// /**
//  * Firebase download URL for a Storage object, built from its download token
//  * (`metadata.firebaseStorageDownloadTokens`), creating a token if the object
//  * has none. Same mechanism `getDownloadURL()` uses, but it only needs
//  * admin Cloud Storage calls, so it also works against the Storage emulator.
//  */
// export async function firebaseDownloadUrl(file: File): Promise<string> {
//   const [meta] = await file.getMetadata();
//   let token = String(meta.metadata?.firebaseStorageDownloadTokens ?? "").split(",")[0]?.trim();
//   if (!token) {
//     token = randomUUID();
//     await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: token } });
//   }
//   const emulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
//   const origin = emulator ? `http://${emulator.replace(/^https?:\/\//, "")}` : "https://firebasestorage.googleapis.com";
//   return `${origin}/v0/b/${file.bucket.name}/o/${encodeURIComponent(file.name)}?alt=media&token=${token}`;
// }
export {};
