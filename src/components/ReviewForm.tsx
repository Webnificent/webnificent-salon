"use client";

import { useState, useTransition } from "react";

const WORDS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

/** Star rating and comment for a client's completed visit (on their booking link). */
export function ReviewForm({ token, brand, staff, submit }: {
  token: string; brand: string; staff: string | null;
  submit: (token: string, rating: number, comment: string) => Promise<{ error?: string; redirect?: string }>;
}) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shown = hover || rating;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!rating) { setError("Tap a star to rate your visit."); return; }
        setError(null);
        start(async () => { const r = await submit(token, rating, comment); if (r.error) setError(r.error); else if (r.redirect) window.location.href = r.redirect; });
      }}
      className="space-y-3 rounded-xl border border-gray-200 bg-white p-5"
    >
      <p className="font-semibold">How was your visit{staff ? ` with ${staff}` : ""}?</p>
      <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)} role="radiogroup" aria-label="Rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? "s" : ""}`}
            onMouseEnter={() => setHover(n)} onClick={() => setRating(n)}
            className={`text-3xl leading-none transition ${n <= shown ? "text-amber-500" : "text-gray-300"}`}>★</button>
        ))}
        <span className="ml-2 text-sm text-gray-600">{WORDS[shown]}</span>
      </div>
      <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1500} rows={3}
        placeholder="Tell others about your visit (optional)" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" aria-label="Your review" />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button disabled={pending} className="w-full rounded-xl py-3 text-sm font-semibold text-white disabled:opacity-60" style={{ background: brand }}>
        {pending ? "Sending…" : "Post review"}
      </button>
      <p className="text-xs text-gray-500">Your first name and initial are shown with your review.</p>
    </form>
  );
}
