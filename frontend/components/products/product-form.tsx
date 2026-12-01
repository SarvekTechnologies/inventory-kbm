"use client";

import { zodResolver } from "@hookform/resolvers/zod";
// Cloud Storage disabled (Spark plan): photo upload UI commented out.
// import { ImagePlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo /* , useState */ } from "react";
import { FormProvider, useForm, useWatch, type Resolver } from "react-hook-form";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
// import { ACCEPTED_IMAGE_TYPES, uploadProductImage, validateImageFile } from "@/frontend/lib/product-images";
import { useMasterList } from "@/frontend/queries/master-data";
import { useCreateProduct, /* useInvalidateProducts, */ useUpdateProduct } from "@/frontend/queries/products";
import type { MasterRecord } from "@/shared/master-data";
import { /* MAX_PRODUCT_IMAGES, */ productInput, type Product, type ProductInput } from "@/shared/products";
import { DEFAULT_UNIT_CONFIG, UNIT_LABEL } from "@/shared/units";
import { UnitConfigFields } from "./unit-config-fields";

const EMPTY: ProductInput = {
  name: "",
  tileCode: "",
  companyId: "",
  categoryId: "",
  sizeId: "",
  description: "",
  units: DEFAULT_UNIT_CONFIG,
  minStock: "0",
};

function fromProduct(p: Product): ProductInput {
  return {
    name: p.name,
    tileCode: p.tileCode,
    companyId: p.companyId,
    categoryId: p.categoryId,
    sizeId: p.sizeId,
    description: p.description ?? "",
    units: p.units,
    minStock: p.minStock,
  };
}

/** Active options, plus the currently selected one even if it was deactivated. */
function options(rows: MasterRecord[] | undefined, selected: string, label: (r: MasterRecord) => string) {
  return (rows ?? [])
    .filter((r) => r.status === "active" || r.id === selected)
    .map((r) => ({ value: r.id, label: r.status === "active" ? label(r) : `${label(r)} (inactive)` }));
}

