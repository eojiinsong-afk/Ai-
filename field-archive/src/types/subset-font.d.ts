declare module 'subset-font' {
  /** HarfBuzz(WebAssembly)로 글꼴에서 쓰는 글자만 남긴다 */
  export default function subsetFont(
    font: Buffer | Uint8Array,
    text: string,
    options?: { targetFormat?: 'sfnt' | 'truetype' | 'woff' | 'woff2'; preserveNameIds?: number[]; variationAxes?: Record<string, number> },
  ): Promise<Buffer>;
}
