export function Stars({ rating, size = "text-sm" }: { rating: number; size?: string }) {
  const full = Math.round(rating);
  return (
    <span className={`${size} tracking-tight text-amber-500`} role="img" aria-label={`${rating} out of 5 stars`}>
      {"★".repeat(full)}<span className="text-gray-300">{"★".repeat(5 - full)}</span>
    </span>
  );
}
