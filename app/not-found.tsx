import Link from "next/link";
import { Card } from "@/frontend/components/ui/card";

export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <Card className="flex max-w-md flex-col items-center gap-3 p-8 text-center">
        <p className="text-4xl font-semibold">404</p>
        <h1 className="text-lg font-semibold">Page not found</h1>
        <p className="text-sm text-muted">The page you were looking for doesn&apos;t exist or has moved.</p>
        <Link href="/" className="mt-2 inline-flex h-10 items-center rounded-control bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover">
          Go home
        </Link>
      </Card>
    </main>
  );
}