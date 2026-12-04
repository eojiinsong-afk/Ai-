declare module 'heic-decode' {
  interface DecodedImage {
    width: number;
    height: number;
    /** RGBA 픽셀 */
    data: Uint8ClampedArray | ArrayBuffer;
  }
  function decode(input: { buffer: Buffer | ArrayBuffer | Uint8Array }): Promise<DecodedImage>;
  namespace decode {
    function all(input: { buffer: Buffer | ArrayBuffer | Uint8Array }): Promise<Array<{ width: number; height: number; decode(): Promise<DecodedImage> }>>;
  }
  export default decode;
}
