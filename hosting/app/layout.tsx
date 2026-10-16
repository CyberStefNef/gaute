import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gaute’s Beer Corner",
  description: "Shared Oslo beer queues, private group ratings and saved walking routes.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
