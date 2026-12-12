import "./globals.css";
import type { Metadata } from "next";
export const metadata: Metadata = { title: "GHOSTFASTSYSTEM ISP", description: "Administración profesional MikroTik ISP" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="es"><body>{children}</body></html>; }
