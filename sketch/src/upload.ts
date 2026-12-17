/** Reads a PDF drawing for Claude (which reads PDFs page by page). */
export function fileToPdf(f: File): Promise<string> {
  if (f.size > 24 * 1024 * 1024) return Promise.reject(new Error('This PDF is larger than 24 MB. Export just the pages you need.'))
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error("Couldn't read this PDF.")); r.readAsDataURL(f) })
}
