/** Client for the Python metrics worker (stage 2 of the gate). */
export interface ImageMetrics {
  version: string;
  width: number;
  height: number;
  has_alpha: boolean;
  transparent_fraction: number;
  gray_std: number;
  dynamic_range: number;
  blur: { sharpest_quartile: number | null; median: number | null; tiles_scored: number };
  laplacian_variance: number;
  blockiness: number;
  noise_sigma: number;
  borders: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    px: { top: number; bottom: number; left: number; right: number };
  };
  ms: number;
}

export interface MetricsClient {
  compute(png: Buffer): Promise<ImageMetrics>;
}

export class GateUnavailableError extends Error {}

export function httpMetricsClient(baseUrl: string, timeoutMs = 15_000): MetricsClient {
  return {
    async compute(png) {
      let res: Response;
      try {
        res = await fetch(`${baseUrl.replace(/\/$/, "")}/metrics`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: new Uint8Array(png),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new GateUnavailableError(`metrics worker unreachable: ${String(err)}`);
      }
      if (!res.ok) throw new GateUnavailableError(`metrics worker returned HTTP ${res.status}`);
      return (await res.json()) as ImageMetrics;
    },
  };
}
