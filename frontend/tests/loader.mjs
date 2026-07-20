// Vite流の拡張子なしimport('./csv-parser'等)をNodeで解決するためのローダー
export async function resolve(specifier, context, nextResolve) {
  try { return await nextResolve(specifier, context) }
  catch (e) {
    if (specifier.startsWith('.') && !specifier.endsWith('.js')) {
      return nextResolve(specifier + '.js', context)
    }
    throw e
  }
}
