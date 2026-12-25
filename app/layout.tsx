import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "PulseGuard — Realtime health monitor",
    template: "%s · PulseGuard",
  },
  description:
    "Realtime heart rate, SpO2, movement and emergency alerts from an ESP32 wearable with MAX30100 and MPU6050 sensors.",
  applicationName: "PulseGuard",
};

export const viewport: Viewport = {
  themeColor: "#FAF9F8",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
