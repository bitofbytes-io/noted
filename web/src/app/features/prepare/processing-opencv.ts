// OpenCV.js as the processing worker uses it. The library itself is the Emscripten
// build the app copies to /intake and loads with importScripts, so only its types
// are declared here and the Angular build bundles none of it.

// The subset of OpenCV.js this worker calls; `cv` is the global its script defines.
export interface Mat {
  data: Uint8Array<ArrayBuffer>;
  delete(): void;
}
export interface OpenCV {
  Mat: {
    new (): Mat;
    ones(rows: number, cols: number, type: number): Mat;
  };
  Size: new (width: number, height: number) => unknown;
  Scalar: new (...values: number[]) => unknown;
  CV_8U: number;
  CV_32FC2: number;
  BORDER_REPLICATE: number;
  BORDER_CONSTANT: number;
  INTER_CUBIC: number;
  matFromImageData(image: ImageData): Mat;
  matFromArray(rows: number, cols: number, type: number, values: number[]): Mat;
  dilate(src: Mat, dst: Mat, kernel: Mat): void;
  GaussianBlur(
    src: Mat,
    dst: Mat,
    size: unknown,
    sigmaX: number,
    sigmaY: number,
    border: number,
  ): void;
  resize(src: Mat, dst: Mat, size: unknown, fx: number, fy: number, interpolation: number): void;
  getPerspectiveTransform(src: Mat, dst: Mat): Mat;
  warpPerspective(
    src: Mat,
    dst: Mat,
    matrix: Mat,
    size: unknown,
    interpolation: number,
    border: number,
    value: unknown,
  ): void;
  onRuntimeInitialized?: () => void;
}

// The global the script defines. Referring to it by name, rather than through `self`,
// also stops the minifier from giving a bundled function the name `cv`, which
// importScripts would then overwrite.
declare const cv: OpenCV;

// The worker scope's importScripts, typed without the webworker lib: this module is
// also compiled with the app's DOM lib.
const scope = globalThis as unknown as { importScripts(...urls: string[]): void };

let cvReady: Promise<void> | undefined;
/** Loads OpenCV once and resolves when its runtime is ready. */
export function openCV(): Promise<void> {
  if (!cvReady)
    cvReady = new Promise((resolve, reject) => {
      try {
        scope.importScripts('/intake/opencv.js');
        if (cv.Mat) resolve();
        else cv.onRuntimeInitialized = () => resolve();
      } catch (error) {
        reject(error);
      }
    });
  return cvReady;
}
