/** Dutch notation (comma) for display; both comma and dot are accepted when typing. */
export const formatNumber = (v: number, decimals: number) => v.toFixed(decimals).replace('.', ',')

export function parseNumber(text: string): number | undefined {
  const cleaned = text.trim().replace(/\s/g, '').replace(',', '.')
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return undefined
  return Number(cleaned)
}
