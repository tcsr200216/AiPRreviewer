import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "PR Review Agent",
  description:
    "Self-verifying multi-agent PR code review dashboard",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <div className="min-h-screen flex flex-col">
          <header className="border-b border-neutral-800 bg-neutral-950/80 backdrop-blur sticky top-0 z-10">
            <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
              <Link
                href="/"
                className="font-semibold tracking-tight text-neutral-100 hover:text-white"
              >
                PR Review Agent
              </Link>
              <nav className="flex items-center gap-4 text-sm text-neutral-400">
                <Link href="/" className="hover:text-neutral-100">
                  Dashboard
                </Link>
              </nav>
            </div>
          </header>
          <main className="flex-1">
            <div className="max-w-6xl mx-auto px-6 py-8">{children}</div>
          </main>
          <footer className="border-t border-neutral-900 py-4 text-xs text-neutral-500">
            <div className="max-w-6xl mx-auto px-6">
              Phase 4 dashboard — talks to the Express API on{" "}
              <code>{process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:3001"}</code>
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}
