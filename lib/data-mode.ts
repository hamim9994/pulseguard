import type { DataMode } from "@/lib/types";

export const DATA_MODE: DataMode = process.env.NEXT_PUBLIC_DATA_MODE === "live" ? "live" : "demo";

export const DEFAULT_PUBLIC_ID = process.env.NEXT_PUBLIC_DEVICE_PUBLIC_ID || "hamim-home";
