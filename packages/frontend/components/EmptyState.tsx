export function EmptyState({
  title,
  hint,
}: {
  title: string;
  hint?: React.ReactNode;
}) {
  return (
    <div className="border border-dashed border-neutral-800 rounded-lg py-16 px-6 text-center">
      <p className="text-neutral-200 font-medium">{title}</p>
      {hint ? (
        <p className="text-sm text-neutral-500 mt-2">{hint}</p>
      ) : null}
    </div>
  );
}
