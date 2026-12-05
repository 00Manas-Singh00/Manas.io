import {
  Barlow,
  IBM_Plex_Mono as FontMono,
  IBM_Plex_Sans as FontSans,
} from "next/font/google";

export const fontSans = FontSans({
  weight: ["400", "500", "600"],
  display: "swap",
  subsets: ["latin"],
  variable: "--font-sans",
  // The home page and case studies set type in Barlow, so this face is only needed
  // elsewhere (the 404 page). It still loads when used; it just isn't preloaded.
  preload: false,
});

export const fontMono = FontMono({
  weight: ["400", "500", "600"],
  display: "swap",
  subsets: ["latin"],
  variable: "--font-mono",
  // Only the "ship it" easter egg uses the mono; load it on demand, not up front.
  preload: false,
});

export const fontDisplay = Barlow({
  weight: ["300", "400", "500"],
  display: "swap",
  subsets: ["latin"],
  variable: "--font-barlow",
});
