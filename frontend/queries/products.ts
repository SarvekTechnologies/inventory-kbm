"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  type DocumentData,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
  type Timestamp,
} from "firebase/firestore";
import { apiFetch } from "@/frontend/lib/api-client";
import { getClientFirebase } from "@/frontend/lib/firebase";
import type { Product, ProductImage, ProductInput } from "@/shared/products";

/**
 * Product reads (Firestore under Security Rules) and writes (API).
 * The admin catalogue list here is a simple cursor-paginated list ordered by
 * last update; full search, filters and infinite scroll arrive in Phase 7.
 */
const PAGE_SIZE = 25;

export const productKeys = {
  all: ["products"] as const,
  list: () => ["products", "list"] as const,
  detail: (id: string) => ["products", "detail", id] as const,
};

function millis(v: unknown): number | null {
  return v && typeof (v as Timestamp).toMillis === "function"
    ? (v as Timestamp).toMillis()
    : null;
}

export function toProduct(snap: DocumentSnapshot<DocumentData>): Product {
  const d = snap.data() ?? {};
  return {
    ...(d as Omit<Product, "id" | "createdAt" | "updatedAt">),
    id: snap.id,
    images: (d.images as ProductImage[] | undefined) ?? [],
    createdAt: millis(d.createdAt),
    updatedAt: millis(d.updatedAt),
  };
}

async function ready() {
  const fb = getClientFirebase();
  await fb.auth.authStateReady();
  return fb.db;
}

export function useProductList() {
  return useInfiniteQuery({
    queryKey: productKeys.list(),
    initialPageParam: null as QueryDocumentSnapshot<DocumentData> | null,
    queryFn: async ({ pageParam }) => {
      const db = await ready();
      const base = query(
        collection(db, "products"),
        orderBy("updatedAt", "desc"),
        limit(PAGE_SIZE),
      );

      // console.log("useProductList queryFn", { pageParam, base });
      const snap = await getDocs(
        pageParam ? query(base, startAfter(pageParam)) : base,
      );
      return {
        items: snap.docs.map(toProduct),
        cursor:
          snap.docs.length === PAGE_SIZE
            ? snap.docs[snap.docs.length - 1]!
            : null,
      };
    },
    getNextPageParam: (last) => last.cursor,
  });
}

export function useProduct(id: string) {
  return useQuery({
    queryKey: productKeys.detail(id),
    queryFn: async () => {
      const db = await ready();
      const snap = await getDoc(doc(db, "products", id));
      return snap.exists() ? toProduct(snap) : null;
    },
  });
}

function useInvalidateProducts() {
  const qc = useQueryClient();
  return (id?: string) =>
    Promise.all([
      qc.invalidateQueries({ queryKey: productKeys.list() }),
      id
        ? qc.invalidateQueries({ queryKey: productKeys.detail(id) })
        : undefined,
    ]);
}

export function useCreateProduct() {
  const invalidate = useInvalidateProducts();
  return useMutation({
    mutationFn: (input: ProductInput) =>
      apiFetch<{ id: string }>("/api/products", { body: input }),
    onSuccess: () => invalidate(),
  });
}

export function useUpdateProduct(id: string) {
  const invalidate = useInvalidateProducts();
  return useMutation({
    mutationFn: (
      patch: Partial<ProductInput> & { status?: "active" | "inactive" },
    ) =>
      apiFetch<{ id: string; changed: string[] }>(`/api/products/${id}`, {
        method: "PATCH",
        body: patch,
      }),
    onSuccess: () => invalidate(id),
  });
}

export function useSetPrimaryImage(productId: string) {
  const invalidate = useInvalidateProducts();
  return useMutation({
    mutationFn: (imageId: string) =>
      apiFetch(`/api/products/${productId}/images/${imageId}`, {
        method: "PATCH",
        body: { isPrimary: true },
      }),
    onSuccess: () => invalidate(productId),
  });
}

export function useDeleteImage(productId: string) {
  const invalidate = useInvalidateProducts();
  return useMutation({
    mutationFn: (imageId: string) =>
      apiFetch(`/api/products/${productId}/images/${imageId}`, {
        method: "DELETE",
      }),
    onSuccess: () => invalidate(productId),
  });
}

export { useInvalidateProducts };
