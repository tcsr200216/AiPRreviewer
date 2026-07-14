export function ErrorPanel({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="border border-red-900 bg-red-950/40 rounded-lg p-4">
      <p className="text-sm font-medium text-red-200">Backend request failed</p>
      <p className="text-xs text-red-300/80 mt-1 font-mono break-all">
        {message}
      </p>
      <p className="text-xs text-neutral-400 mt-3">
        Make sure the backend is running on{" "}
        <code>
          {process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:3001"}
        </code>
        .
      </p>
    </div>
  );
}
