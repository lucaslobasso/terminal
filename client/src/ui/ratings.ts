// The rating chips of a detail page: "TMDB 7.4" and "Letterboxd 3.8" (out of 5). Pure.

export interface RatingChip {
  text: string
  cls?: string
}

export function ratingChips(tmdb: number | null | undefined, letterboxd: number | null | undefined): RatingChip[] {
  const out: RatingChip[] = []
  if (typeof tmdb === 'number' && isFinite(tmdb) && tmdb > 0) out.push({ text: 'TMDB ' + tmdb.toFixed(1), cls: 'chip-accent' })
  if (typeof letterboxd === 'number' && isFinite(letterboxd) && letterboxd > 0) out.push({ text: 'Letterboxd ' + letterboxd.toFixed(1), cls: 'chip-accent' })
  return out
}