export function ProductForm({ product }: { product?: Product }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnlineStatus();
  const companies = useMasterList("companies");
  const categories = useMasterList("categories");
  const sizes = useMasterList("sizes");
  const create = useCreateProduct();
  const update = useUpdateProduct(product?.id ?? "");
  // const invalidate = useInvalidateProducts();
  // const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  // const [uploadNote, setUploadNote] = useState<string | null>(null);

  const initial = useMemo(() => (product ? fromProduct(product) : EMPTY), [product]);
  const form = useForm<ProductInput>({
    resolver: zodResolver(productInput) as unknown as Resolver<ProductInput>,
    defaultValues: initial,
    values: initial,
    resetOptions: { keepDirtyValues: false },
  });
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isDirty, isSubmitting },
  } = form;
  const companyId = useWatch({ control, name: "companyId" });
  const categoryId = useWatch({ control, name: "categoryId" });
  const sizeId = useWatch({ control, name: "sizeId" });
  const primary = useWatch({ control, name: "units.primary" });

  const busy = isSubmitting || create.isPending || update.isPending; // || uploadNote !== null;

  // function addFiles(list: FileList | null) {
  //   if (!list) return;
  //   const next = [...pendingFiles];
  //   for (const file of Array.from(list)) {
  //     const problem = validateImageFile(file);
  //     if (problem) toast.error(problem);
  //     else if (next.length < MAX_PRODUCT_IMAGES) next.push(file);
  //   }
  //   setPendingFiles(next);
  // }

  const onSubmit = handleSubmit(async (values) => {
    try {
      if (product) {
        const patch: Partial<ProductInput> = {};
        for (const key of Object.keys(values) as (keyof ProductInput)[]) {
          if (JSON.stringify(values[key]) !== JSON.stringify(initial[key])) {
            (patch as Record<string, unknown>)[key] = values[key];
          }
        }
        if (Object.keys(patch).length === 0) return;
        await update.mutateAsync(patch);
        toast.success("Product updated.");
        return;
      }

      const { id } = await create.mutateAsync(values);
      // Cloud Storage disabled: skip photo uploads.
      // let failed = 0;
      // for (const [i, file] of pendingFiles.entries()) {
      //   setUploadNote(`Uploading image ${i + 1} of ${pendingFiles.length}…`);
      //   try {
      //     await uploadProductImage(id, file);
      //   } catch (error) {
      //     failed++;
      //     toast.error(error instanceof Error ? error.message : `Could not upload ${file.name}.`);
      //   }
      // }
      // setUploadNote(null);
      // await invalidate(id);
      toast.success("Product added.");
      router.push(`/admin/products/${id}`);
    } catch (error) {
      // setUploadNote(null);
      if (error instanceof ApiClientError && error.code === "duplicate") {
        setError("tileCode", { message: error.message });
      } else {
        toast.error(error instanceof ApiClientError ? error.message : "Could not save the product.");
      }
    }
  });

  const fieldError = (name: keyof ProductInput) => errors[name]?.message as string | undefined;

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <Card>
          <CardHeader>
            <CardTitle>Product details</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field id="name" label="Product name" error={fieldError("name")}>
              <Input id="name" invalid={Boolean(errors.name)} placeholder="e.g. Statuario Marble Glossy" {...register("name")} />
            </Field>
            <Field id="tileCode" label="Tile code" hint="Unique within the company" error={fieldError("tileCode")}>
              <Input id="tileCode" invalid={Boolean(errors.tileCode)} placeholder="e.g. AT-4521" {...register("tileCode")} />
            </Field>
            <Field id="companyId" label="Company" error={errors.companyId ? "Select a company" : undefined}>
              <Select id="companyId" invalid={Boolean(errors.companyId)} {...register("companyId")}>
                <option value="">Select…</option>
                {options(companies.data, companyId, (r) => (r as MasterRecord<"companies">).name).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="categoryId" label="Category" error={errors.categoryId ? "Select a category" : undefined}>
              <Select id="categoryId" invalid={Boolean(errors.categoryId)} {...register("categoryId")}>
                <option value="">Select…</option>
                {options(categories.data, categoryId, (r) => (r as MasterRecord<"categories">).name).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="sizeId" label="Size" error={errors.sizeId ? "Select a size" : undefined}>
              <Select id="sizeId" invalid={Boolean(errors.sizeId)} {...register("sizeId")}>
                <option value="">Select…</option>
                {options(sizes.data, sizeId, (r) => (r as MasterRecord<"sizes">).label).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field id="description" label="Description (optional)" error={fieldError("description")}>
                <Textarea id="description" rows={2} {...register("description")} />
              </Field>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Units & conversions</CardTitle>
            <CardDescription>
              Every product has its own box size. Past slips and stock movements keep the conversion that was
              in force at the time.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <UnitConfigFields />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Low-stock warning</CardTitle>
          </CardHeader>
          <CardContent className="max-w-xs">
            <Field
              id="minStock"
              label={`Warn when stock is at or below (${UNIT_LABEL[primary ?? "box"].many})`}
              hint="0 = no warning"
              error={fieldError("minStock")}
            >
              <Input id="minStock" inputMode="decimal" invalid={Boolean(errors.minStock)} {...register("minStock")} />
            </Field>
          </CardContent>
        </Card>

        {/* Cloud Storage disabled (Spark plan): photo upload section commented out.
        {!product && (
          <Card>
            <CardHeader>
              <CardTitle>Photos (optional)</CardTitle>
              <CardDescription>
                JPEG, PNG or WebP. Resized before upload. The first photo becomes the main photo.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {pendingFiles.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {pendingFiles.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-control bg-surface-muted px-2 py-1 text-xs">
                      <span className="max-w-40 truncate">{f.name}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${f.name}`}
                        onClick={() => setPendingFiles(pendingFiles.filter((_, j) => j !== i))}
                        className="text-muted hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-control border border-dashed border-border px-4 py-3 text-sm text-muted hover:bg-surface-muted focus-within:outline-2 focus-within:outline-ring">
                <ImagePlus className="size-4" aria-hidden />
                Choose photos
                <input
                  type="file"
                  accept={ACCEPTED_IMAGE_TYPES.join(",")}
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            </CardContent>
          </Card>
        )}
        */}

        <div className="sticky bottom-0 -mx-4 flex flex-col-reverse gap-2 border-t border-border bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:flex-row sm:justify-end sm:rounded-card sm:border">
          {/* {uploadNote && <p className="self-center text-sm text-muted sm:mr-auto">{uploadNote}</p>} */}
          {!online && <p className="self-center text-sm text-danger sm:mr-auto">Offline — changes can&apos;t be saved.</p>}
          <Button variant="outline" onClick={() => router.push(product ? `/admin/products/${product.id}` : "/admin/products")} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!online || (product !== undefined && !isDirty)}>
            {product ? "Save changes" : "Add product"}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
}
