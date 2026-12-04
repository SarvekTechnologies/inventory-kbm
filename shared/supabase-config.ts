/**
 * Public Supabase connection settings (safe for the browser).
 * `process.env.NEXT_PUBLIC_*` must be written out literally so Next.js inlines them.
 */
export function supabasePublicConfig(): { url: string; publishableKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error(
      "Supabase is not configured: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local.",
    );
  }
  return { url, publishableKey };
}

/** Storage buckets (see supabase/migrations/*_storage.sql). */
export const BUCKETS = {
  productImages: "product-images",
  slipUploads: "slip-uploads",
} as const;

/** Public URL of an object in a public bucket (no request needed to build it). */
export function publicStorageUrl(bucket: string, path: string): string {
  const { url } = supabasePublicConfig();
  return `${url}/storage/v1/object/public/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
}
