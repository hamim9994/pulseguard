import type { Metadata } from "next";
import { DeviceClient } from "@/components/dashboard/DeviceClient";

export const metadata: Metadata = { title: "Device" };

export default function DevicePage() {
  return <DeviceClient />;
}
