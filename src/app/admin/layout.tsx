import "./studio-theme.css";

import type { Metadata, Viewport } from "next";
import { Figtree, Fira_Code } from "next/font/google";

const studioSans = Figtree({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-studio-sans",
  // No weight list: Figtree is a variable font, and asking Google Fonts for fixed
  // weights returns extensionless file URLs that break next/font's loader.
});

const studioMono = Fira_Code({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-studio-mono",
  weight: ["400", "500", "600"],
});

const STUDIO_THEME_HYDRATE_SCRIPT = `try{var t=localStorage.getItem("sf-studio-theme");var r=document.getElementById("sf-studio-root");if(r&&(t==="dark"||t==="light")){r.setAttribute("data-studio-theme",t);}}catch(e){}`;

export const metadata: Metadata = {
  applicationName: "Sweet Fork Studio",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Sweet Fork Studio",
  },
  robots: {
    follow: false,
    index: false,
  },
};

export const viewport: Viewport = {
  initialScale: 1,
  themeColor: [
    { color: "#FCFBF9", media: "(prefers-color-scheme: light)" },
    { color: "#16120F", media: "(prefers-color-scheme: dark)" },
  ],
  viewportFit: "cover",
  width: "device-width",
};

export default function AdminRootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div
      id="sf-studio-root"
      className={`${studioSans.variable} ${studioMono.variable} studio-root`}
      data-studio-theme="light"
      suppressHydrationWarning
    >
      <script dangerouslySetInnerHTML={{ __html: STUDIO_THEME_HYDRATE_SCRIPT }} />
      {children}
    </div>
  );
}
